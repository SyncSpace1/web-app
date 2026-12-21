// The assistant calendar: users/{uid}/agentEvents/{id}. Each doc is an event doc in the usual shape
// (title, start, end, eventType + color, completed, completedAt) plus the assistant's own fields:
// status, brief, notes [{at, text}] and summary. Items are kind "task", so they are done only when
// ticked, never when their end passes. The AI writes them through the MCP server
// (lib/mcp/agent.ts); the apps show them, and the user can edit, tick or delete them.
// The phone app reads and writes the same shape (flutter_app/lib/services/agent_service.dart).
import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  type DocumentData,
  type Unsubscribe,
} from "firebase/firestore";
import { db } from "../firebase";
import type { AgentStatus, Item } from "../types";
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
    timeZone: localTimeZone(),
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
  typeId?: string | null;
  brief?: string;
  status?: AgentStatus;
}

/** Changes made by the user in the app. */
export async function updateAgentItem(uid: string, item: Item, patch: AgentPatch): Promise<void> {
  const data: DocumentData = { updatedAt: serverTimestamp() };
  if (patch.title !== undefined) data.title = patch.title;
  if (patch.start) data.start = Timestamp.fromDate(patch.start);
  if (patch.end) data.end = Timestamp.fromDate(patch.end);
  if (patch.brief !== undefined) data.brief = patch.brief;
  if ("typeId" in patch) {
    data.eventType = patch.typeId ?? null;
    data.color = typeColor(patch.typeId) ?? deleteField();
  }
  if (patch.status) {
    data.status = patch.status;
    if (patch.status === "done" && !item.completed) Object.assign(data, doneFields(true));
    if (patch.status !== "done" && item.completed) Object.assign(data, doneFields(false));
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

export async function deleteAgentItem(uid: string, item: Item): Promise<void> {
  await deleteDoc(doc(agentCol(uid), item.id));
}
