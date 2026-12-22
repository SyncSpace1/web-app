"use client";
// One item of the assistant calendar: work for the AI, whether it booked it itself or I did. I can
// change everything the AI can: when it happens, its status, the brief, the running notes and the
// closing summary. Ticking it off here counts as done by me.
import { useEffect, useState } from "react";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useData } from "@/components/providers/DataProvider";
import { useMe } from "@/components/providers/AuthProvider";
import { useItemActions } from "@/components/calendar/useItemActions";
import { DEFAULT_EVENT_COLOR } from "@/components/calendar/useOccurrences";
import { addAgentNote, changeAgentNote, subscribeAgentItem, updateAgentItem } from "@/lib/firestore/agent";
import { normalizeColor } from "@/lib/firestore/eventTypes";
import { fmtDate, fmtRange, fmtTime } from "@/lib/dates";
import { Button, PanelHeader } from "@/components/ui/ui";
import { Icon } from "@/components/ui/Icon";
import { RichText } from "@/components/ui/RichText";
import { AGENT_STATUS_LABELS, AGENT_STATUSES, type AgentStatus, type Item, type Occurrence } from "@/lib/types";
import { EventEditor } from "./EventEditor";

const STATUS_COLORS: Record<AgentStatus, string> = {
  planned: "var(--muted)",
  in_progress: "var(--accent)",
  done: "#4caf50",
  blocked: "#e57373",
  cancelled: "var(--muted)",
};

/** The same limits as the AI's own notes and summary (lib/mcp/agent.ts). */
const NOTE_MAX = 4000;
const SUMMARY_MAX = 8000;

export function AgentDetails({ occ, editing }: { occ: Occurrence; editing?: boolean }) {
  const { setPanel, refreshOpen, closePanel } = useCalendar();
  const { typeMap } = useData();
  const { user } = useMe();
  const actions = useItemActions();
  // Followed live: the AI can be adding to it, and it can be dragged, while it's open.
  const [live, setLive] = useState<Item | null>(null);
  useEffect(() => subscribeAgentItem(user.uid, occ.item.id, setLive, (e) => console.warn("[SyncSpace] assistant item not followed", e)), [user.uid, occ.item.id]);
  const color = (live?.typeId && typeMap.get(live.typeId)?.color) || (live?.color ? normalizeColor(live.color) : DEFAULT_EVENT_COLOR);
  // Into the panel itself, so the keyboard shortcuts act on it as it is now.
  useEffect(() => {
    if (live?.start && live !== occ.item) refreshOpen({ ...occ, item: live, series: live, start: live.start, end: live.end ?? live.start, color });
  }, [live, occ, color, refreshOpen]);

  const it = occ.item;
  const type = it.typeId ? typeMap.get(it.typeId) : undefined;
  const agent = it.agent!;

  if (editing) return <EventEditor occ={occ} onDone={(o) => (o ? setPanel({ mode: "details", occ }) : closePanel())} />;

  const setStatus = (status: AgentStatus) => status !== agent.status && actions.guard(() => updateAgentItem(user.uid, it, { status }));

  return (
    <div className="flex h-full flex-col">
      <PanelHeader title="Assistant" subtitle="On your assistant's calendar" onClose={closePanel} />
      <div className="ss-slide-in min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pb-4 pt-1">
        <div className="rounded-md p-4" style={{ background: `color-mix(in srgb, ${occ.color} 24%, transparent)`, boxShadow: `inset 4px 0 0 ${occ.color}` }}>
          <h3 className={`break-words text-xl font-bold leading-tight ${it.completed ? "line-through opacity-60" : ""}`}>{it.title}</h3>
          <p className="mt-1.5 text-sm font-semibold">{fmtRange(occ.start, occ.end, it.allDay)}</p>
          {type && (
            <p className="mt-1 flex items-center gap-2 text-sm text-muted">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: type.color }} />
              {type.name}
            </p>
          )}
        </div>

        <Button variant={it.completed ? "outline" : "primary"} className="w-full" onClick={() => actions.toggleComplete(occ, !it.completed)}>
          <Icon name="check" size={16} /> {it.completed ? "Mark as not done" : "Mark as done"}
        </Button>

        <section>
          <h4 className="mb-1.5 text-xs font-semibold text-muted">Status</h4>
          <div role="radiogroup" aria-label="Status" className="flex flex-wrap gap-1.5">
            {AGENT_STATUSES.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={s === agent.status} onClick={() => setStatus(s)} className={`ss-chip ${s === agent.status ? "ss-chip-on" : ""}`}>
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: STATUS_COLORS[s] }} />
                {AGENT_STATUS_LABELS[s]}
              </button>
            ))}
          </div>
          {it.completed && <p className="mt-1.5 text-xs text-muted">Done by {it.completedBy === "assistant" ? "the assistant" : "you"}.</p>}
        </section>

        <Block title="Brief">{agent.brief ? <RichText text={agent.brief} className="text-sm" /> : <p className="text-sm text-muted">No brief. Edit it to say what needs doing.</p>}</Block>

        <Block title={`Notes${agent.notes.length ? ` (${agent.notes.length})` : ""}`}>
          {agent.notes.length > 0 && (
            <ol className="mb-3 space-y-2.5">
              {agent.notes.map((n) => (
                <li key={`${n.at.getTime()}-${n.text}`} className="border-l-2 border-line pl-2.5">
                  <Written
                    label="note"
                    text={n.text}
                    max={NOTE_MAX}
                    heading={`${fmtDate(n.at, { month: "short", day: "numeric" })}, ${fmtTime(n.at)}`}
                    onSave={(text) => actions.guard(() => changeAgentNote(user.uid, it, n, text))}
                    onRemove={() => actions.guard(() => changeAgentNote(user.uid, it, n, null))}
                  />
                </li>
              ))}
            </ol>
          )}
          <Written label="note" add="Add a note" max={NOTE_MAX} onSave={(text) => actions.guard(() => addAgentNote(user.uid, it, text))} />
        </Block>

        <Block title="Summary">
          <Written
            key={agent.summary ? "summary" : "none"}
            label="summary"
            add="Add a summary"
            text={agent.summary}
            max={SUMMARY_MAX}
            onSave={(summary) => actions.guard(() => updateAgentItem(user.uid, it, { summary }))}
            onRemove={() => actions.guard(() => updateAgentItem(user.uid, it, { summary: "" }))}
          />
        </Block>
      </div>

      <div className="flex gap-2 p-4">
        <Button className="flex-1" variant="outline" onClick={() => setPanel({ mode: "details", occ, editing: true })}>
          <Icon name="edit" size={15} /> Edit
        </Button>
        <Button variant="outline" aria-label="Duplicate (Ctrl+D)" title="Duplicate (Ctrl+D)" onClick={() => actions.duplicate(occ)}>
          <Icon name="copy" size={15} />
        </Button>
        <Button
          variant="danger"
          aria-label="Delete"
          title="Delete"
          onClick={async () => {
            if (await actions.remove(occ)) closePanel();
          }}
        >
          <Icon name="trash" size={15} />
        </Button>
      </div>
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h4 className="mb-1.5 text-xs font-semibold text-muted">{title}</h4>
      <div className="rounded-sm bg-bg p-3">{children}</div>
    </section>
  );
}

