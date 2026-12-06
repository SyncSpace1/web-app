# SyncSpace — Web app

Next.js 16 + React 19 + Tailwind 4 client for SyncSpace. It shares the Firebase project
`syncspace-a2d49` (Auth + Firestore) with the Flutter app. See `../SPEC.md` and `../SPEC-web.md`.

```bash
npm install
npm run dev        # http://localhost:3000
npm run lint
npm run build
```

## Config (`.env.local`)
`NEXT_PUBLIC_FIREBASE_*` as before, plus optionally:

| Variable | Needed for |
|---|---|
| `NEXT_PUBLIC_FIREBASE_VAPID_KEY` | FCM web push (Firebase Console → Project settings → Cloud Messaging → Web Push certificates). Without it, reminders and alerts still show in the open tab. |

## Layout
```
app/                      layout, page (login ↔ app), icon.svg, firebase-messaging-sw.js route
lib/
  firebase.ts             single init (Auth, Firestore with offline cache)
  types.ts                typed mirror of the SPEC §4.3 data model
  dates.ts, recurrence.ts RRULE expansion in local wall-clock time (DST-safe)
  expand.ts               items + exceptions → concrete occurrences (deduped)
  firestore/              items (events), shared, sharing, users, friends, groups, eventTypes, convert
  google.ts               one-way Google Calendar import
  auth.ts                 Google + Apple popups, account linking
  notifications.ts        FCM token registration (users/{uid}/devices)
components/
  providers/              Theme, Auth, Toast, Dialog, Data, Calendar (UI state), Drag
  calendar/               TimeGrid (day/3-day/week), MonthGrid, heatmap, item actions
  panel/                  Tasks, event editor/details, Friends, Groups, Group, Settings
  shell/                  NavRail, ContextPanel, keyboard shortcuts, background services
```

## Data model used
The web app reads and writes the same Firestore documents as the phone app, which is the source of
truth. `lib/firestore/*` translates between those documents and the web's internal types
(`lib/types.ts`):

- `users/{uid}/events/{id}`: events and to-dos (`kind`: `event` | `task`; to-dos without a time have
  `start`/`end` null). `eventType` is the type's name and `color` is copied from it. `recurrence` is
  `"RRULE:…"`, `exdates` are skipped occurrences, and `overrides` is a map of changed occurrences
  keyed by the occurrence's original start (UTC ISO string). `reminderMin` is `-1` for none.
- `users/{uid}/eventTypes/{name}`: the doc id is the type's name; `color`, `countsAsBusy`.
- Friends: `users/{uid}.friends[]` and `users/{uid}/friends/{friendUid}`; requests in
  `users/{uid}/friendRequests/incoming|outgoing/requests/{otherUid}`.
- `groups/{gid}`: `members`, `admins`, `createdBy`, `invitedEmails` (an invite is the person's email
  in that list), and `groups/{gid}/events`.
- Sharing (SPEC §3): `users/{uid}/groupSharing/{gid}`, `users/{uid}/access/{viewerUid}`,
  `users/{uid}/shared/{yyyy-mm}_{busy|titles|full}`.
- Habits: `users/{uid}/habits/{id}` (`name`, `color`, `target` times a day, `order`) and one log per
  habit per year, `users/{uid}/habitLogs/{habitId}_{yyyy}` = `{habitId, year, days: {MMdd: count}}`.
- Google import: `users/{uid}/googleCalendars/{id}`; imported events use the id
  `{calendarId}_{eventId}`.

Known differences from the phone:
- The phone only understands daily/weekly/monthly repeats with an interval, count or end date. A
  repeat made here with specific weekdays or a yearly rule shows on the phone as plain weekly, or not
  at all.
- The phone expands repeats in UTC and the web in local time, so a changed or skipped occurrence can
  be keyed differently across a daylight-saving change.

## Phones
Phone browsers don't get the web app. `app/layout.tsx` checks the user agent and shows
`components/mobile/MobileDownload.tsx`, which links to the APK on this repo's `apk` release
(`releases/latest/download/syncspace.apk`). iPhones are told to use a computer.

To publish a new phone build, replace the file on the release. Nothing here needs committing or
redeploying:

```bash
cd ../flutter_app
flutter build apk --release
gh release upload apk "build/app/outputs/flutter-apk/app-release.apk#syncspace.apk" --repo SyncSpace1/web-app --clobber
```

## Backend work this needs (outside `web-app/`)
- **Security rules** live in `flutter_app/firestore.rules`; deploy with
  `firebase deploy --only firestore:rules` from `flutter_app/`.
- **Cloud Functions** for push notifications (social events and server-side reminders) and,
  eventually, writing `shared/*` and `access/*`. Until then each client rebuilds its own copies.
- Old `users/{uid}/busy/*` docs and the `users/{uid}.groupVisibility` field are no longer used and
  can be deleted.
- **Firebase Console**: enable the Apple sign-in provider, and add the production domain to
  Authentication → Authorized domains.
