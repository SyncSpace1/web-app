// FCM web push (SPEC §6). Tokens are stored at users/{uid}/devices/{token}.
// Sending is done by Cloud Functions; this module only registers the browser.
import { deleteDoc, doc, serverTimestamp, setDoc } from "firebase/firestore";
import { db, app } from "./firebase";

export const VAPID_KEY = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY;

export function notificationsSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window && "serviceWorker" in navigator;
}

export function permission(): NotificationPermission | "unsupported" {
  return notificationsSupported() ? Notification.permission : "unsupported";
}

const TOKEN_KEY = "syncspace.fcmToken";

/** Asks for permission (must be called from a user gesture) and registers this browser for push. */
export async function enablePush(uid: string): Promise<"granted" | "denied" | "unsupported" | "no-vapid"> {
  if (!notificationsSupported()) return "unsupported";
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return "denied";
  if (!VAPID_KEY) return "no-vapid"; // in-app toasts and local reminders still work
  const { getMessaging, getToken, isSupported } = await import("firebase/messaging");
  if (!(await isSupported())) return "unsupported";
  const reg = await navigator.serviceWorker.register("/firebase-messaging-sw.js");
  const token = await getToken(getMessaging(app()), { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
  if (token) {
    await setDoc(
      doc(db(), "users", uid, "devices", token),
      { platform: "web", userAgent: navigator.userAgent.slice(0, 200), createdAt: serverTimestamp(), lastSeen: serverTimestamp() },
      { merge: true },
    );
    localStorage.setItem(TOKEN_KEY, token);
  }
  return "granted";
}

/** Refreshes lastSeen for an already-registered browser. */
export async function touchDevice(uid: string): Promise<void> {
  const token = typeof localStorage !== "undefined" ? localStorage.getItem(TOKEN_KEY) : null;
  if (!token || permission() !== "granted") return;
  await setDoc(doc(db(), "users", uid, "devices", token), { lastSeen: serverTimestamp() }, { merge: true }).catch(() => {});
}

export async function disablePush(uid: string): Promise<void> {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) return;
  try {
    const { getMessaging, deleteToken } = await import("firebase/messaging");
    await deleteToken(getMessaging(app()));
  } catch {
    /* ignore */
  }
  await deleteDoc(doc(db(), "users", uid, "devices", token)).catch(() => {});
  localStorage.removeItem(TOKEN_KEY);
}

export async function onForegroundMessage(cb: (title: string, body: string, link?: string) => void): Promise<() => void> {
  if (!notificationsSupported() || !VAPID_KEY) return () => {};
  const { getMessaging, onMessage, isSupported } = await import("firebase/messaging");
  if (!(await isSupported())) return () => {};
  return onMessage(getMessaging(app()), (p) => cb(p.notification?.title ?? "SyncSpace", p.notification?.body ?? "", p.data?.link));
}

/** System notification for local reminders while the tab is open but hidden. */
export function showLocalNotification(title: string, body: string) {
  if (permission() !== "granted" || document.visibilityState === "visible") return;
  try {
    new Notification(title, { body, icon: "/icon.svg", tag: `${title}-${body}` });
  } catch {
    /* some browsers only allow notifications from the SW */
  }
}