/** A piece of the log, changed where it stands. Without `text` it's a button that opens an empty box. */
function Written({
  label,
  text,
  add,
  heading,
  max,
  onSave,
  onRemove,
}: {
  label: string;
  text?: string;
  add?: string;
  heading?: string;
  max: number;
  onSave: (text: string) => Promise<boolean>;
  onRemove?: () => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!draft?.trim() || busy) return;
    setBusy(true);
    if (await onSave(draft.trim())) setDraft(null);
    setBusy(false);
  };

  if (draft !== null)
    return (
      <div className="space-y-2">
        <textarea
          autoFocus
          className="ss-input min-h-24"
          aria-label={text ? `Edit ${label}` : `New ${label}`}
          maxLength={max}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              save();
            } else if (e.key === "Escape") {
              e.stopPropagation();
              setDraft(null);
            }
          }}
        />
        <div className="flex gap-2">
          <Button size="sm" onClick={save} loading={busy} disabled={!draft.trim()}>
            Save
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
            Cancel
          </Button>
        </div>
      </div>
    );
  if (!text)
    return (
      <button type="button" onClick={() => setDraft("")} className="ss-chip">
        <Icon name="plus" size={13} /> {add}
      </button>
    );
  const body = <RichText text={text} className="text-sm" />;
  return (
    <div>
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">{heading ? <span className="text-2xs font-semibold tabular-nums text-muted">{heading}</span> : body}</div>
        <button type="button" aria-label={`Edit ${label}`} title={`Edit ${label}`} onClick={() => setDraft(text)} className="rounded-tile p-1 text-muted hover:bg-text/10 hover:text-text">
          <Icon name="edit" size={13} />
        </button>
        {onRemove && (
          <button type="button" aria-label={`Delete ${label}`} title={`Delete ${label}`} onClick={onRemove} className="rounded-tile p-1 text-muted hover:bg-danger/20 hover:text-danger">
            <Icon name="trash" size={13} />
          </button>
        )}
      </div>
      {heading && body}
    </div>
  );
}
