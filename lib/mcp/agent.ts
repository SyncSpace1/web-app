// The assistant calendar behind the agent_* MCP tools: users/{uid}/agentEvents/{id}. It belongs to
// the AI agent, not to the user: each item is a note the agent leaves for its future self (a brief,
// a running log of notes, and a closing summary). Docs use the event shape the apps read
// (lib/firestore/agent.ts and flutter_app/lib/services/agent_service.dart): title, start, end,
// eventType + color, kind "task", completed/completedAt/completedBy, plus status, brief, notes,
// summary. The data is kept trigger-friendly: one item = one piece of work with a start time.
import "server-only";
import { AGENT_STATUSES, type AgentStatus, type Item } from "../types";
import { itemFromDoc } from "../firestore/convert";
import type { Doc } from "./firestore";
import { Calendar, ToolError } from "./calendar";

export interface AgentSettings {
  enabled: boolean;
  defaultType?: string;
}

export interface AgentInput {
  title?: string;
  start?: string;
  end?: string;
  brief?: string;
  eventType?: string | null;
  status?: AgentStatus;
}

const NOTE_MAX = 4000;
const BRIEF_MAX = 8000;
const SUMMARY_MAX = 8000;
const MAX_NOTES = 200;
const LOOKBACK_DAYS = 14;
const OPEN: AgentStatus[] = ["planned", "in_progress"];

/** Agent item ids carry an "a:" prefix, so they never mix with ids of the user's own events. */
export const agentId = (docId: string) => `a:${docId}`;
export function parseAgentId(id: string): string {
  const m = /^a:([A-Za-z0-9_-]+)$/.exec(id.trim());
  if (!m) throw new ToolError(`"${id}" isn't an assistant calendar id. They look like "a:abc123"; get them from agent_list_events or agent_get_due.`);
  return m[1];
}

export class AgentCalendar {
  constructor(
    readonly cal: Calendar,
    readonly settings: AgentSettings,
  ) {}

  private get col() {
    return `users/${this.cal.uid}/agentEvents`;
  }

  private item(d: Doc): Item {
    return this.cal.local(() => itemFromDoc(d.id, d.data));
  }

  /** What the AI reads about an item. `full` adds the brief, every note and the summary. */
  describe(d: Doc, full: boolean): Record<string, unknown> {
    const it = this.item(d);
    const a = it.agent!;
    const out: Record<string, unknown> = {
      id: agentId(d.id),
      title: it.title,
      start: it.start ? this.cal.fmt(it.start) : null,
      end: it.end ? this.cal.fmt(it.end) : null,
      status: a.status,
      eventType: it.typeId ?? null,
    };
    if (it.completed) {
      out.completedAt = it.completedAt ? this.cal.fmt(it.completedAt) : null;
      out.completedBy = it.completedBy === "assistant" ? "assistant" : "user";
    }
    if (full) {
      out.brief = a.brief;
      out.notes = a.notes.map((n) => ({ at: this.cal.fmt(n.at), text: n.text }));
      out.summary = a.summary ?? null;
    } else {
      out.briefPreview = a.brief.length > 160 ? `${a.brief.slice(0, 157)}…` : a.brief;
      out.noteCount = a.notes.length;
      out.hasSummary = !!a.summary;
    }
    return out;
  }

  private async load(id: string): Promise<Doc> {
    const docId = parseAgentId(id);
    const d = await this.cal.fs.get(`${this.col}/${docId}`);
    if (!d || !this.item(d).agent) throw new ToolError(`No assistant calendar item ${id}. It may have been deleted; list items with agent_list_events.`);
    return d;
  }

