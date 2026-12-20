"use client";
import { CHECKBOX_HINTS, CHECKBOX_LABELS, CHECKBOXES } from "@/lib/completion";
import { Select } from "@/components/ui/Select";
import { useState } from "react";
import { useMe } from "@/components/providers/AuthProvider";
import { useData } from "@/components/providers/DataProvider";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { useDialog } from "@/components/providers/DialogProvider";
import { THEMES, THEME_SWATCHES, useTheme } from "@/components/providers/ThemeProvider";
import { errorMessage, useToast } from "@/components/providers/ToastProvider";
import { myPhotoURL, setAgentSettings, setProfilePhoto, updateProfile } from "@/lib/firestore/users";
import { fileToAvatarDataUrl } from "@/lib/photo";
import { setGroupSharing } from "@/lib/firestore/sharing";
import { createEventType, DEFAULT_TYPE_COLOR, deleteEventType, renameEventType, TYPE_PALETTE, updateEventType } from "@/lib/firestore/eventTypes";
import { ColorPicker } from "@/components/ui/ColorPicker";
import { disablePush, enablePush, permission, VAPID_KEY } from "@/lib/notifications";
import { signOut } from "@/lib/auth";
import { Avatar, Button, PanelHeader, Section, Segmented, Toggle, useUsers } from "@/components/ui/ui";
import { Icon } from "@/components/ui/Icon";
import { GoogleImportDialog } from "./GoogleImportDialog";
import { APK_URL } from "@/components/mobile/MobileDownload";
import { DayStepper } from "@/components/calendar/DayStepper";
import { SHORTCUTS } from "@/components/shell/Shortcuts";
import { VISIBILITY_LABELS, VISIBILITY_LEVELS, type NotificationPrefs, type Visibility } from "@/lib/types";

const REMINDER_DEFAULTS = [0, 5, 10, 15, 30, 60];
const NOTIF_LABELS: Record<keyof NotificationPrefs, string> = {
  reminders: "Event reminders",
  friendRequests: "Friend requests",
  groupInvites: "Group invites",
  sharedEvents: "Events friends share with you",
  groupEvents: "New or changed group events",
};

type SettingsTab = "account" | "calendar" | "sharing" | "app";
const TAB_OPTIONS: { value: SettingsTab; label: string }[] = [
  { value: "account", label: "Account" },
  { value: "calendar", label: "Calendar" },
  { value: "sharing", label: "Sharing" },
  { value: "app", label: "App" },
];

