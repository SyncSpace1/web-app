// Events shared between friends live in sharedEvents/{id}, like a group's events: everyone in
// `participants` can read AND edit them, and only the owner changes who is in it. They carry no
// event type; each viewer colours them by the friend they're shared with (profile.friendColors).
import { collection, getDocs, onSnapshot, query, where, type Unsubscribe } from "firebase/firestore";
import { db } from "../firebase";
import type { Item, ItemException } from "../types";
import { exceptionsFromDoc, itemFromDoc } from "./convert";
import { occurrenceKeyFor } from "../recurrence";
import type { RangeData } from "./items";

export const sharedCol = () => collection(db(), "sharedEvents");

function readAll(snap: { forEach: (cb: (d: { id: string; data: () => Record<string, unknown> }) => void) => void }): RangeData {
  const items: Item[] = [];
  const exceptions = new Map<string, Map<string, ItemException>>();
  snap.forEach((d) => {
    const data = d.data();
    const item = itemFromDoc(d.id, data);
    items.push(item);
    if (item.rrule) {
      const ex = exceptionsFromDoc(data, occurrenceKeyFor);
      if (ex.size) exceptions.set(d.id, ex);
    }
  });
  return { items, exceptions };
}

/** Every event I'm part of (mine and my friends'), live. */
export function subscribeShared(uid: string, cb: (data: RangeData) => void): Unsubscribe {
  return onSnapshot(
    query(sharedCol(), where("participants", "array-contains", uid)),
    (snap) => cb(readAll(snap)),
    () => cb({ items: [], exceptions: new Map() }),
  );
}

/** One-off read, for my published busy time. */
export async function fetchShared(uid: string): Promise<RangeData> {
  return readAll(await getDocs(query(sharedCol(), where("participants", "array-contains", uid))));
}