  /** The event type to store (and its colour): the one asked for, else the user's default. */
  private async typeFields(name: string | null | undefined, creating: boolean): Promise<Record<string, unknown>> {
    if (name === undefined && !creating) return {};
    const want = name === undefined ? this.settings.defaultType : name;
    if (!want) return { eventType: null, color: undefined };
    const types = await this.cal.eventTypes();
    const t = types.find((x) => x.name.toLowerCase() === want.toLowerCase());
    if (!t) {
      // A stale default type shouldn't block the agent; a wrong name it passed should be fixed.
      if (name === undefined) return { eventType: null, color: undefined };
      throw new ToolError(`"${want}" isn't one of the user's event types: ${types.map((x) => x.name).join(", ") || "they have none"}. Call get_context for the list.`);
    }
    return { eventType: t.name, color: t.color };
  }

  private times(input: AgentInput, base: Item | null): { start: Date; end: Date } | null {
    if (!input.start && !input.end) return null;
    const start = input.start ? this.cal.parseTime(input.start, "start") : base!.start!;
    const oldLen = base?.start && base.end ? base.end.getTime() - base.start.getTime() : 3_600_000;
    const end = input.end ? this.cal.parseTime(input.end, "end") : new Date(start.getTime() + oldLen);
    if (end <= start) throw new ToolError("`end` must be after `start`.");
    return { start, end };
  }

  // ---------- reads ----------

  async list(from: Date, to: Date, status?: AgentStatus): Promise<Record<string, unknown>[]> {
    const docs = await this.cal.fs.query(this.col, [
      { field: "start", op: ">=", value: new Date(from.getTime() - LOOKBACK_DAYS * 86_400_000) },
      { field: "start", op: "<", value: to },
    ]);
    return docs
      .filter((d) => {
        const it = this.item(d);
        return it.agent && (it.end ?? it.start!) > from && (!status || it.agent.status === status);
      })
      .sort((a, b) => this.item(a).start!.getTime() - this.item(b).start!.getTime())
      .map((d) => this.describe(d, false));
  }

  /** Open items whose start has come: what the agent should pick up now. */
  async due(): Promise<Record<string, unknown>[]> {
    const now = new Date();
    const docs = await this.cal.fs.query(this.col, [{ field: "completed", op: "==", value: false }]);
    return docs
      .filter((d) => {
        const it = this.item(d);
        return it.agent && OPEN.includes(it.agent.status) && !!it.start && it.start <= now;
      })
      .sort((a, b) => this.item(a).start!.getTime() - this.item(b).start!.getTime())
      .map((d) => this.describe(d, true));
  }

  async get(id: string): Promise<Record<string, unknown>> {
    return this.describe(await this.load(id), true);
  }

  // ---------- writes ----------

  async create(input: AgentInput & { title: string; start: string; brief: string }, firstNote?: string): Promise<Record<string, unknown>> {
    const t = this.times(input, null)!;
    const brief = input.brief.trim();
    if (!brief) throw new ToolError("Write a `brief`: what your future self should do and why. It's all you'll have when this comes up.");
    if (brief.length > BRIEF_MAX) throw new ToolError(`Keep the brief under ${BRIEF_MAX} characters; put details in notes as you go.`);
    const now = new Date();
    const data: Record<string, unknown> = {
      kind: "task",
      title: input.title.trim(),
      start: t.start,
      end: t.end,
      allDay: false,
      timeZone: this.cal.tz,
      priority: 0,
      completed: false,
      completedAt: null,
      status: input.status && OPEN.includes(input.status) ? input.status : "planned",
      brief,
      notes: firstNote?.trim() ? [{ at: now, text: firstNote.trim().slice(0, NOTE_MAX) }] : [],
      ...(await this.typeFields(input.eventType, true)),
      createdBy: this.cal.uid,
      createdVia: "mcp",
      createdAt: now,
      updatedAt: now,
    };
    const docId = await this.cal.fs.create(this.col, data);
    return this.get(agentId(docId));
  }

