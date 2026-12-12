// Events shared with specific friends. The owner keeps the real event in users/{uid}/events
// (with `sharedWith: [friendUid]`) and a read-only mirror lives in sharedEvents/{ownerUid}_{eventId},
// which every participant can read. Only the owner's client writes the mirror.
import { collection, deleteDoc, doc, onSnapshot, query, serverTimestamp, setDoc, where, type Unsubscribe } from "firebase/firestore";
import { db } from "../firebase";
import type { Item, ItemException } from "../types";
import { exceptionsFromDoc, itemFromDoc, itemToDoc } from "./convert";
import { occurrenceKeyFor } from "../recurrence";
import { getPublicUser } from "./users";
import { typeColor } from "./typeColors";
import type { RangeData } from "./items";

const col = () => collection(db(), "sharedEvents");
export const sharedDocId = (ownerUid: string, eventId: string) => `${ownerUid}_${eventId}`;

/** Creates, updates or removes the mirror so it matches `item`'s current `sharedWith`. */
export async function syncSharedEvent(ownerUid: string, item: Item): Promise<void> {
  const ref = doc(col(), sharedDocId(ownerUid, item.id));
  const friends = (item.sharedWith ?? []).filter((u) => u !== ownerUid);
  if (!friends.length || item.kind !== "event" || !item.start) {
    await deleteDoc(ref).catch(() => {});
    return;
  }
  const owner = await getPublicUser(ownerUid);
  await setDoc(ref, {
    // The type name means nothing to the friend; the colour is carried instead.
    ...itemToDoc({ ...item, sharedWith: undefined, typeId: undefined, reminders: undefined, completed: false }, "create"),
    ...(item.typeId ? { color: typeColor(item.typeId) ?? item.color ?? null } : item.color ? { color: item.color } : {}),
    owner: ownerUid,
    ownerName: owner.displayName,
    eventId: item.id,
    participants: [ownerUid, ...friends],
    updatedAt: serverTimestamp(),
  });
}

export async function removeSharedEvent(ownerUid: string, eventId: string): Promise<void> {
  await deleteDoc(doc(col(), sharedDocId(ownerUid, eventId))).catch(() => {});
}

/** Events other people shared with me, with their exceptions, as RangeData-shaped items. */
export function subscribeSharedWithMe(uid: string, cb: (data: RangeData & { owners: Record<string, { uid: string; name: string }> }) => void): Unsubscribe {
  return onSnapshot(
    query(col(), where("participants", "array-contains", uid)),
    (snap) => {
      const items: Item[] = [];
      const exceptions = new Map<string, Map<string, ItemException>>();
      const owners: Record<string, { uid: string; name: string }> = {};
      snap.forEach((d) => {
        const data = d.data();
        if (data.owner === uid) return;
        const item = itemFromDoc(d.id, data);
        items.push(item);
        owners[d.id] = { uid: data.owner as string, name: (data.ownerName as string) || "A friend" };
        if (item.rrule) {
          const ex = exceptionsFromDoc(data, occurrenceKeyFor);
          if (ex.size) exceptions.set(d.id, ex);
        }
      });
      cb({ items, exceptions, owners });
    },
    () => cb({ items: [], exceptions: new Map(), owners: {} }),
  );
}
