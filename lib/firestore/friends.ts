// Friends and requests, stored the way the phone app stores them:
//   users/{uid}.friends                        array of friend uids
//   users/{uid}/friends/{friendUid}            { uid, addedAt, visibility? }
//   users/{to}/friendRequests/incoming/requests/{from}    { fromUid, fromName, fromEmail, timestamp }
//   users/{from}/friendRequests/outgoing/requests/{to}    { toUid, toName, toEmail, timestamp }
// The array and the subcollection are always written together.
import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteField,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  writeBatch,
  type Unsubscribe,
} from "firebase/firestore";
import { db } from "../firebase";
import type { Friend, FriendRequest, Visibility } from "../types";
import { asVisibility, toDate } from "./convert";

const userDoc = (uid: string) => doc(db(), "users", uid);
const friendsCol = (uid: string) => collection(db(), "users", uid, "friends");
const requestsCol = (uid: string, box: "incoming" | "outgoing") => collection(db(), "users", uid, "friendRequests", box, "requests");

/** Union of the `friends` array and the subcollection, like the phone's sharing settings. */
export function subscribeFriends(uid: string, cb: (f: Friend[]) => void): Unsubscribe {
  let fromArray: string[] = [];
  const fromDocs = new Map<string, Friend>();
  const emit = () => {
    const out = new Map<string, Friend>(fromDocs);
    for (const id of fromArray) if (!out.has(id)) out.set(id, { uid: id });
    cb([...out.values()]);
  };
  const u1 = onSnapshot(userDoc(uid), (s) => {
    const arr = s.data()?.friends;
    fromArray = Array.isArray(arr) ? arr.filter((x): x is string => typeof x === "string") : [];
    emit();
  });
  const u2 = onSnapshot(friendsCol(uid), (snap) => {
    fromDocs.clear();
    snap.forEach((d) =>
      fromDocs.set(d.id, {
        uid: d.id,
        since: toDate(d.data().addedAt ?? d.data().since) ?? undefined,
        // Unset = my default level.
        visibility: d.data().visibility ? asVisibility(d.data().visibility, "busy") : undefined,
      }),
    );
    emit();
  });
  return () => {
    u1();
    u2();
  };
}

export function subscribeRequests(uid: string, cb: (incoming: FriendRequest[], outgoing: FriendRequest[]) => void): Unsubscribe {
  let incoming: FriendRequest[] = [];
  let outgoing: FriendRequest[] = [];
  const u1 = onSnapshot(
    requestsCol(uid, "incoming"),
    (s) => {
      incoming = s.docs.map((d) => ({
        id: d.id,
        from: d.id,
        to: uid,
        fromName: (d.data().fromName as string) ?? undefined,
        fromEmail: (d.data().fromEmail as string) ?? undefined,
        createdAt: toDate(d.data().timestamp) ?? undefined,
      }));
      cb(incoming, outgoing);
    },
    () => {},
  );
  const u2 = onSnapshot(
    requestsCol(uid, "outgoing"),
    (s) => {
      outgoing = s.docs.map((d) => ({
        id: d.id,
        from: uid,
        to: d.id,
        toName: (d.data().toName as string) ?? undefined,
        toEmail: (d.data().toEmail as string) ?? undefined,
        createdAt: toDate(d.data().timestamp) ?? undefined,
      }));
      cb(incoming, outgoing);
    },
    () => {},
  );
  return () => {
    u1();
    u2();
  };
}

type Person = { uid: string; displayName: string; email?: string };

export async function sendFriendRequest(me: Person, to: Person): Promise<"sent" | "accepted" | "exists"> {
  if ((await getDoc(doc(friendsCol(me.uid), to.uid))).exists()) return "exists";
  if ((await getDoc(doc(requestsCol(me.uid, "outgoing"), to.uid))).exists()) return "exists";
  // They already asked us: accept instead of sending a second request.
  if ((await getDoc(doc(requestsCol(me.uid, "incoming"), to.uid))).exists()) {
    await acceptFriendRequest({ id: to.uid, from: to.uid, to: me.uid }, me.uid);
    return "accepted";
  }
  const b = writeBatch(db());
  b.set(doc(requestsCol(me.uid, "outgoing"), to.uid), {
    toUid: to.uid,
    toName: to.displayName,
    toEmail: to.email ?? "",
    timestamp: serverTimestamp(),
  });
  b.set(doc(requestsCol(to.uid, "incoming"), me.uid), {
    fromUid: me.uid,
    fromName: me.displayName,
    fromEmail: me.email ?? "",
    timestamp: serverTimestamp(),
  });
  await b.commit();
  return "sent";
}

export async function acceptFriendRequest(req: FriendRequest, myUid: string): Promise<void> {
  const other = req.from === myUid ? req.to : req.from;
  const b = writeBatch(db());
  // Both sides start on their default sharing level. The rules only let me write
  // { uid, addedAt } on the other person's side.
  b.set(doc(friendsCol(myUid), other), { uid: other, addedAt: serverTimestamp() }, { merge: true });
  b.set(doc(friendsCol(other), myUid), { uid: myUid, addedAt: serverTimestamp() });
  b.update(userDoc(myUid), { friends: arrayUnion(other) });
  b.update(userDoc(other), { friends: arrayUnion(myUid) });
  b.delete(doc(requestsCol(myUid, "incoming"), other));
  b.delete(doc(requestsCol(other, "outgoing"), myUid));
  await b.commit();
}

/** Decline a request sent to me, or cancel one I sent: both copies are removed. */
export async function respondFriendRequest(req: FriendRequest, _status: "declined" | "cancelled"): Promise<void> {
  void _status;
  const b = writeBatch(db());
  b.delete(doc(requestsCol(req.to, "incoming"), req.from));
  b.delete(doc(requestsCol(req.from, "outgoing"), req.to));
  await b.commit();
}

export async function removeFriend(myUid: string, friendUid: string): Promise<void> {
  const b = writeBatch(db());
  b.delete(doc(friendsCol(myUid), friendUid));
  b.delete(doc(friendsCol(friendUid), myUid));
  b.update(userDoc(myUid), { friends: arrayRemove(friendUid) });
  b.update(userDoc(friendUid), { friends: arrayRemove(myUid) });
  try {
    await b.commit();
  } catch {
    // Rules deployed before 2026-12-06 don't let me take myself out of the other
    // person's `friends` array; do everything else.
    const c = writeBatch(db());
    c.delete(doc(friendsCol(myUid), friendUid));
    c.delete(doc(friendsCol(friendUid), myUid));
    c.update(userDoc(myUid), { friends: arrayRemove(friendUid) });
    await c.commit();
  }
}

/** `null` goes back to the default level. */
export async function setFriendVisibility(myUid: string, friendUid: string, visibility: Visibility | null): Promise<void> {
  await setDoc(doc(friendsCol(myUid), friendUid), { uid: friendUid, visibility: visibility ?? deleteField() }, { merge: true });
}
