// Serves the FCM service worker with the Firebase config injected from env,
// so the config isn't duplicated in /public.
import firebasePkg from "firebase/package.json";

export const dynamic = "force-static";

export function GET() {
  const config = {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  };
  const v = firebasePkg.version;
  const js = `
// Must be added before Firebase loads: its own click handler swallows the event for the
// notifications it shows, and only knows web links, not the syncspace:// ones the phone uses.
self.addEventListener("notificationclick", (event) => {
  event.stopImmediatePropagation();
  event.notification.close();
  const d = event.notification.data || {};
  const link = (d.FCM_MSG && d.FCM_MSG.data && d.FCM_MSG.data.link) || d.link || "";
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (list) => {
      // An open calendar tab shows it in place, so nothing being typed there is lost.
      const tab = list.find((c) => new URL(c.url).pathname === "/");
      if (!tab) return clients.openWindow(link ? "/?open=" + encodeURIComponent(link) : "/");
      if (link) tab.postMessage({ type: "syncspace-open", link });
      return tab.focus();
    })
  );
});
importScripts("https://www.gstatic.com/firebasejs/${v}/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/${v}/firebase-messaging-compat.js");
firebase.initializeApp(${JSON.stringify(config)});
const messaging = firebase.messaging();
messaging.onBackgroundMessage((payload) => {
  if (payload.notification) return; // FCM shows notification payloads itself
  const d = payload.data || {};
  self.registration.showNotification(d.title || "SyncSpace", { body: d.body || "", icon: "/icon.svg", data: d });
});
`;
  return new Response(js, {
    headers: { "Content-Type": "application/javascript; charset=utf-8", "Service-Worker-Allowed": "/", "Cache-Control": "no-cache" },
  });
}