  async update(id: string, input: AgentInput): Promise<Record<string, unknown>> {
    const d = await this.load(id);
    const it = this.item(d);
    const patch: Record<string, unknown> = {};
    if (input.title !== undefined) patch.title = input.title.trim();
    const t = this.times(input, it);
    if (t) Object.assign(patch, t);
    if (input.brief !== undefined) {
      if (input.brief.length > BRIEF_MAX) throw new ToolError(`Keep the brief under ${BRIEF_MAX} characters.`);
      patch.brief = input.brief;
    }
    Object.assign(patch, await this.typeFields(input.eventType, false));
    if (input.status) {
      if (input.status === "done") throw new ToolError("Finish an item with agent_finish_event, which also records your summary.");
      patch.status = input.status;
      if (it.completed) Object.assign(patch, { completed: false, completedAt: null, completedBy: undefined });
    }
    if (!Object.keys(patch).length) throw new ToolError("Nothing to change: pass at least one field.");
    await this.cal.fs.update(d.path, { ...patch, updatedAt: new Date() });
    return this.get(id);
  }

  async addNote(id: string, text: string, status?: AgentStatus): Promise<Record<string, unknown>> {
    const d = await this.load(id);
    const it = this.item(d);
    const body = text.trim();
    if (!body) throw new ToolError("The note is empty.");
    if (body.length > NOTE_MAX) throw new ToolError(`Keep each note under ${NOTE_MAX} characters; add several if you need to.`);
    if (status === "done") throw new ToolError("Finish an item with agent_finish_event, which also records your summary.");
    const notes = it.agent!.notes;
    if (notes.length >= MAX_NOTES) throw new ToolError(`This item already has ${MAX_NOTES} notes. Finish it with a summary and book a follow-up with agent_finish_event.`);
    const now = new Date();
    const patch: Record<string, unknown> = { notes: [...notes, { at: now, text: body }], updatedAt: now };
    // Writing a note means the work has started, unless a status is given.
    const next = status ?? (it.agent!.status === "planned" ? "in_progress" : undefined);
    if (next) patch.status = next;
    await this.cal.fs.update(d.path, patch);
    return this.get(id);
  }

  async finish(
    id: string,
    summary: string,
    outcome: "done" | "blocked" | "cancelled",
    followUp?: { title: string; start: string; end?: string; brief: string },
  ): Promise<Record<string, unknown>> {
    const d = await this.load(id);
    const it = this.item(d);
    const text = summary.trim();
    if (!text) throw new ToolError("Write a `summary`: what you did, what's left and anything your future self or the user should know.");
    if (text.length > SUMMARY_MAX) throw new ToolError(`Keep the summary under ${SUMMARY_MAX} characters.`);
    const now = new Date();
    const done = outcome === "done";
    await this.cal.fs.update(d.path, {
      summary: text,
      status: outcome,
      completed: done,
      completedAt: done ? now : null,
      // Finished by the agent: counts as done by the assistant in the user's to-dos and insights.
      completedBy: done ? "assistant" : undefined,
      updatedAt: now,
    });
    const out: Record<string, unknown> = { finished: await this.get(id) };
    if (followUp) {
      const brief = `${followUp.brief.trim()}\n\nFollows on from "${it.title}" (${id}); read its summary first.`;
      out.followUp = await this.create({ ...followUp, eventType: it.typeId ?? undefined, brief });
    }
    return out;
  }

  async remove(id: string): Promise<Record<string, unknown>> {
    const d = await this.load(id);
    await this.cal.fs.delete(d.path);
    return { deleted: { id, title: this.item(d).title } };
  }
}

export const AGENT_STATUS_ENUM = AGENT_STATUSES as [AgentStatus, ...AgentStatus[]];

/** users/{uid}.agentCalendar as the MCP server needs it. Off unless switched on. */
export function agentSettingsFromDoc(data: Record<string, unknown> | undefined): AgentSettings {
  const v = data?.agentCalendar as Record<string, unknown> | undefined;
  return { enabled: v?.enabled === true, defaultType: typeof v?.defaultType === "string" && v.defaultType ? v.defaultType : undefined };
}
