// The web app's in-memory model. Stored document shapes are the ones the phone
// app reads and writes (see lib/firestore/*, which translate both ways):
//   users/{uid}/events/{id}         eventType (= type name), color, recurrence, overrides, reminderMin
//   users/{uid}/eventTypes/{name}   doc id = name
//   users/{uid}/agentEvents/{id}    the assistant calendar: an event doc + status, brief, notes, summary
//   groups/{gid}                    members, admins, createdBy, invitedEmails
//   users/{uid}/friendRequests/{incoming|outgoing}/requests/{otherUid}
// Any change here must also be made in the Dart code in flutter_app/.

export type Visibility = "none" | "busy" | "titles" | "full";
/** Levels that have a pre-built shared copy (SPEC §3.3). */
export type SharedLevel = Exclude<Visibility, "none">;
export const VISIBILITY_LEVELS: Visibility[] = ["none", "busy", "titles", "full"];
export const LEVEL_RANK: Record<Visibility, number> = { none: 0, busy: 1, titles: 2, full: 3 };
export type ShowAs = "busy" | "free";
export const VISIBILITY_LABELS: Record<Visibility, string> = {
  none: "Nothing",
  busy: "Free / busy",
  titles: "Titles",
  full: "Full details",
};

export interface NotificationPrefs {
  reminders: boolean;
  friendRequests: boolean;
  groupInvites: boolean;
  sharedEvents: boolean;
  groupEvents: boolean;
  /** When a subtask with a time starts. */
  subtasks: boolean;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  reminders: true,
  friendRequests: true,
  groupInvites: true,
  sharedEvents: true,
  groupEvents: true,
  subtasks: false,
};

/** users/{uid} */
export interface UserProfile {
  uid: string;
  displayName: string;
  displayNameLower: string;
  email: string;
  photoURL?: string;
  /** The user picked (or removed) their own picture: don't copy the sign-in provider's photo back in. */
  customPhoto?: boolean;
  createdAt?: Date;
  defaultVisibility: Visibility;
  defaultReminderMin: number;
  notificationPrefs: NotificationPrefs;
  /** Colour for events shared with each friend, by friend uid. */
  friendColors?: Record<string, string>;
  /** How many days the "N days" view shows. Unset = 7. */
  calendarDays?: number;
  /** How times are shown. Unset = as the device does. */
  timeFormat?: TimeFormat;
  /** The checkbox new items with a time start with, unless their type says otherwise. Unset = "auto". */
  defaultCheckbox?: Checkbox;
  /** The assistant (AI agent) calendar. Unset = off. */
  agentCalendar?: AgentCalendarSettings;
}

/** users/{uid}.agentCalendar */
export interface AgentCalendarSettings {
  /** The whole feature, MCP tools included. */
  enabled: boolean;
  /** Event type used when the assistant doesn't pick one. */
  defaultType?: string;
}

/** Who ticked an item: through the MCP server ("assistant") or in an app ("me", also when unset). */
export type CompletedBy = "me" | "assistant";

export type AgentStatus = "planned" | "in_progress" | "done" | "blocked" | "cancelled";
export const AGENT_STATUSES: AgentStatus[] = ["planned", "in_progress", "done", "blocked", "cancelled"];
export const AGENT_STATUS_LABELS: Record<AgentStatus, string> = {
  planned: "Planned",
  in_progress: "In progress",
  done: "Done",
  blocked: "Blocked",
  cancelled: "Cancelled",
};

export interface AgentNote {
  at: Date;
  text: string;
}

/**
 * The assistant's own part of an item in users/{uid}/agentEvents/{id}: a note it leaves for its
 * future self. Stored as top-level fields `status`, `brief`, `notes` and `summary`.
 */
export interface AgentInfo {
  status: AgentStatus;
  brief: string;
  notes: AgentNote[];
  summary?: string;
}

/** users/{uid}/eventTypes/{name}: the doc id is the type's name. */
export interface EventType {
  /** Same as `name` (the doc id); events reference it in `eventType`. */
  id: string;
  name: string;
  color: string; // "#RRGGBB"
  order: number;
  /** Whether events of this type block time (busy view, heatmap). Default true. */
  countsAsBusy: boolean;
  /** The checkbox new items of this type start with. Unset = the user's default. */
  checkbox?: Checkbox;
}

export type TimeFormat = "12" | "24";

/**
 * An item's checkbox: "none" (a plain block, such as a meeting), "self" (open until I tick it) or
 * "auto" (ticks itself off when it ends). Stored as `kind` and `noCheckbox` (see lib/completion.ts).
 */
export type Checkbox = "none" | "self" | "auto";

/** "task" waits for a tick, "event" doesn't. */
export type ItemKind = "event" | "task";

/** One line of the checklist inside an event (see lib/subtasks.ts). */
export interface Subtask {
  id: string;
  title: string;
  /** Minutes after the event's start. Both or neither. */
  startMin?: number;
  endMin?: number;
  note?: string;
}

