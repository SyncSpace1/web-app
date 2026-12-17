// Sharing settings and the derived access list (SPEC §3.1, §3.3):
//   users/{uid}/friends/{friendUid}.visibility   my level for one friend (unset = default)
//   users/{uid}/groupSharing/{gid}               { visibility } my level for one group (unset = default)
//   users/{uid}/access/{viewerUid}               { level, updatedAt } highest level across friend + groups
// The access list is what security rules check before a viewer reads shared/*_{level}.
import { collection, deleteDoc, doc, getDoc, getDocs, onSnapshot, query, serverTimestamp, setDoc, where, writeBatch, type Unsubscribe } from "firebase/firestore";
import { db } from "../firebase";
import { LEVEL_RANK, type Visibility } from "../types";
import { asVisibility } from "./convert";

const groupSharingCol = (uid: string) => collection(db(), "users", uid, "groupSharing");
const accessCol = (uid: string) => collection(db(), "users", uid, "access");

export function subscribeGroupSharing(uid: string, cb: (levels: Record<string, Visibility>) => void): Unsubscribe {
  return onSnapshot(
    groupSharingCol(uid),
    (snap) => cb(Object.fromEntries(snap.docs.map((d) => [d.id, asVisibility(d.data().visibility, "busy")]))),
    () => cb({}),
  );
}

/** `null` goes back to the default level. */
export async function setGroupSharing(uid: string, gid: string, visibility: Visibility | null): Promise<void> {
  if (visibility) await setDoc(doc(groupSharingCol(uid), gid), { visibility });
  else await deleteDoc(doc(groupSharingCol(uid), gid));
}

export const maxLevel = (a: Visibility, b: Visibility): Visibility => (LEVEL_RANK[a] >= LEVEL_RANK[b] ? a : b);

export interface SharingInputs {
  defaultLevel: Visibility;
  friends: { uid: string; visibility?: Visibility }[];
  groups: { id: string; memberIds: string[] }[];
  groupLevels: Record<string, Visibility>;
}

/** Final level per viewer: the highest across their friend route and every shared group. */
export function computeAccess(me: string, x: SharingInputs): Map<string, Visibility> {
  const out = new Map<string, Visibility>();
  const raise = (viewer: string, lvl: Visibility) => {
    if (viewer === me) return;
    out.set(viewer, maxLevel(out.get(viewer) ?? "none", lvl));
  };
  for (const f of x.friends) raise(f.uid, f.visibility ?? x.defaultLevel);
  for (const g of x.groups) {
    const lvl = x.groupLevels[g.id] ?? x.defaultLevel;
    for (const m of g.memberIds) raise(m, lvl);
  }
  return out;
}

/** The level one viewer gets, for "Preview as…" a friend. */
export function levelForViewer(me: string, viewer: string, x: SharingInputs): Visibility {
  return computeAccess(me, x).get(viewer) ?? "none";
}

/** Rewrites users/{me}/access to match `computeAccess`, touching only docs that changed. */
export async function syncAccess(me: string, x: SharingInputs): Promise<void> {
  const want = computeAccess(me, x);
  const have = await getDocs(accessCol(me));
  const b = writeBatch(db());
  let n = 0;
  const seen = new Set<string>();
  for (const d of have.docs) {
    seen.add(d.id);
    const lvl = want.get(d.id) ?? "none";
    if (lvl === "none") {
      b.delete(d.ref);
      n++;
    } else if (d.data().level !== lvl) {
      b.set(d.ref, { level: lvl, updatedAt: serverTimestamp() });
      n++;
    }
  }
  for (const [viewer, lvl] of want) {
    if (seen.has(viewer) || lvl === "none") continue;
    b.set(doc(accessCol(me), viewer), { level: lvl, updatedAt: serverTimestamp() });
    n++;
  }
  if (n) await b.commit();
}

/** The level `owner` has granted me, live. Missing or unreadable = none. */
export function subscribeAccessFrom(owner: string, viewer: string, cb: (level: Visibility) => void): Unsubscribe {
  return onSnapshot(
    doc(accessCol(owner), viewer),
    (s) => cb(s.exists() ? asVisibility(s.data().level, "none") : "none"),
    () => cb("none"),
  );
}

/** The levels several people have granted me, live. */
export function subscribeLevelsFrom(owners: string[], viewer: string, cb: (uid: string, level: Visibility) => void): Unsubscribe {
  const unsubs = owners.map((o) => subscribeAccessFrom(o, viewer, (level) => cb(o, level)));
  return () => unsubs.forEach((u) => u());
}

export async function accessFrom(owner: string, viewer: string): Promise<Visibility> {
  try {
    const s = await getDoc(doc(accessCol(owner), viewer));
    return s.exists() ? asVisibility(s.data().level, "none") : "none";
  } catch {
    return "none";
  }
}

/** Group ids I belong to, for callers that only have a uid. */
export async function myGroupIds(uid: string): Promise<string[]> {
  const s = await getDocs(query(collection(db(), "groups"), where("members", "array-contains", uid)));
  return s.docs.map((d) => d.id);
}
