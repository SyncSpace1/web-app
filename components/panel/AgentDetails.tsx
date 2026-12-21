"use client";
// One item of the assistant calendar: a note the AI left for its future self, or work I gave it. Shows its status,
// brief, running notes and closing summary. I can change its title, time, type and brief, tick it
// off (it then counts as done by me), reopen it or delete it. The notes and summary are the
// assistant's, written through the MCP server.
import { useState } from "react";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useData } from "@/components/providers/DataProvider";
import { useMe } from "@/components/providers/AuthProvider";
import { useDialog } from "@/components/providers/DialogProvider";
import { useToast } from "@/components/providers/ToastProvider";
import { deleteAgentItem, setAgentDone, updateAgentItem } from "@/lib/firestore/agent";
import { fmtDate, fmtRange, fmtTime } from "@/lib/dates";
import { Button, Field, PanelHeader } from "@/components/ui/ui";
import { Icon } from "@/components/ui/Icon";
import { RichText } from "@/components/ui/RichText";
import { AGENT_STATUS_LABELS, type AgentStatus, type Occurrence } from "@/lib/types";

const STATUS_COLORS: Record<AgentStatus, string> = {
  planned: "var(--muted)",
  in_progress: "var(--accent)",
  done: "#4caf50",
  blocked: "#e57373",
  cancelled: "var(--muted)",
};