/** users/{uid}/events/{id} and groups/{gid}/events/{id} */
export interface Item {
  id: string;
  kind: ItemKind;
  title: string;
  description?: string;
  location?: string;
  start: Date | null;
  end: Date | null;
  allDay: boolean;
  timeZone: string;
  durationMin?: number;
  dueDate?: Date | null;
  priority?: number; // 0 none, 1 low, 2 medium, 3 high
  completed: boolean;
  completedAt?: Date | null;
  /** Who ticked it. Unset = me. */
  completedBy?: CompletedBy;
  /** Set on items of the assistant calendar (users/{uid}/agentEvents). */
  agent?: AgentInfo;
  /** No checkbox on it. Only means something for kind "event". */
  noCheckbox?: boolean;
  /** One day of a repeating item, unticked by hand: it stays open although its end has passed. Not stored. */
  keptOpen?: boolean;
  /** Stored as `eventType`: the event type's name. */
  typeId?: string | null;
  /** Colour copied onto the doc when it was saved; used if the type is gone. */
  color?: string;
  /** Stored as `recurrence` ("RRULE:FREQ=…"). */
  rrule?: string | null;
  exdates: Date[];
  recurrenceEnd?: Date | null;
  /** Stored as `reminderMin` (one number; -1 = none). [] = none, unset = default. */
  reminders?: number[];
  /** Unset = follow the event type's countsAsBusy. */
  showAs?: ShowAs;
  groupId?: string | null;
  createdBy?: string;
  subtasks?: Subtask[];
  /** Ticked subtask ids by day (see tickKey in lib/subtasks.ts). */
  subtaskTicks?: Record<string, string[]>;
  /** One day of a repeating item with a list of its own. Not stored. */
  ownSubtasks?: boolean;
  /** Friends (uids) this event is shared with. Stored as `sharedWith` on the owner's event. */
  sharedWith?: string[];
  /** Shared events (sharedEvents/{id}): everyone who can see and edit it, owner first. */
  participants?: string[];
  /** Shared events: who created it and what they're called. */
  sharedOwner?: string;
  sharedOwnerName?: string;
  source?: { provider: "google"; externalId: string; calendarId?: string };
  createdAt?: Date;
  updatedAt?: Date;
}

/** One entry of the series doc's `overrides` map (keyed by the occurrence's UTC ISO start). */
export interface ItemException {
  key: string;
  start?: Date;
  end?: Date;
  title?: string;
  description?: string;
  location?: string;
  completed?: boolean;
  completedBy?: CompletedBy;
  priority?: number;
  /** This day's own list; [] = none on this day. */
  subtasks?: Subtask[];
}

/** users/{uid}/friends/{friendUid} */
export interface Friend {
  uid: string;
  since?: Date;
  /** How much of MY calendar this friend can see. Unset = my default level. */
  visibility?: Visibility;
}

/** users/{to}/friendRequests/incoming/requests/{from} + users/{from}/friendRequests/outgoing/requests/{to} */
export interface FriendRequest {
  /** The other person's uid (the doc id). */
  id: string;
  from: string;
  to: string;
  createdAt?: Date;
  fromName?: string;
  fromEmail?: string;
  toName?: string;
  toEmail?: string;
}

/** groups/{gid} */
export interface Group {
  id: string;
  name: string;
  color: string;
  /** Stored as `createdBy`. */
  ownerId: string;
  /** Stored as `admins`. */
  adminIds: string[];
  /** Stored as `members`. */
  memberIds: string[];
  /** Emails invited but not joined yet. */
  invitedEmails: string[];
  createdAt?: Date;
}

/** An email in a group's `invitedEmails` (there is no separate invite doc). */
export interface GroupInvite {
  /** `${groupId}:${invitedEmail}` */
  id: string;
  groupId: string;
  groupName?: string;
  groupColor?: string;
  memberCount?: number;
  invitedEmail: string;
  /** The group's creator. */
  invitedBy: string;
}

/** users/{uid}/shared/{yyyy-mm}_busy → { blocks } */
export interface BusyBlock {
  s: Date;
  e: Date;
}

/** users/{uid}/shared/{yyyy-mm}_titles|_full → { events } */
export interface SharedEvent {
  s: Date;
  e: Date;
  title: string;
  allDay: boolean;
  /** Doesn't count as busy: drawn as a "free" (outlined) tile. */
  free: boolean;
  /** "#RRGGBB"; missing in copies made by older versions of the apps. */
  color?: string;
  description?: string;
  location?: string;
  /** Events shared between friends: the sharedEvents doc it came from. */
  sharedId?: string;
  /** Events shared between friends: sharedMark(sharedId, uid) for each person in it. */
  with?: string[];
}

/** One rendered instance of an item on the calendar. */
export interface Occurrence {
  key: string; // unique render key
  item: Item;
  start: Date;
  end: Date;
  /** Present for occurrences of recurring items. */
  occurrenceKey?: string;
  /** The stored series item (without per-occurrence overrides applied). */
  series: Item;
  /** Start of this occurrence before any per-occurrence move. */
  originalStart?: Date;
  /** "shared" = an event shared between friends; everyone in it can edit. */
  /** "agent" = the assistant calendar (users/{uid}/agentEvents). */
  owner: "me" | "group" | "friend" | "shared" | "agent";
  ownerId: string; // uid or gid
  color: string;
  readOnly: boolean;
  /** Doesn't count as busy: drawn outlined/faded. */
  free: boolean;
  /** Shared with me by a friend: set to that friend's name. */
  sharedBy?: string;
  /** A shared event: everyone in it, owner first. */
  participants?: string[];
  /** For other people's calendars below "full". */
  redacted?: "busy" | "titles";
  /** Their calendar is shown by itself, so its tiles are filled like mine instead of outlined. */
  alone?: boolean;
}
