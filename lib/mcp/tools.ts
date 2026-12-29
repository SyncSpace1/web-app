// The MCP tools SyncSpace offers to AI apps. Each one is a thin wrapper around lib/mcp/calendar.ts:
// a name, a description the AI reads to decide when to use it, an input schema, and a handler.
import "server-only";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { Calendar, nowContext, ToolError } from "./calendar";
import { FirestoreError } from "./firestore";
import { listHabits } from "./habits";
import { AGENT_STATUS_ENUM, AgentCalendar } from "./agent";

type Result = { content: { type: "text"; text: string }[]; isError?: boolean };

const ok = (data: unknown): Result => ({ content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }] });
const fail = (message: string): Result => ({ isError: true, content: [{ type: "text", text: message }] });

/** Turns expected failures into messages the AI can act on; anything else is logged. */
async function run(fn: () => Promise<unknown>): Promise<Result> {
  try {
    return ok(await fn());
  } catch (e) {
    if (e instanceof ToolError || e instanceof FirestoreError) return fail(e.message);
    console.error("[SyncSpace MCP] tool failed", e);
    return fail("Something went wrong in SyncSpace. Try again in a moment.");
  }
}

const TIME_HELP = "ISO 8601. With an offset (2026-12-18T13:00:00+11:00) it's exact; without one (2026-12-18T13:00) it's the user's own time zone.";
const time = (what: string) => z.string().describe(`${what}. ${TIME_HELP}`);
const eventId = z.string().describe('Event id from list_events / search_events, e.g. "u:abc123"');
const priority = z.number().int().min(0).max(3).optional().describe("0 none, 1 low, 2 medium, 3 high");
const subtasks = (what: string) =>
  z
    .array(
      z.object({
        id: z.string().optional().describe("Only for a subtask that is already there (from list_events / get_event), so it keeps its tick. Leave out for a new one."),
        title: z.string().min(1).max(200),
        start: z.string().optional().describe('Optional time of day in the user\'s zone, "HH:MM" like "12:00". Subtasks without a time are fine.'),
        end: z.string().optional().describe('"HH:MM". Defaults to 30 minutes after `start`.'),
        note: z.string().max(2000).optional().describe("Markdown is fine."),
      }),
    )
    .max(50)
    .describe(what);
const visibilityHelp = "Sharing levels: none < busy (free/busy only) < titles < full (titles, descriptions, locations).";

const BASE_INSTRUCTIONS =
  "SyncSpace is the user's calendar: events, to-dos, friends and groups. Events and to-dos are one kind of item: its `checkbox` is 'self' (open until ticked), 'auto' (ticks itself off when it ends) or 'none' (a plain block that is never done). Call get_context first to learn the user's time zone, today's date and event types. " +
  "An event can hold `subtasks`: a light checklist inside it, each with a title and optionally a time and a note (a work day with a lunch from 12 to 1 and a meeting later on). Use them for the parts of one event instead of creating overlapping events. " +
  "Always confirm with the user before deleting events or creating events shared with friends. Times you show the user should be in their time zone.";

/** Read by the AI when the user has switched the assistant calendar on. */
export const AGENT_INSTRUCTIONS =
  "\n\nYOUR OWN CALENDAR (agent_* tools). The user has given you, their AI assistant, a calendar of your own. It is separate from theirs: put work the user hands to you there with agent_create_event, never on the user's calendar with create_event. " +
  "Each item on it is a note to your future self. When it comes up you won't remember this conversation, so the item must carry everything you'll need: " +
  "a clear title, a start time for when the work should happen, and a `brief` that says what to do, why, where to look, and what 'done' means. " +
  "Working on an item: read it first with agent_get_event (agent_get_due lists items whose time has come). As you work, add short dated notes with agent_add_note: what you did, what you found, decisions, links and anything you'd want to know if you were interrupted now. " +
  "Always end with agent_finish_event and a summary: what was done, what's left, and next steps. Outcome 'done' counts as a task you completed in the user's to-dos and insights; use 'blocked' (say what you need) or 'cancelled' (say why) otherwise. " +
  "If work continues later, pass `followUp` to agent_finish_event to book the next note rather than reusing an old one. Give items one of the user's event types when one fits (see get_context). " +
  "The user can also add items here themselves from SyncSpace: that is work they are assigning to you, so treat its brief as their request (it may be empty: then go by the title, and ask them if that isn't enough). " +
  "The user can see and edit these items in SyncSpace, so write notes and summaries they can read.";