/** "2026-12-19T09:30" for a datetime-local input, in local time. */
function toInput(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function AgentDetails({ occ }: { occ: Occurrence }) {
  const { setPanel } = useCalendar();
  const { typeMap, eventTypes } = useData();
  const { user } = useMe();
  const dialog = useDialog();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const it = occ.item;
  const agent = it.agent!;
  const back = () => setPanel({ mode: "tasks" });
  const type = it.typeId ? typeMap.get(it.typeId) : undefined;

  const run = async (fn: () => Promise<void>, done?: string) => {
    setBusy(true);
    try {
      await fn();
      if (done) toast(done);
      return true;
    } catch (e) {
      console.warn("[SyncSpace] assistant item change failed", e);
      toast("Couldn't save that. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (editing) return <AgentEditor occ={occ} onDone={() => setEditing(false)} eventTypes={eventTypes} run={run} uid={user.uid} />;

  const toggleDone = async () => {
    const next = !it.completed;
    if (!(await run(() => setAgentDone(user.uid, it, next)))) return;
    const item = { ...it, completed: next, completedBy: undefined, completedAt: next ? new Date() : null, agent: { ...agent, status: (next ? "done" : "in_progress") as AgentStatus } };
    setPanel({ mode: "details", occ: { ...occ, item, series: item } });
  };

  return (
    <div className="flex h-full flex-col">
      <PanelHeader title="Assistant" subtitle="On your assistant's calendar" onClose={back} />
      <div className="ss-slide-in min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <div className="flex items-start gap-3">
          <span className="mt-1.5 h-3.5 w-3.5 shrink-0 rounded-[4px] border border-dashed border-text/40" style={{ background: occ.color }} />
          <div className="min-w-0">
            <h3 className={`break-words text-xl font-black leading-tight ${it.completed ? "line-through opacity-60" : ""}`}>{it.title}</h3>
            <p className="mt-1 text-sm text-muted">{fmtRange(occ.start, occ.end, it.allDay)}</p>
          </div>
        </div>

        <dl className="space-y-2.5 text-sm">
          <div className="flex items-center gap-2.5">
            <Icon name="bot" size={16} className="shrink-0 text-muted" />
            <span className="rounded-full px-2 py-0.5 text-xs font-extrabold" style={{ color: STATUS_COLORS[agent.status], boxShadow: `inset 0 0 0 1.5px ${STATUS_COLORS[agent.status]}` }}>
              {AGENT_STATUS_LABELS[agent.status]}
            </span>
            {it.completed && <span className="text-muted">by {it.completedBy === "assistant" ? "the assistant" : "you"}</span>}
          </div>
          {type && (
            <div className="flex items-center gap-2.5">
              <Icon name="tasks" size={16} className="shrink-0 text-muted" />
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: type.color }} />
              <span>{type.name}</span>
            </div>
          )}
        </dl>

        <Block title="Brief">{agent.brief ? <RichText text={agent.brief} className="text-sm" /> : <p className="text-sm text-muted">No brief.</p>}</Block>

        <Block title={`Notes${agent.notes.length ? ` (${agent.notes.length})` : ""}`}>
          {agent.notes.length === 0 ? (
            <p className="text-sm text-muted">No notes yet.</p>
          ) : (
            <ol className="space-y-2.5">
              {agent.notes.map((n, i) => (
                <li key={i} className="border-l-2 border-line pl-2.5">
                  <div className="text-[11px] font-bold tabular-nums text-muted">
                    {fmtDate(n.at, { month: "short", day: "numeric" })} · {fmtTime(n.at)}
                  </div>
                  <RichText text={n.text} className="text-sm" />
                </li>
              ))}
            </ol>
          )}
        </Block>

        {agent.summary && (
          <Block title="Summary">
            <RichText text={agent.summary} className="text-sm" />
          </Block>
        )}
      </div>

      <div className="space-y-2 border-t border-line p-3">
        <Button variant={it.completed ? "outline" : "primary"} className="w-full" onClick={toggleDone} disabled={busy}>
          <Icon name="check" size={16} /> {it.completed ? "Reopen" : "Mark as done"}
        </Button>
        <div className="flex gap-2">
          <Button className="flex-1" onClick={() => setEditing(true)} disabled={busy}>
            <Icon name="edit" size={15} /> Edit
          </Button>
          <Button
            variant="danger"
            disabled={busy}
            onClick={async () => {
              if (!(await dialog.confirm(`Delete "${it.title}"?`, { body: "Its notes and summary go with it.", confirmLabel: "Delete", danger: true }))) return;
              if (await run(() => deleteAgentItem(user.uid, it), "Deleted")) back();
            }}
          >
            <Icon name="trash" size={15} /> Delete
          </Button>
        </div>
      </div>
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h4 className="mb-1.5 text-xs font-extrabold uppercase tracking-wide text-muted">{title}</h4>
      <div className="rounded-[8px] bg-bg p-3">{children}</div>
    </section>
  );
}

function AgentEditor({
  occ,
  onDone,
  eventTypes,
  run,
  uid,
}: {
  occ: Occurrence;
  onDone: () => void;
  eventTypes: { id: string; name: string }[];
  run: (fn: () => Promise<void>, done?: string) => Promise<boolean>;
  uid: string;
}) {
  const { setPanel } = useCalendar();
  const it = occ.item;
  const [title, setTitle] = useState(it.title);
  const [start, setStart] = useState(toInput(occ.start));
  const [end, setEnd] = useState(toInput(occ.end));
  const [typeId, setTypeId] = useState(it.typeId ?? "");
  const [brief, setBrief] = useState(it.agent?.brief ?? "");
  const s = new Date(start);
  const e = new Date(end);
  const valid = title.trim() && !isNaN(s.getTime()) && !isNaN(e.getTime()) && e > s;

  const save = async () => {
    if (!valid) return;
    const patch = { title: title.trim(), start: s, end: e, typeId: typeId || null, brief };
    if (!(await run(() => updateAgentItem(uid, it, patch), "Saved"))) return;
    const item = { ...it, title: patch.title, start: s, end: e, typeId: patch.typeId, agent: { ...it.agent!, brief } };
    setPanel({ mode: "details", occ: { ...occ, item, series: item, start: s, end: e } });
  };

  return (
    <div className="flex h-full flex-col">
      <PanelHeader title="Edit assistant item" onClose={onDone} />
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        <Field label="Title">
          <input className="ss-input" value={title} onChange={(ev) => setTitle(ev.target.value)} autoFocus />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Starts">
            <input type="datetime-local" className="ss-input" value={start} onChange={(ev) => setStart(ev.target.value)} />
          </Field>
          <Field label="Ends">
            <input type="datetime-local" className="ss-input" value={end} onChange={(ev) => setEnd(ev.target.value)} />
          </Field>
        </div>
        <Field label="Event type">
          <select className="ss-input" value={typeId} onChange={(ev) => setTypeId(ev.target.value)}>
            <option value="">No type</option>
            {eventTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Brief: what the assistant should do">
          <textarea className="ss-input min-h-32" value={brief} onChange={(ev) => setBrief(ev.target.value)} />
        </Field>
        {!valid && <p className="text-xs text-muted">It needs a title, and its end must come after its start.</p>}
      </div>
      <div className="flex gap-2 border-t border-line p-3">
        <Button className="flex-1" onClick={save} disabled={!valid}>
          <Icon name="check" size={15} /> Save
        </Button>
        <Button variant="outline" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
