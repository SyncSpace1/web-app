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
| `MCP_TOKEN_SECRET` | The MCP server (below). 32+ random characters; changing it disconnects every AI app. |
| `MCP_PUBLIC_URL` | Optional: the site's public origin (e.g. `https://syncspace.app`) if it runs behind a proxy. |

## MCP server (connect AI apps)
`https://<site>/api/mcp` is a remote [MCP](https://modelcontextprotocol.io) server, so Claude, ChatGPT,
Cursor and others can read and edit a user's calendar. The user connects by signing in to SyncSpace on
`/oauth/authorize` and clicking Allow.

- **Runs as the user.** Tokens carry the user's Firebase ID token and every read/write goes through the
  Firestore REST API with it, so `firestore.rules` apply unchanged. No service account is needed.
- **Stateless OAuth 2.1** (PKCE, dynamic client registration): codes, tokens and client ids are
  encrypted/signed JWTs (`lib/mcp/tokens.ts`); nothing is stored. Access tokens last ~1 hour, refresh
  tokens 90 days (renewed on use). Signing out of SyncSpace everywhere revokes them.
- **Same data shapes as the apps**, and writes rebuild `users/{uid}/shared/*` so friends see changes.
  Times are handled in the time zone of the browser that approved the connection.
- Tools: `get_context`, `list_events`, `search_events`, `get_event`, `create_event`, `update_event`,
  `delete_event`, `set_subtasks`, `tick_subtask`, `list_tasks`, `complete_task`, `list_habits`, `find_free_time`, `list_friends`,
  `get_friend_calendar`. Group events are read-only here; of one occurrence of a repeating event
  only the subtasks and ticks can be changed (or the whole occurrence deleted).

```
lib/mcp/            config, tokens (OAuth), firestore (REST as the user), calendar (logic), tools (MCP)
app/api/mcp/        the MCP endpoint (Streamable HTTP, stateless, JSON responses)
app/oauth/          authorize (consent page), approve, token, register
app/.well-known/    oauth-protected-resource, oauth-authorization-server
```

Try it locally: `claude mcp add --transport http syncspace http://localhost:3000/api/mcp`, then `/mcp`
in Claude Code to sign in. Or `npx @modelcontextprotocol/inspector` and connect to the same URL.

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
  typeTags.ts             "Gym 1h #Health" in the To-dos box → title, length, event type (phone: lib/calendar/type_tags.dart)
  notifications.ts        FCM token registration (users/{uid}/devices)
components/
  providers/              Theme, Auth, Toast, Dialog, Data, Calendar (UI state), Drag
  calendar/               TimeGrid (N days), MonthGrid, heatmap, item actions
  panel/                  Tasks, event editor/details, Friends, Groups, Group, Settings
  shell/                  NavRail (icons on the right), ContextPanel beside it, keyboard shortcuts, background services
```

## Data model used
The web app reads and writes the same Firestore documents as the phone app, which is the source of
truth. `lib/firestore/*` translates between those documents and the web's internal types
(`lib/types.ts`):

- `users/{uid}/events/{id}`: events and to-dos (`kind`: `event` | `task`; to-dos without a time have
  `start`/`end` null; `noCheckbox: true` on an `event` means a plain block that is never ticked). `eventType` is the type's name and `color` is copied from it. `recurrence` is
  `"RRULE:…"`, `exdates` are skipped occurrences, and `overrides` is a map of changed occurrences
  keyed by the occurrence's original start (UTC ISO string). `reminderMin` is `-1` for none.
  Shift and drag inside an event draws a subtask, or moves the one under the pointer (`useSketch` in `TimeGrid.tsx`).
  Subtasks (`lib/subtasks.ts`): `subtasks` is a list of `{id, title, startMin, endMin, note}` (the note is Markdown), with times in
  minutes after the event's start; a day with a list of its own has it in `overrides`. `subtaskTicks`
  maps a day (`once`, or the occurrence's original start) to the ids ticked on it.
- `users/{uid}/eventTypes/{name}`: the doc id is the type's name; `color`, `countsAsBusy`, `checkbox`
  (`none` | `self` | `auto`; unset follows `users/{uid}.defaultCheckbox`).
- Friends: `users/{uid}.friends[]` and `users/{uid}/friends/{friendUid}`; requests in
  `users/{uid}/friendRequests/incoming|outgoing/requests/{otherUid}`.
- `groups/{gid}`: `members`, `admins`, `createdBy`, `invitedEmails` (an invite is the person's email
  in that list), and `groups/{gid}/events`.
- Sharing (SPEC §3): `users/{uid}/groupSharing/{gid}`, `users/{uid}/access/{viewerUid}`,
  `users/{uid}/shared/{yyyy-mm}_{busy|titles|full}`. The titles and full copies carry each event's
  colour.
- Habits: `users/{uid}/habits/{id}` (`name`, `color`, `target` times a day, `order`) and one log per
  habit per year, `users/{uid}/habitLogs/{habitId}_{yyyy}` = `{habitId, year, days: {MMdd: count}}`.
- Google import: `users/{uid}/googleCalendars/{id}`; imported events use the id
  `{calendarId}_{eventId}`.

Repeats: both apps read and write the same rules (daily, weekly on chosen days, monthly on days of
the month or on the nth weekday, yearly, with an interval and an optional end date or count) and
expand them in local wall-clock time, so skipped and changed occurrences are keyed by the same
instant on each. A rule imported from another calendar that uses anything else (BYYEARDAY,
BYWEEKNO, hourly) still expands here; the phone shows only its first occurrence.

## Phones
Phone browsers don't get the web app. `app/layout.tsx` checks the user agent and shows
`components/mobile/MobileDownload.tsx`, which links to the APK on this repo's `apk` release
(`releases/latest/download/syncspace.apk`). iPhones are told to use a computer.

New phone builds are published by the `Release APK` workflow in `flutter_app`: every push to its
`main` that touches the app builds the APK and replaces the file on the release. Nothing here needs
committing or redeploying.

To do it by hand instead (the uploaded file must be named `syncspace.apk`, since that is the name
the link asks for):

```bash
cd ../flutter_app
flutter build apk --release
cp build/app/outputs/flutter-apk/app-release.apk syncspace.apk
gh release upload apk syncspace.apk --repo SyncSpace1/web-app --clobber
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
