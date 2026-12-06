// groups/{gid} in the phone app's shape:
//   { name, color, createdBy, admins[], members[], invitedEmails[], createdAt }
// An invite is an email in `invitedEmails`. The invited person joins by moving
// themselves into `members` (the rules allow exactly that), so nobody is added
// without accepting.
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from "firebase/firestore";
import { db } from "../firebase";
import type { Group, GroupInvite } from "../types";
import { toDate } from "./convert";
import { normalizeColor } from "./eventTypes";

const groupsCol = () => collection(db(), "groups");
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export function groupFromDoc(id: string, d: Record<string, unknown>): Group {
  const memberIds = strings(d.members);
  const adminIds = strings(d.admins);
  return {
    id,
    name: (d.name as string) ?? "Group",
    color: normalizeColor(d.color ?? "#F72585"),
    ownerId: (d.createdBy as string) ?? adminIds[0] ?? "",
    adminIds,
    memberIds,
    invitedEmails: strings(d.invitedEmails),
    createdAt: toDate(d.createdAt) ?? undefined,
  };
}

export function subscribeMyGroups(uid: string, cb: (g: Group[]) => void, onError?: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(groupsCol(), where("members", "array-contains", uid)),
    (s) => cb(s.docs.map((d) => groupFromDoc(d.id, d.data())).sort((a, b) => a.name.localeCompare(b.name))),
    (e) => onError?.(e),
  );
}

export async function createGroup(uid: string, name: string, color: string): Promise<string> {
  const ref = await addDoc(groupsCol(), {
    name: name.trim(),
    color,
    createdBy: uid,
    admins: [uid],
    members: [uid],
    invitedEmails: [],
    createdAt: serverTimestamp(),
  });
  return ref.id;
}

export async function updateGroup(gid: string, patch: Partial<Pick<Group, "name" | "color">>): Promise<void> {
  await updateDoc(doc(groupsCol(), gid), patch);
}

export async function promoteToAdmin(gid: string, uid: string) {
  await updateDoc(doc(groupsCol(), gid), { admins: arrayUnion(uid) });
}

export async function demoteAdmin(group: Group, uid: string) {
  if (group.adminIds.length <= 1) throw new Error("A group needs at least one admin.");
  await updateDoc(doc(groupsCol(), group.id), { admins: arrayRemove(uid) });
}

/** Removes a member; hands admin to the next member if needed; deletes the group when it empties. */
export async function removeMember(group: Group, uid: string): Promise<"removed" | "deleted"> {
  const remaining = group.memberIds.filter((m) => m !== uid);
  if (remaining.length === 0) {
    await deleteGroup(group.id);
    return "deleted";
  }
  const remainingAdmins = group.adminIds.filter((a) => a !== uid && remaining.includes(a));
  await updateDoc(doc(groupsCol(), group.id), {
    members: arrayRemove(uid),
    admins: remainingAdmins.length ? arrayRemove(uid) : [remaining[0]],
  });
  return "removed";
}

export async function deleteGroup(gid: string): Promise<void> {
  const events = await getDocs(collection(db(), "groups", gid, "events"));
  for (let i = 0; i < events.docs.length; i += 400) {
    const b = writeBatch(db());
    events.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref));
    await b.commit();
  }
  await deleteDoc(doc(groupsCol(), gid));
}

// ---------- invites ----------

/** Invites by email. The rules match it against the invited person's sign-in email. */
export async function inviteToGroup(group: Group, target: { uid?: string; email?: string }): Promise<"invited" | "member" | "exists"> {
  const email = target.email?.trim().toLowerCase();
  if (target.uid && group.memberIds.includes(target.uid)) return "member";
  if (!email) throw new Error("That person has no email on their profile.");
  if (group.invitedEmails.map((e) => e.toLowerCase()).includes(email)) return "exists";
  await updateDoc(doc(groupsCol(), group.id), { invitedEmails: arrayUnion(email) });
  return "invited";
}

function invitesFor(g: Group, email: string): GroupInvite {
  return {
    id: `${g.id}:${email}`,
    groupId: g.id,
    groupName: g.name,
    groupColor: g.color,
    memberCount: g.memberIds.length,
    invitedEmail: email,
    invitedBy: g.ownerId,
  };
}

/** Groups that list my email in `invitedEmails`. */
export function subscribeMyInvites(uid: string, email: string, cb: (i: GroupInvite[]) => void): Unsubscribe {
  if (!email) {
    cb([]);
    return () => {};
  }
  return onSnapshot(
    query(groupsCol(), where("invitedEmails", "array-contains", email)),
    (s) =>
      cb(
        s.docs
          .map((d) => groupFromDoc(d.id, d.data()))
          .filter((g) => !g.memberIds.includes(uid))
          .map((g) => invitesFor(g, email)),
      ),
    () => cb([]),
  );
}

/** Pending invites of one group (for its members). */
export function groupInvites(group: Group): GroupInvite[] {
  return group.invitedEmails.map((e) => invitesFor(group, e));
}

export async function acceptInvite(invite: GroupInvite, uid: string): Promise<void> {
  await updateDoc(doc(groupsCol(), invite.groupId), {
    members: arrayUnion(uid),
    invitedEmails: arrayRemove(invite.invitedEmail),
  });
}

/** Decline (as the invited person) or cancel (as a member): the email leaves the list. */
export async function respondInvite(invite: GroupInvite, _status: "declined" | "cancelled"): Promise<void> {
  void _status;
  await updateDoc(doc(groupsCol(), invite.groupId), { invitedEmails: arrayRemove(invite.invitedEmail) });
}

export async function groupExists(gid: string): Promise<boolean> {
  try {
    return (await getDoc(doc(groupsCol(), gid))).exists();
  } catch {
    return true;
  }
}
