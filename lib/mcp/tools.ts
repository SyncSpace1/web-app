// The MCP tools SyncSpace offers to AI apps. Each one is a thin wrapper around lib/mcp/calendar.ts:
// a name, a description the AI reads to decide when to use it, an input schema, and a handler.
import "server-only";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { Calendar, nowContext, ToolError } from "./calendar";
import { FirestoreError } from "./firestore";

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
const visibilityHelp = "Sharing levels: none < busy (free/busy only) < titles < full (titles, descriptions, locations).";

export function createServer(cal: Calendar): McpServer {
  const server = new McpServer(
    { name: "syncspace", title: "SyncSpace", version: "1.0.0" },
    {
      instructions:
        "SyncSpace is the user's calendar: events, to-dos, friends and groups. Events and to-dos are one kind of item: its `checkbox` is 'self' (open until ticked), 'auto' (ticks itself off when it ends) or 'none' (a plain block that is never done). Call get_context first to learn the user's time zone, today's date and event types. " +
        "Always confirm with the user before deleting events or creating events shared with friends. Times you show the user should be in their time zone.",
    },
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
      description: "Find the user's events and to-dos whose title, description or location contains `query` (case-insensitive), closest to today first. Use it to find an event's id.",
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
      description: "Full details of one event or to-do: description, repeat rule and next occurrences, reminder, participants of a shared event.",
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
        "Pass `withFriends` (friend uids from list_friends) to create a shared event that appears on their calendars too and that they can edit; confirm with the user first.",
      inputSchema: {
        title: z.string().min(1),
        start: time("Start. Leave out for a to-do with no time").optional(),
        end: time("End. Defaults to 1 hour after start (or the same day for all-day events)").optional(),
        ...eventFields,
        withFriends: z.array(z.string()).max(29).optional().describe("Friend uids to share this event with"),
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
        "On a repeating event this changes the WHOLE series; to remove a single occurrence use delete_event with `occurrence`. Group events can't be changed here.",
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

  return server;
}