export function createServer(cal: Calendar, agent?: AgentCalendar): McpServer {
  const agentOn = !!agent?.settings.enabled;
  const server = new McpServer(
    { name: "syncspace", title: "SyncSpace", version: "1.0.0" },
    { instructions: BASE_INSTRUCTIONS + (agentOn ? AGENT_INSTRUCTIONS : "") },
  );

  server.registerTool(
    "get_context",
    {
      title: "Get context",
      description: "Who the user is, their time zone, the current date and time there, and their event types. Call this first so relative dates like 'tomorrow' resolve correctly.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      run(async () => {
        const [profile, types, groups] = await Promise.all([cal.profile(), cal.eventTypes(), cal.groups()]);
        return {
          user: { name: profile.name, email: profile.email },
          timeZone: cal.tz,
          ...nowContext(cal.tz),
          eventTypes: types,
          groups: groups.map((g) => g.name),
          friendCount: profile.friends.length,
          assistantCalendar: agentOn
            ? { enabled: true, defaultEventType: agent!.settings.defaultType ?? null, note: "Your own calendar: use the agent_* tools for work the user hands to you." }
            : { enabled: false },
        };
      }),
  );

  server.registerTool(
    "list_events",
    {
      title: "List events",
      description:
        "Everything on the user's calendar between `from` and `to`: their own events, scheduled to-dos, events shared with friends and their groups' events. " +
        "Repeating events are expanded into separate occurrences (marked recurring, with an `occurrence` value). Sorted by start.",
      inputSchema: {
        from: time("Start of the window"),
        to: time("End of the window (at most 93 days after `from`)"),
      },
      annotations: { readOnlyHint: true },
    },
    ({ from, to }) =>
      run(async () => {
        const s = cal.parseTime(from, "from");
        const e = cal.parseTime(to, "to");
        if (e <= s) throw new ToolError("`to` must be after `from`.");
        if (e.getTime() - s.getTime() > 93 * 86_400_000) throw new ToolError("List at most 93 days at a time.");
        const occ = await cal.occurrences(s, e);
        return occ.length ? { timeZone: cal.tz, events: occ.map((o) => cal.describeOccurrence(o)) } : "Nothing on the calendar in that range.";
      }),
  );

  server.registerTool(
    "search_events",
    {
      title: "Search events",
      description: "Find the user's events and to-dos whose title, description, location or subtasks contain `query` (case-insensitive), closest to today first. Use it to find an event's id.",
      inputSchema: {
        query: z.string().min(1),
        limit: z.number().int().min(1).max(50).optional().describe("Default 20"),
      },
      annotations: { readOnlyHint: true },
    },
    ({ query, limit }) =>
      run(async () => {
        const hits = await cal.search(query, limit ?? 20);
        return hits.length ? hits : `No events match "${query}".`;
      }),
  );

  server.registerTool(
    "get_event",
    {
      title: "Get event",
      description: "Full details of one event or to-do: description, subtasks, repeat rule and next occurrences, reminder, participants of a shared event.",
      inputSchema: { id: eventId },
      annotations: { readOnlyHint: true },
    },
    ({ id }) => run(() => cal.eventDetails(id)),
  );

  const eventFields = {
    description: z.string().optional().describe("Notes. Empty string removes them."),
    location: z.string().optional().describe("Empty string removes it."),
    allDay: z.boolean().optional().describe("All-day event. Then `start` and `end` are dates (YYYY-MM-DD) and `end` is the LAST day, inclusive."),
    eventType: z.string().nullable().optional().describe("One of the user's event types (see get_context). null removes it."),
    recurrence: z.string().nullable().optional().describe('Repeat rule as an iCalendar RRULE, e.g. "FREQ=WEEKLY;BYDAY=MO,WE", "FREQ=MONTHLY;COUNT=6". "none" or null stops repeating.'),
    reminderMinutes: z.number().int().min(0).max(40320).nullable().optional().describe("Minutes before the start to remind. null = no reminder. Leave out for the user's default."),
    priority,
    checkbox: z
      .enum(["none", "self", "auto"])
      .optional()
      .describe('"auto": ticks itself off when it ends (work, chores that just happen). "self": stays open, and overdue after it ends, until ticked (things that must get done). "none": no checkbox (meetings, commutes). When creating, leave out to follow the event type\'s setting, then the user\'s default.'),
    dueDate: z.string().nullable().optional().describe("YYYY-MM-DD, the day it must be done by. null removes it."),
    durationMinutes: z.number().int().min(5).max(1440).optional().describe("How long it takes, for an item with no time yet. Default 30."),
    showAs: z.enum(["busy", "free", "default"]).optional().describe("Whether it blocks time for friends. default = follow the event type."),
  };

  server.registerTool(
    "create_event",
    {
      title: "Create event or to-do",
      description:
        "Add an event or to-do. With `start` it goes on the calendar; without it, it waits in the to-do list until it's given a time. " +
        "If the user wants it on the calendar but gave no exact time, use find_free_time first. " +
        "Pass `withFriends` (one friend's uid from list_friends) to create a shared event that appears on their calendar too and that they can edit; an event can be shared with one friend only. Confirm with the user first.",
      inputSchema: {
        title: z.string().min(1),
        start: time("Start. Leave out for a to-do with no time").optional(),
        end: time("End. Defaults to 1 hour after start (or the same day for all-day events)").optional(),
        ...eventFields,
        subtasks: subtasks("The parts of this event, as a checklist inside it. On a repeating event every occurrence gets them.").optional(),
        withFriends: z.array(z.string()).max(1).optional().describe("The uid of the one friend to share this event with"),
      },
    },
    ({ withFriends, ...input }) => run(() => cal.createEvent(input, withFriends ?? [])),
  );

  server.registerTool(
    "update_event",
    {
      title: "Update event",
      description:
        "Change an event or to-do. Only the fields you pass change. Moving `start` without `end` keeps its length. " +
        "On a repeating event this changes the WHOLE series; to remove a single occurrence use delete_event with `occurrence`. Its subtasks move along with it; change them with set_subtasks. Group events can't be changed here.",
      inputSchema: {
        id: eventId,
        title: z.string().min(1).optional(),
        start: time("New start").optional(),
        end: time("New end").optional(),
        ...eventFields,
      },
    },
    ({ id, ...input }) => run(() => cal.updateEvent(id, input)),
  );

  server.registerTool(
    "set_subtasks",
    {
      title: "Set subtasks",
      description:
        "Replace the checklist inside an event. Send the WHOLE list: read the event first, keep the subtasks that stay (with their `id`, so they stay ticked) and leave out the ones to remove; [] removes all. " +
        "On a repeating event pass `occurrence` to change that day only; without it every occurrence gets the list, also days that had their own. If it isn't clear which the user means, ask. Group events can't be changed here.",
      inputSchema: {
        id: eventId,
        subtasks: subtasks("The complete new list"),
        occurrence: z.string().optional().describe("The `occurrence` value from list_events, to change one day of a repeating event"),
      },
    },
    ({ id, subtasks, occurrence }) => run(() => cal.setSubtasks(id, subtasks, occurrence)),
  );

  server.registerTool(
    "tick_subtask",
    {
      title: "Tick a subtask",
      description: "Tick one subtask of an event as done (or not done again with done: false). On a repeating event a tick counts for one day, so pass `occurrence`. In a shared event it counts for everyone in it.",
      inputSchema: {
        id: eventId,
        subtaskId: z.string().describe("The subtask's `id` from list_events or get_event"),
        done: z.boolean().optional().describe("Default true"),
        occurrence: z.string().optional().describe("The `occurrence` value from list_events, for a repeating event"),
      },
    },
    ({ id, subtaskId, done, occurrence }) => run(() => cal.tickSubtask(id, subtaskId, done ?? true, occurrence)),
  );

  server.registerTool(
    "delete_event",
    {
      title: "Delete event",
      description:
        "Delete an event or to-do. For a repeating event, pass `occurrence` (from list_events) to skip just that one; without it the WHOLE series is deleted. " +
        "Confirm with the user before deleting. Group events can't be deleted here.",
      inputSchema: {
        id: eventId,
        occurrence: z.string().optional().describe("The `occurrence` value of one occurrence of a repeating event"),
      },
      annotations: { destructiveHint: true },
    },
    ({ id, occurrence }) => run(() => cal.deleteEvent(id, occurrence)),
  );

  server.registerTool(
    "list_tasks",
    {
      title: "List open and overdue items",
      description:
        "The user's items that wait to be ticked (checkbox 'self'), overdue ones first, then those with no time yet, then upcoming ones. " +
        "Use status \"overdue\" for what they've missed: items whose end (or due date) passed without a tick. Reschedule one with update_event, or tick it with complete_task.",
      inputSchema: { status: z.enum(["open", "overdue", "completed", "all"]).optional().describe("Default open, which includes overdue") },
      annotations: { readOnlyHint: true },
    },
    ({ status }) =>
      run(async () => {
        const tasks = await cal.tasks(status ?? "open");
        return tasks.length ? { timeZone: cal.tz, items: tasks } : status === "overdue" ? "Nothing is overdue." : "Nothing to list.";
      }),
  );

  server.registerTool(
    "complete_task",
    {
      title: "Mark done",
      description: "Tick an item as done (or not done again with completed: false). For a repeating item pass `occurrence` to say which day.",
      inputSchema: {
        id: eventId,
        completed: z.boolean().optional().describe("Default true"),
        occurrence: z.string().optional().describe("The `occurrence` value from list_events or list_tasks, for a repeating item"),
      },
    },
    ({ id, completed, occurrence }) => run(() => cal.setCompleted(id, completed ?? true, occurrence)),
  );

  server.registerTool(
    "list_habits",
    {
      title: "List habits",
      description: "The user's habits: how often each was done today, its daily target, the current streak, and a count for each of the last `days` days (oldest first, ending today).",
      inputSchema: { days: z.number().int().min(1).max(365).optional().describe("Default 30") },
      annotations: { readOnlyHint: true },
    },
    ({ days }) =>
      run(async () => {
        const list = await listHabits(cal, days ?? 30);
        return list.habits.length ? { timeZone: cal.tz, ...list } : "No habits yet.";
      }),
  );

  server.registerTool(
    "find_free_time",
    {
      title: "Find free time",
      description:
        "Find open slots of at least `durationMinutes` between `from` and `to`, inside daily hours (default 09:00–17:00, weekdays). " +
        "Pass `friendUids` to find time when those friends are free too (uses the free/busy they share with the user).",
      inputSchema: {
        from: time("Start of the search window"),
        to: time("End of the search window (at most 62 days later)"),
        durationMinutes: z.number().int().min(5).max(1440),
        friendUids: z.array(z.string()).max(20).optional().describe("Friends who must also be free (uids from list_friends)"),
        dayStart: z.string().optional().describe('Earliest time of day, "HH:MM" in the user\'s zone. Default "09:00".'),
        dayEnd: z.string().optional().describe('Latest time of day, "HH:MM". Default "17:00". Use "24:00" for no limit.'),
        includeWeekends: z.boolean().optional().describe("Default false"),
        maxResults: z.number().int().min(1).max(50).optional().describe("Default 10"),
      },
      annotations: { readOnlyHint: true },
    },
    (a) =>
      run(() =>
        cal.findFreeTime({
          from: cal.parseTime(a.from, "from"),
          to: cal.parseTime(a.to, "to"),
          durationMinutes: a.durationMinutes,
          friendUids: a.friendUids ?? [],
          dayStart: a.dayStart ?? "09:00",
          dayEnd: a.dayEnd ?? "17:00",
          includeWeekends: a.includeWeekends ?? false,
          maxResults: a.maxResults ?? 10,
        }),
      ),
  );

  server.registerTool(
    "list_friends",
    {
      title: "List friends",
      description: `The user's friends with their uids, and how much of their calendars each side shares. ${visibilityHelp}`,
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      run(async () => {
        const f = await cal.friends();
        return f.length ? f.sort((a, b) => a.name.localeCompare(b.name)) : "The user has no friends on SyncSpace yet.";
      }),
  );

  server.registerTool(
    "get_friend_calendar",
    {
      title: "Get a friend's calendar",
      description: `A friend's calendar between \`from\` and \`to\`, at the level they share with the user. ${visibilityHelp} At "busy" you only get busy blocks; at "none" nothing.`,
      inputSchema: {
        friendUid: z.string().describe("uid from list_friends"),
        from: time("Start of the window"),
        to: time("End of the window (at most 62 days later)"),
      },
      annotations: { readOnlyHint: true },
    },
    ({ friendUid, from, to }) =>
      run(async () => {
        const s = cal.parseTime(from, "from");
        const e = cal.parseTime(to, "to");
        if (e <= s) throw new ToolError("`to` must be after `from`.");
        if (e.getTime() - s.getTime() > 62 * 86_400_000) throw new ToolError("Ask for at most 62 days at a time.");
        const res = await cal.friendCalendar(friendUid, s, e);
        if (res.level === "none") return "This friend doesn't share their calendar with the user.";
        return { sharedLevel: res.level, timeZone: cal.tz, items: res.items };
      }),
  );

  if (agent && agentOn) registerAgentTools(server, agent);
  return server;
}

