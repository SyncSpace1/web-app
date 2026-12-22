// The assistant calendar: users/{uid}/agentEvents/{id}. Each doc is an event doc in the usual shape
// (title, start, end, eventType + color, completed, completedAt) plus the assistant's own fields:
// status, brief, notes [{at, text}] and summary. Items are kind "task", so they are done only when
// ticked, never when their end passes. The AI writes them through the MCP server
// (lib/mcp/agent.ts); in the apps the user can change everything the AI can.
// The phone app reads and writes the same shape (flutter_app/lib/services/agent_service.dart).
import {
  addDoc,
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  type DocumentData,
  type Unsubscribe,
} from "firebase/firestore";
import { db } from "../firebase";
import type { AgentNote, AgentStatus, Item } from "../types";
import { itemFromDoc } from "./convert";
import { typeColor } from "./typeColors";
import { addDays, localTimeZone } from "../dates";

/** Items that started this long before a window can still reach into it. */
const LOOKBACK_DAYS = 14;

export const agentCol = (uid: string) => collection(db(), "users", uid, "agentEvents");

const rangeQuery = (uid: string, start: Date, end: Date) =>
  query(agentCol(uid), where("start", ">=", Timestamp.fromDate(addDays(start, -LOOKBACK_DAYS))), where("start", "<", Timestamp.fromDate(end)));

const toItems = (docs: { id: string; data: () => DocumentData }[]): Item[] => docs.map((d) => itemFromDoc(d.id, d.data())).filter((i) => i.agent);

/** The assistant's items starting in [start, end) (with a look-back for long ones), live. */
export function subscribeAgentRange(uid: string, start: Date, end: Date, cb: (items: Item[]) => void, onError?: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    rangeQuery(uid, start, end),
    (snap) => cb(toItems(snap.docs)),
    (e) => onError?.(e),
  );
}

export async function fetchAgentRange(uid: string, start: Date, end: Date): Promise<Item[]> {
  return toItems((await getDocs(rangeQuery(uid, start, end))).docs);
}

/** One item, live: the AI can be adding to it while it's open. Says nothing once it's gone. */
export function subscribeAgentItem(uid: string, id: string, cb: (item: Item) => void, onError?: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    doc(agentCol(uid), id),
    (snap) => {
      const data = snap.data({ serverTimestamps: "estimate" });
      const item = data && itemFromDoc(snap.id, data);
      if (item?.agent) cb(item);
    },
    (e) => onError?.(e),
  );
}

/** Every finished assistant item, live: they join my completed to-dos. */
export function subscribeAgentDone(uid: string, cb: (items: Item[]) => void, onError?: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(agentCol(uid), where("completed", "==", true)),
    (snap) => cb(toItems(snap.docs)),
    (e) => onError?.(e),
  );
}

export interface NewAgentItem {
  title: string;
  start: Date;
  end: Date;
  typeId: string | null;
  brief: string;
  /** The zone its times are given in; this device's when left out. */
  timeZone?: string;
}

/** Work I hand to the assistant from the item form. The same doc agent_create_event writes. */
export function newAgentDoc(uid: string, input: NewAgentItem): DocumentData {
  const color = typeColor(input.typeId);
  return {
    kind: "task",
    title: input.title,
    start: Timestamp.fromDate(input.start),
    end: Timestamp.fromDate(input.end),
    allDay: false,
    timeZone: input.timeZone ?? localTimeZone(),
    priority: 0,
    completed: false,
    completedAt: null,
    status: "planned",
    brief: input.brief,
    notes: [],
    eventType: input.typeId,
    ...(color ? { color } : {}),
    createdBy: uid,
    createdVia: "app",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

export async function createAgentItem(uid: string, input: NewAgentItem): Promise<void> {
  await addDoc(agentCol(uid), newAgentDoc(uid, input));
}

export interface AgentPatch {
  title?: string;
  start?: Date;
  end?: Date;
  timeZone?: string;
  typeId?: string | null;
  brief?: string;
  status?: AgentStatus;
  /** Empty removes it. */
  summary?: string;
}

/** Changes made by the user in the app. */
export async function updateAgentItem(uid: string, item: Item, patch: AgentPatch): Promise<void> {
  const data: DocumentData = { updatedAt: serverTimestamp() };
  if (patch.title !== undefined) data.title = patch.title;
  if (patch.start) data.start = Timestamp.fromDate(patch.start);
  if (patch.end) data.end = Timestamp.fromDate(patch.end);
  if (patch.timeZone) data.timeZone = patch.timeZone;
  if (patch.brief !== undefined) data.brief = patch.brief;
  if (patch.summary !== undefined) data.summary = patch.summary || deleteField();
  if ("typeId" in patch) {
    data.eventType = patch.typeId ?? null;
    data.color = typeColor(patch.typeId) ?? deleteField();
  }
  if (patch.status) {
    if ((patch.status === "done") !== item.completed) Object.assign(data, doneFields(!item.completed));
    data.status = patch.status;
  }
  await updateDoc(doc(agentCol(uid), item.id), data);
}

/** Ticked or reopened by me: "done", or back to "in progress". */
function doneFields(done: boolean): DocumentData {
  return done
    ? { completed: true, completedAt: serverTimestamp(), completedBy: deleteField(), status: "done" }
    : { completed: false, completedAt: null, completedBy: deleteField(), status: "in_progress" };
}

export async function setAgentDone(uid: string, item: Item, done: boolean): Promise<void> {
  await updateDoc(doc(agentCol(uid), item.id), { ...doneFields(done), updatedAt: serverTimestamp() });
}

export async function addAgentNote(uid: string, item: Item, text: string): Promise<void> {
  await updateDoc(doc(agentCol(uid), item.id), { notes: arrayUnion({ at: Timestamp.now(), text }), updatedAt: serverTimestamp() });
}

/** Rewrites one note, or removes it when `text` is null. Read and written together, so a note the AI adds meanwhile stays. */
export async function changeAgentNote(uid: string, item: Item, note: AgentNote, text: string | null): Promise<void> {
  const ref = doc(agentCol(uid), item.id);
  await runTransaction(db(), async (tx) => {
    const notes = ((await tx.get(ref)).data()?.notes ?? []) as DocumentData[];
    const at = notes.findIndex((n) => n?.text === note.text && n?.at?.toMillis?.() === note.at.getTime());
    if (at < 0) throw new Error("That note has changed since. Try again.");
    tx.update(ref, { notes: text === null ? notes.filter((_, i) => i !== at) : notes.map((n, i) => (i === at ? { ...n, text } : n)), updatedAt: serverTimestamp() });
  });
}

export async function deleteAgentItem(uid: string, item: Item): Promise<void> {
  await deleteDoc(doc(agentCol(uid), item.id));
}
