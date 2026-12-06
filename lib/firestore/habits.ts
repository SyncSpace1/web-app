// Habit tracker, in the same documents as the phone app:
//   users/{uid}/habits/{id}                 { name, color, target, order, createdAt }
//   users/{uid}/habitLogs/{habitId}_{yyyy}  { habitId, year, days: { MMdd: count } }
// One log document per habit per year, so a year's graph is a single read.
import { addDoc, collection, deleteField, doc, getDocs, onSnapshot, query, serverTimestamp, setDoc, updateDoc, where, writeBatch, type Unsubscribe } from "firebase/firestore";
import { db } from "../firebase";
import { habitLogField, habitLogId, type Habit, type HabitCounts } from "../habits";
import { normalizeColor } from "./eventTypes";

const habitsCol = (uid: string) => collection(db(), "users", uid, "habits");
const logsCol = (uid: string) => collection(db(), "users", uid, "habitLogs");

export const HABIT_PALETTE = ["#7BD389", "#4DB6AC", "#4CC9F0", "#64B5F6", "#9575CD", "#F06292", "#F72585", "#E57373", "#FFB703", "#90A4AE"];

export function subscribeHabits(uid: string, cb: (habits: Habit[]) => void, onError?: (e: unknown) => void): Unsubscribe {
  return onSnapshot(
    habitsCol(uid),
    (snap) => {
      const list: Habit[] = snap.docs.map((d) => {
        const v = d.data();
        const target = typeof v.target === "number" ? Math.round(v.target) : 1;
        return {
          id: d.id,
          name: String(v.name ?? ""),
          color: typeof v.color === "string" ? normalizeColor(v.color) : HABIT_PALETTE[0],
          target: Math.min(99, Math.max(1, target)),
          order: typeof v.order === "number" ? v.order : 0,
        };
      });
      list.sort((a, b) => a.order - b.order || a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
      cb(list);
    },
    onError,
  );
}

/** Counts of every habit for the given years. */
export function subscribeHabitCounts(uid: string, years: number[], cb: (counts: HabitCounts) => void, onError?: (e: unknown) => void): Unsubscribe {
  return onSnapshot(
    query(logsCol(uid), where("year", "in", years)),
    (snap) => {
      const out: HabitCounts = {};
      for (const d of snap.docs) {
        const v = d.data();
        if (typeof v.habitId !== "string" || typeof v.year !== "number" || !v.days || typeof v.days !== "object") continue;
        const m = (out[v.habitId] ??= {});
        for (const [k, n] of Object.entries(v.days as Record<string, unknown>)) {
          if (k.length === 4 && typeof n === "number" && n > 0) m[`${v.year}-${k.slice(0, 2)}-${k.slice(2)}`] = Math.round(n);
        }
      }
      cb(out);
    },
    onError,
  );
}

export async function setHabitCount(uid: string, habitId: string, day: Date, count: number): Promise<void> {
  await setDoc(
    doc(logsCol(uid), habitLogId(habitId, day.getFullYear())),
    { habitId, year: day.getFullYear(), days: { [habitLogField(day)]: count > 0 ? count : deleteField() } },
    { merge: true },
  );
}

export async function createHabit(uid: string, h: { name: string; color: string; target: number }): Promise<void> {
  await addDoc(habitsCol(uid), { name: h.name.trim(), color: h.color, target: h.target, order: Date.now(), createdAt: serverTimestamp() });
}

export async function updateHabit(uid: string, id: string, h: { name: string; color: string; target: number }): Promise<void> {
  await updateDoc(doc(habitsCol(uid), id), { name: h.name.trim(), color: h.color, target: h.target });
}

/** Deletes a habit and all of its history. */
export async function deleteHabit(uid: string, id: string): Promise<void> {
  const logs = await getDocs(query(logsCol(uid), where("habitId", "==", id)));
  const batch = writeBatch(db());
  logs.docs.forEach((d) => batch.delete(d.ref));
  batch.delete(doc(habitsCol(uid), id));
  await batch.commit();
}