export function SettingsPanel() {
  const { user, profile } = useMe();
  const { eventTypes, groups, groupLevels, friends } = useData();
  const { setPanelOpen, preview, setPreview, dayCount, setDayCount } = useCalendar();
  const friendNames = useUsers(friends.map((f) => f.uid));
  const { theme, setTheme } = useTheme();
  const { confirm } = useDialog();
  const toast = useToast();
  const [name, setName] = useState(profile.displayName);
  const [importing, setImporting] = useState(false);
  const [tab, setTab] = useState<SettingsTab>("account");
  const [newType, setNewType] = useState("");
  const [newTypeColor, setNewTypeColor] = useState(DEFAULT_TYPE_COLOR);
  const [perm, setPerm] = useState(permission());
  const [pushBusy, setPushBusy] = useState(false);

  const photo = myPhotoURL(profile, user);
  const [photoBusy, setPhotoBusy] = useState(false);
  const pickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // so picking the same file again still fires
    if (!file) return;
    setPhotoBusy(true);
    try {
      await setProfilePhoto(user.uid, await fileToAvatarDataUrl(file));
      toast("Profile picture updated", { tone: "success" });
    } catch (err) {
      toast("Couldn't update your picture", { body: errorMessage(err), tone: "error" });
    } finally {
      setPhotoBusy(false);
    }
  };
  const removePhoto = async () => {
    setPhotoBusy(true);
    try {
      await setProfilePhoto(user.uid, null);
      toast("Profile picture removed");
    } catch (err) {
      toast("Couldn't remove your picture", { body: errorMessage(err), tone: "error" });
    } finally {
      setPhotoBusy(false);
    }
  };

  const save = (patch: Parameters<typeof updateProfile>[1]) => updateProfile(user.uid, patch).catch((e) => toast("Couldn't save", { body: errorMessage(e), tone: "error" }));

  return (
    <div className="flex h-full flex-col">
      <PanelHeader title="Settings" onClose={() => setPanelOpen(false)} />
      <div className="shrink-0 border-b border-line px-4 py-2">
        <Segmented value={tab} onChange={setTab} size="sm" options={TAB_OPTIONS} fill />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-6">
        {tab === "account" && (
        <Section title="Profile">
          <div className="flex items-center gap-3">
            <label className="group relative flex shrink-0 cursor-pointer rounded-full" title={photo ? "Change profile picture" : "Add a profile picture"}>
              <Avatar name={profile.displayName} photoURL={photo} uid={user.uid} size={56} />
              <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
                {photoBusy ? <span className="ss-spinner !h-4 !w-4" /> : <Icon name="camera" size={20} />}
              </span>
              <input type="file" accept="image/*" className="sr-only" aria-label="Choose a profile picture" onChange={pickPhoto} disabled={photoBusy} />
            </label>
            <div className="min-w-0 flex-1">
              <input
                className="ss-input !font-bold"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => name.trim() && name.trim() !== profile.displayName && save({ displayName: name.trim() }).then(() => toast("Name updated", { tone: "success" }))}
                aria-label="Display name"
                maxLength={50}
              />
              <div className="mt-1 truncate text-xs text-muted">{user.email}</div>
              <div className="mt-1.5 flex gap-3 text-xs font-bold">
                <label className="cursor-pointer text-accent hover:underline">
                  {photo ? "Change photo" : "Add photo"}
                  <input type="file" accept="image/*" className="sr-only" onChange={pickPhoto} disabled={photoBusy} />
                </label>
                {photo && (
                  <button type="button" className="text-muted hover:text-danger" onClick={removePhoto} disabled={photoBusy}>
                    Remove
                  </button>
                )}
              </div>
            </div>
          </div>
        </Section>
        )}

        {tab === "account" && (
        <Section title="Theme">
          <div className="grid grid-cols-3 gap-2">
            {THEMES.map((t) => (
              <button
                key={t}
                onClick={() => setTheme(t)}
                aria-pressed={theme === t}
                className={`rounded-[8px] border-2 p-2 text-left transition ${theme === t ? "border-accent" : "border-line hover:border-container"}`}
              >
                <div className="flex gap-1">
                  {THEME_SWATCHES[t].map((c) => (
                    <span key={c} className="h-4 w-4 rounded-full ring-1 ring-white/20" style={{ background: c }} />
                  ))}
                </div>
                <div className="mt-1.5 text-xs font-extrabold">{t}</div>
              </button>
            ))}
          </div>
        </Section>
        )}

        {tab === "sharing" && (
        <Section title="Sharing">
          <label className="flex items-center justify-between gap-3 text-sm">
            <span>
              <span className="font-bold">Default level</span>
              <span className="block text-xs text-muted">Applies to every friend and group without their own level. Set friends on the Friends page.</span>
            </span>
            <VisSelect value={profile.defaultVisibility} onChange={(v) => save({ defaultVisibility: v })} />
          </label>
          {groups.length > 0 && (
            <div className="mt-3 space-y-1.5">
              <div className="text-xs font-bold text-muted">Per group</div>
              {groups.map((g) => (
                <label key={g.id} className="flex items-center gap-2 text-sm">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: g.color }} />
                  <span className="min-w-0 flex-1 truncate">{g.name}</span>
                  <VisSelect
                    value={groupLevels[g.id] ?? null}
                    defaultLevel={profile.defaultVisibility}
                    onChange={(v) => setGroupSharing(user.uid, g.id, v).catch((e) => toast("Couldn't save", { body: errorMessage(e), tone: "error" }))}
                  />
                </label>
              ))}
              <p className="text-xs text-muted">Someone who reaches you several ways (friend and group member) gets the highest of those levels.</p>
            </div>
          )}
          {(friends.length > 0 || groups.length > 0) && (
            <label className="mt-3 flex items-center justify-between gap-3 text-sm">
              <span>
                <span className="font-bold">Preview as…</span>
                <span className="block text-xs text-muted">See your calendar exactly as they do.</span>
              </span>
              <select
                className="ss-input !w-auto max-w-[150px] !py-1 !text-xs"
                value={preview ? `${preview.kind}:${preview.id}` : ""}
                onChange={(e) => {
                  const [kind, id] = e.target.value.split(":") as ["friend" | "group", string];
                  if (!id) return setPreview(null);
                  const name = kind === "group" ? (groups.find((g) => g.id === id)?.name ?? "Group") : (friendNames[id]?.displayName ?? "Friend");
                  setPreview({ kind, id, name });
                }}
                aria-label="Preview my calendar as a friend or group"
              >
                <option value="">Nobody</option>
                {friends.length > 0 && (
                  <optgroup label="Friends">
                    {friends.map((f) => (
                      <option key={f.uid} value={`friend:${f.uid}`}>
                        {friendNames[f.uid]?.displayName ?? "…"}
                      </option>
                    ))}
                  </optgroup>
                )}
                {groups.length > 0 && (
                  <optgroup label="Groups">
                    {groups.map((g) => (
                      <option key={g.id} value={`group:${g.id}`}>
                        {g.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
          )}
        </Section>
        )}

        {tab === "calendar" && (
        <Section title="Calendar view">
          <div className="flex items-center justify-between gap-3 text-sm">
            <span>
              <span className="font-bold">Days shown</span>
              <span className="block text-xs text-muted">For the “{dayCount} days” view, which starts on today.</span>
            </span>
            <DayStepper value={dayCount} onChange={setDayCount} />
          </div>
          <div className="mt-3 flex items-center justify-between gap-3 text-sm">
            <span>
              <span className="font-bold">Time format</span>
              <span className="block text-xs text-muted">Also used on your phone.</span>
            </span>
            <Segmented
              size="sm"
              value={profile.timeFormat ?? "auto"}
              onChange={(v) => save({ timeFormat: v === "auto" ? undefined : v })}
              options={[
                { value: "auto", label: "Auto", title: "As this device shows it" },
                { value: "12", label: "12h", title: "3:00 PM" },
                { value: "24", label: "24h", title: "15:00" },
              ]}
            />
          </div>
        </Section>
        )}

        {tab === "calendar" && (
        <Section title="Checkbox">
          <div className="flex items-center justify-between gap-3 text-sm">
            <span>
              <span className="font-bold">New items with a time</span>
              <span className="block text-xs text-muted">{CHECKBOX_HINTS[profile.defaultCheckbox ?? "auto"]}</span>
            </span>
            <Select
              className="w-36 shrink-0"
              label="Checkbox for new items with a time"
              value={profile.defaultCheckbox ?? "auto"}
              onChange={(v) => save({ defaultCheckbox: v })}
              options={CHECKBOXES.map((c) => ({ value: c, label: CHECKBOX_LABELS[c] }))}
            />
          </div>
          <p className="mt-2 text-[11px] text-muted">An event type can have its own choice below, and you can change it on each item. To-dos with no time always wait for you to tick them.</p>
        </Section>
        )}

        {tab === "calendar" && (
        <Section title="Event types">
          <div className="mb-1 flex justify-end gap-2 pr-8 text-[10px] font-extrabold uppercase tracking-wider text-muted" aria-hidden>
            <span className="w-10 text-center">Busy</span>
            <span className="w-[84px] text-center">Checkbox</span>
          </div>
          <ul className="space-y-1">
            {eventTypes.map((t) => (
              <li key={t.id} className="flex items-center gap-2">
                <ColorPicker
                  value={t.color}
                  colors={TYPE_PALETTE}
                  label={`${t.name} color`}
                  onChange={(color) => updateEventType(user.uid, t.id, { color }).catch((err) => toast("Couldn't change the color", { body: errorMessage(err), tone: "error" }))}
                />
                <input
                  className="ss-input !py-1"
                  defaultValue={t.name}
                  onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== t.name && renameEventType(user.uid, t, e.target.value).catch((err) => toast("Couldn't rename", { body: errorMessage(err), tone: "error" }))}
                  aria-label="Type name"
                />
                <span className="flex w-10 shrink-0 justify-center">
                  <Toggle
                    checked={t.countsAsBusy}
                    onChange={(v) => updateEventType(user.uid, t.id, { countsAsBusy: v })}
                    label={`${t.name} counts as busy`}
                  />
                </span>
                <Select
                  className="w-[84px] shrink-0 [&>button]:!px-2 [&>button]:!py-1.5 [&>button]:!text-xs"
                  label={`Checkbox for new ${t.name} items`}
                  value={t.checkbox ?? "default"}
                  onChange={(v) => updateEventType(user.uid, t.id, { checkbox: v === "default" ? undefined : v })}
                  options={[{ value: "default" as const, label: "Default" }, { value: "none", label: "None" }, { value: "self", label: "Manual" }, { value: "auto", label: "Auto" }]}
                />
                <button
                  aria-label={`Delete ${t.name}`}
                  className="shrink-0 rounded-[6px] p-1 text-muted hover:bg-danger/20 hover:text-danger"
                  onClick={async () => {
                    if (await confirm(`Delete the “${t.name}” type?`, { body: "Your events stay and keep their color.", confirmLabel: "Delete type", danger: true }))
                      deleteEventType(user.uid, t.id).catch((e) => toast("Couldn't delete", { body: errorMessage(e), tone: "error" }));
                  }}
                >
                  <Icon name="trash" size={15} />
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-1 text-[11px] text-muted"><b>Busy</b>: when off, these events never block time in your busy view or group heatmaps. <b>Checkbox</b>: what new items of this type start with: no checkbox, one you tick (Manual), or one that ticks itself (Auto).</p>
          <form
            className="mt-2 flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newType.trim()) return;
              await createEventType(user.uid, newType, newTypeColor).catch((err) => toast("Couldn't add the type", { body: errorMessage(err), tone: "error" }));
              setNewType("");
            }}
          >
            <div className="flex items-center">
              <ColorPicker value={newTypeColor} colors={TYPE_PALETTE} label="New type color" onChange={setNewTypeColor} />
            </div>
            <input className="ss-input" placeholder="New type, e.g. Work" value={newType} onChange={(e) => setNewType(e.target.value)} aria-label="New event type" />
            <Button type="submit" size="sm" disabled={!newType.trim()}>
              Add
            </Button>
          </form>
        </Section>
        )}

        {tab === "sharing" && (
        <Section title="Notifications">
          <div className="space-y-2.5">
            {perm !== "granted" ? (
              <div className="rounded-[8px] bg-bg p-3 text-sm">
                <p className="text-muted">
                  {perm === "unsupported"
                    ? "This browser doesn't support notifications. You'll still see in-app alerts."
                    : perm === "denied"
                      ? "Notifications are blocked for this site. Allow them in your browser's site settings."
                      : "Get reminders and invites even when this tab is in the background."}
                </p>
                {perm === "default" && (
                  <Button
                    size="sm"
                    className="mt-2"
                    loading={pushBusy}
                    onClick={async () => {
                      setPushBusy(true);
                      try {
                        const r = await enablePush(user.uid);
                        setPerm(permission());
                        if (r === "no-vapid") toast("Browser notifications on", { body: "Push from the server needs a VAPID key (NEXT_PUBLIC_FIREBASE_VAPID_KEY)." });
                        else if (r === "granted") toast("Notifications on", { tone: "success" });
                      } catch (e) {
                        toast("Couldn't turn on notifications", { body: errorMessage(e), tone: "error" });
                      } finally {
                        setPushBusy(false);
                      }
                    }}
                  >
                    <Icon name="bell" size={14} /> Turn on notifications
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted">Browser notifications are on{VAPID_KEY ? "" : " (in-tab only)"}.</span>
                <button className="text-xs font-bold text-muted hover:text-text" onClick={() => disablePush(user.uid).then(() => toast("This browser won't get push notifications."))}>
                  Turn off here
                </button>
              </div>
            )}
            {(Object.keys(NOTIF_LABELS) as (keyof NotificationPrefs)[]).map((k) => (
              <div key={k} className="flex items-center justify-between text-sm">
                <span>{NOTIF_LABELS[k]}</span>
                <Toggle checked={profile.notificationPrefs[k]} onChange={(v) => save({ notificationPrefs: { ...profile.notificationPrefs, [k]: v } })} label={NOTIF_LABELS[k]} />
              </div>
            ))}
            <label className="flex items-center justify-between text-sm">
              <span>Default reminder</span>
              <select className="ss-input !w-auto !py-1" value={profile.defaultReminderMin} onChange={(e) => save({ defaultReminderMin: Number(e.target.value) })}>
                {REMINDER_DEFAULTS.map((m) => (
                  <option key={m} value={m}>
                    {m === 0 ? "At start" : m < 60 ? `${m} min before` : "1 hour before"}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </Section>
        )}

        {tab === "calendar" && (
        <Section title="Google Calendar">
          <p className="mb-2 text-sm text-muted">One-way import. Imported events are read-only in SyncSpace.</p>
          <Button variant="outline" onClick={() => setImporting(true)}>
            <Icon name="google" size={16} /> Import from Google
          </Button>
        </Section>
        )}

        {tab === "calendar" && <AgentCalendarSection />}

        {tab === "app" && (
        <Section title="Phone app">
          <p className="mb-2 text-sm text-muted">Get SyncSpace on your Android phone. This always downloads the latest version.</p>
          <a href={APK_URL} className="inline-flex items-center gap-2 rounded-[8px] border border-line px-4 py-2 text-sm font-bold transition hover:border-accent hover:text-accent">
            <Icon name="download" size={16} /> Download the Android app (APK)
          </a>
        </Section>
        )}

        {tab === "app" && (
        <Section title="Keyboard shortcuts">
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            {SHORTCUTS.map(([k, d]) => (
              <div key={k} className="contents">
                <dt>
                  <kbd className="rounded-[6px] border border-line bg-bg px-1.5 py-0.5 font-mono text-xs">{k}</kbd>
                </dt>
                <dd className="text-muted">{d}</dd>
              </div>
            ))}
          </dl>
        </Section>
        )}

        {tab === "app" && (
        <div className="px-4 pt-2">
          <Button variant="outline" className="w-full" onClick={() => signOut()}>
            <Icon name="logout" size={16} /> Sign out
          </Button>
        </div>
        )}
      </div>
      {importing && <GoogleImportDialog onClose={() => setImporting(false)} />}
    </div>
  );
}

/** With `defaultLevel`, offers "Default (…)" which maps to null (unset). */
export function VisSelect<T extends Visibility | null>({ value, onChange, defaultLevel }: { value: T; onChange: (v: T) => void; defaultLevel?: Visibility }) {
  return (
    <select className="ss-input !w-auto !py-1 !text-xs" value={value ?? ""} onChange={(e) => onChange((e.target.value || null) as T)}>
      {defaultLevel && <option value="">Default ({VISIBILITY_LABELS[defaultLevel]})</option>}
      {VISIBILITY_LEVELS.map((v) => (
        <option key={v} value={v}>
          {VISIBILITY_LABELS[v]}
        </option>
      ))}
    </select>
  );
}

/**
 * The assistant calendar: work handed to my AI agent goes on its own calendar, reached through the
 * SyncSpace MCP server. Off by default; when off, its MCP tools are hidden and its items are hidden
 * everywhere (they are kept).
 */
function AgentCalendarSection() {
  const { user, profile } = useMe();
  const { eventTypes } = useData();
  const toast = useToast();
  const settings = profile.agentCalendar ?? { enabled: false, visible: true };
  const save = (patch: Partial<typeof settings>) =>
    setAgentSettings(user.uid, { ...settings, ...patch }).catch((e) => toast("Couldn't save", { body: errorMessage(e), tone: "error" }));
  const url = typeof window === "undefined" ? "/api/mcp" : `${window.location.origin}/api/mcp`;
  return (
    <Section title="Assistant calendar">
      <p className="mb-3 text-sm text-muted">
        Work you hand to your AI assistant goes on its own calendar instead of yours. The assistant keeps each item as a note to itself, and ends it with a summary of what it did. When it finishes one, it joins your completed to-dos.
      </p>
      <div className="space-y-3 text-sm">
        <label className="flex items-center justify-between gap-3">
          <span className="font-bold">Turn on the assistant calendar</span>
          <Toggle checked={settings.enabled} onChange={(v) => save({ enabled: v })} label="Turn on the assistant calendar" />
        </label>
        <label className={`flex items-center justify-between gap-3 ${settings.enabled ? "" : "opacity-50"}`}>
          <span>
            <span className="font-bold">Show it on my calendar</span>
            <span className="block text-xs text-muted">Also from the Assistant button above the calendar.</span>
          </span>
          <Toggle checked={settings.visible} disabled={!settings.enabled} onChange={(v) => save({ visible: v })} label="Show the assistant calendar" />
        </label>
        <div className={`flex items-center justify-between gap-3 ${settings.enabled ? "" : "opacity-50"}`}>
          <span>
            <span className="font-bold">Default event type</span>
            <span className="block text-xs text-muted">For items the assistant doesn&apos;t give a type.</span>
          </span>
          <select
            className="ss-input w-40 shrink-0"
            aria-label="Default event type for assistant items"
            disabled={!settings.enabled}
            value={settings.defaultType ?? ""}
            onChange={(e) => save({ defaultType: e.target.value || undefined })}
          >
            <option value="">No type</option>
            {eventTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      {settings.enabled && (
        <div className="mt-3 rounded-[8px] bg-bg p-3 text-xs">
          <p className="mb-1 font-bold">Connect your assistant</p>
          <p className="text-muted">Add SyncSpace as an MCP server in your AI app with this address. Its assistant calendar tools all start with <code>agent_</code>.</p>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-[6px] border border-line px-2 py-1">{url}</code>
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigator.clipboard.writeText(url).then(() => toast("Copied"), () => toast("Couldn't copy"))}
            >
              <Icon name="copy" size={13} /> Copy
            </Button>
          </div>
        </div>
      )}
    </Section>
  );
}