const agentEventId = z.string().describe('Assistant calendar id from agent_list_events / agent_get_due, e.g. "a:abc123"');
const brief = z
  .string()
  .describe(
    "The note to your future self: what to do, why, where to look, and what 'done' means. You won't remember this conversation when the item comes up, so include everything you'll need.",
  );

/** The agent_* tools: the assistant's own calendar. Only registered while the user has it switched on. */
function registerAgentTools(server: McpServer, agent: AgentCalendar) {
  server.registerTool(
    "agent_list_events",
    {
      title: "List my assistant calendar",
      description:
        "Items on YOUR OWN assistant calendar (not the user's) between `from` and `to`, sorted by start, with a short preview of each brief. Each item is a note you left for your future self, or work the user assigned to you in the app. Use agent_get_event for the full brief, notes and summary.",
      inputSchema: {
        from: time("Start of the window"),
        to: time("End of the window (at most 93 days after `from`)"),
        status: z.enum(AGENT_STATUS_ENUM).optional().describe("Only items with this status"),
      },
      annotations: { readOnlyHint: true },
    },
    ({ from, to, status }) =>
      run(async () => {
        const cal = agent.cal;
        const s = cal.parseTime(from, "from");
        const e = cal.parseTime(to, "to");
        if (e <= s) throw new ToolError("`to` must be after `from`.");
        if (e.getTime() - s.getTime() > 93 * 86_400_000) throw new ToolError("List at most 93 days at a time.");
        const items = await agent.list(s, e, status);
        return items.length ? { timeZone: cal.tz, items } : "Nothing on your assistant calendar in that range.";
      }),
  );

  server.registerTool(
    "agent_get_due",
    {
      title: "What's due on my assistant calendar",
      description:
        "Items on your assistant calendar whose start time has come and that aren't finished (status planned or in_progress), oldest first, each with its full brief and notes. Start here when you're asked to get on with your work, or when an item's time arrives.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    () =>
      run(async () => {
        const items = await agent.due();
        return items.length ? { items } : "Nothing is due on your assistant calendar.";
      }),
  );

  server.registerTool(
    "agent_get_event",
    {
      title: "Read an assistant calendar item",
      description: "One item of your assistant calendar in full: the brief (yours, or the user's if they assigned it), every note in order, the summary if it's finished, its status and time. Read it before you start working on it.",
      inputSchema: { id: agentEventId },
      annotations: { readOnlyHint: true },
    },
    ({ id }) => run(() => agent.get(id)),
  );

  server.registerTool(
    "agent_create_event",
    {
      title: "Add to my assistant calendar",
      description:
        "Put a piece of work the user handed to you on YOUR OWN assistant calendar, as a note to your future self. Use this, not create_event, for your work: it keeps the user's calendar clear. " +
        "`start` is when the work should happen (later it may be triggered at that time). Write the `brief` so you can act on it cold. Optionally give it one of the user's event types (get_context lists them); without one, the user's default type for assistant items is used.",
      inputSchema: {
        title: z.string().min(1).max(200).describe("Short and specific, e.g. \"Draft Q1 budget email to Sam\""),
        start: time("When the work should happen"),
        end: time("When it should be done by. Defaults to 1 hour after start").optional(),
        brief,
        eventType: z.string().optional().describe("One of the user's event types"),
        firstNote: z.string().optional().describe("Anything already worth noting, e.g. what the user said when handing it over"),
      },
    },
    ({ firstNote, ...input }) => run(() => agent.create(input, firstNote)),
  );

  server.registerTool(
    "agent_update_event",
    {
      title: "Change an assistant calendar item",
      description:
        "Change an item on your assistant calendar: title, time (moving `start` without `end` keeps its length), brief, event type, or status (planned, in_progress, blocked, cancelled). " +
        "Rewrite the brief when the plan changes so your future self has the current version. To finish an item use agent_finish_event; to log progress use agent_add_note.",
      inputSchema: {
        id: agentEventId,
        title: z.string().min(1).max(200).optional(),
        start: time("New start").optional(),
        end: time("New end").optional(),
        brief: brief.optional(),
        eventType: z.string().nullable().optional().describe("One of the user's event types; null removes it"),
        status: z.enum(["planned", "in_progress", "blocked", "cancelled"]).optional(),
      },
    },
    ({ id, ...input }) => run(() => agent.update(id, input)),
  );

  server.registerTool(
    "agent_add_note",
    {
      title: "Add a note to an assistant calendar item",
      description:
        "Add a dated note to an item's running log as you work on it: what you did, what you found, decisions made, links, and what you'd need to know if you were interrupted now. Add notes often; they're how your future self (and the user) follow the work. " +
        "The first note moves a planned item to in_progress.",
      inputSchema: {
        id: agentEventId,
        text: z.string().min(1).describe("The note. Markdown is fine."),
        status: z.enum(["in_progress", "blocked"]).optional().describe("Also set the status"),
      },
    },
    ({ id, text, status }) => run(() => agent.addNote(id, text, status)),
  );

  server.registerTool(
    "agent_finish_event",
    {
      title: "Finish an assistant calendar item",
      description:
        "Close an item on your assistant calendar with a summary. Always end your work on an item with this. The summary says what was done, what's left, and next steps or anything the user should know. " +
        "outcome 'done' marks it completed (it counts as a task you did in the user's to-dos and insights); 'blocked' says you couldn't finish (say what you need); 'cancelled' says it's no longer needed (say why). " +
        "Pass `followUp` to book the next note on your calendar when the work continues later.",
      inputSchema: {
        id: agentEventId,
        summary: z.string().min(1).describe("What was done, what's left, next steps. Markdown is fine."),
        outcome: z.enum(["done", "blocked", "cancelled"]).optional().describe("Default done"),
        followUp: z
          .object({
            title: z.string().min(1).max(200),
            start: time("When to pick it up"),
            end: time("Defaults to 1 hour after start").optional(),
            brief,
          })
          .optional()
          .describe("A new item for the next step; it links back to this one"),
      },
    },
    ({ id, summary, outcome, followUp }) => run(() => agent.finish(id, summary, outcome ?? "done", followUp)),
  );

  server.registerTool(
    "agent_delete_event",
    {
      title: "Delete an assistant calendar item",
      description: "Delete an item from your assistant calendar, notes and all. Prefer agent_finish_event with outcome 'cancelled', which keeps the record; delete only mistakes or when the user asks.",
      inputSchema: { id: agentEventId },
      annotations: { destructiveHint: true },
    },
    ({ id }) => run(() => agent.remove(id)),
  );
}
