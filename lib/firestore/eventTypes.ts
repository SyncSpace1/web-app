// users/{uid}/eventTypes/{name}: the doc id is the type's name, and events point at
// it through `eventType` (plus a copy of its colour in `color`), as on the phone.
import { collection, deleteDoc, deleteField, doc, getDoc, getDocs, onSnapshot, query, setDoc, where, writeBatch, type Unsubscribe } from "firebase/firestore";
import { typeCheckbox } from "../completion";
import { db } from "../firebase";
import type { EventType } from "../types";
import { setTypeColors } from "./typeColors";

const col = (uid: string) => collection(db(), "users", uid, "eventTypes");

export function subscribeEventTypes(uid: string, cb: (types: EventType[]) => void): Unsubscribe {
  return onSnapshot(col(uid), (snap) => {
    const types = snap.docs.map((d, i) => ({
      id: d.id,
      name: d.id,
      color: normalizeColor(d.data().color),
      order: typeof d.data().order === "number" ? d.data().order : 1000 + i,
      countsAsBusy: d.data().countsAsBusy !== false, // default on (SPEC §3.2)
      checkbox: typeCheckbox(d.data()),
    }));
    types.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
    setTypeColors(types);
    cb(types);
  });
}

/**
 * Any stored colour as "#RRGGBB". The phone writes "#AARRGGBB" (alpha first, as
 * Flutter prints a colour); the web writes "#RRGGBB". Both apps read both.
 */
export function normalizeColor(c: unknown): string {
  if (typeof c === "number" && Number.isFinite(c)) c = (c >>> 0).toString(16).padStart(8, "0");
  if (typeof c !== "string" || !c) return "#90A4AE";
  const s = c.trim().replace(/^(#|0x)/i, "");
  if (/^[0-9a-f]{8}$/i.test(s)) return `#${s.slice(2).toUpperCase()}`;
  return /^[0-9a-f]{6}$/i.test(s) ? `#${s.toUpperCase()}` : "#90A4AE";
}

/** Doc ids can't contain "/". */
export const cleanTypeName = (name: string) => name.replace(/\//g, "_").trim();

export async function createEventType(uid: string, name: string, color: string): Promise<string> {
  const id = cleanTypeName(name);
  if (!id) throw new Error("Give the type a name.");
  if ((await getDoc(doc(col(uid), id))).exists()) throw new Error(`You already have a type called "${id}".`);
  await setDoc(doc(col(uid), id), { name: id, color, countsAsBusy: true });
  return id;
}

/** Changes colour, "counts as busy" and/or the checkbox new items start with (undefined = my default). A new colour is copied onto the type's events. */
export async function updateEventType(uid: string, id: string, patch: Partial<Pick<EventType, "color" | "countsAsBusy" | "checkbox">>): Promise<void> {
  const box = "checkbox" in patch ? { checkbox: patch.checkbox ?? deleteField(), autoComplete: deleteField() } : {};
  await setDoc(doc(col(uid), id), { ...patch, ...box }, { merge: true });
  if (patch.color) await rewriteEvents(uid, id, { color: patch.color });
}

/** The name is the doc id, so a rename is a new doc plus re-pointing the type's events. */
export async function renameEventType(uid: string, type: EventType, newName: string): Promise<string> {
  const id = cleanTypeName(newName);
  if (!id || id === type.id) return type.id;
  if ((await getDoc(doc(col(uid), id))).exists()) throw new Error(`You already have a type called "${id}".`);
  await setDoc(doc(col(uid), id), { name: id, color: type.color, countsAsBusy: type.countsAsBusy, ...(type.checkbox ? { checkbox: type.checkbox } : {}) });
  await rewriteEvents(uid, type.id, { eventType: id });
  await deleteDoc(doc(col(uid), type.id));
  return id;
}

async function rewriteEvents(uid: string, typeName: string, patch: Record<string, unknown>): Promise<void> {
  const events = await getDocs(query(collection(db(), "users", uid, "events"), where("eventType", "==", typeName)));
  for (let i = 0; i < events.docs.length; i += 400) {
    const b = writeBatch(db());
    events.docs.slice(i, i + 400).forEach((d) => b.update(d.ref, patch));
    await b.commit();
  }
}

/** Deletes only the type. Its events stay and keep the colour saved on them. */
export async function deleteEventType(uid: string, id: string): Promise<void> {
  await deleteDoc(doc(col(uid), id));
}

/** The colour choices for event types and groups: the phone app's presets, in its order. */
export const TYPE_PALETTE = ["#E57373", "#F06292", "#9575CD", "#64B5F6", "#4DD0E1", "#4DB6AC", "#81C784", "#FFD54F", "#A1887F", "#90A4AE"];
/** What the phone starts a new type or group on. */
export const DEFAULT_TYPE_COLOR = "#64B5F6";
