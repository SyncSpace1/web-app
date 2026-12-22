"use client";
// Tab strip on the right edge that controls the side panel next to it. The active tab takes the
// panel's background and joins it seamlessly (with an accent bar on the shared edge), so it
// reads as "this tab is what's open". Clicking the active tab collapses the panel.
import { myPhotoURL } from "@/lib/firestore/users";
import { useCalendar, type Panel } from "@/components/providers/CalendarProvider";
import { useData } from "@/components/providers/DataProvider";
import { useBooking } from "@/components/providers/BookingProvider";
import { useMe } from "@/components/providers/AuthProvider";
import { Icon, type IconName } from "@/components/ui/Icon";
import { Avatar } from "@/components/ui/ui";

type TabMode = "tasks" | "habits" | "insights" | "friends" | "groups" | "bookings" | "settings";
const TABS: { mode: TabMode; icon: IconName; label: string; key: string }[] = [
  { mode: "tasks", icon: "tasks", label: "To-dos", key: "K" },
  { mode: "habits", icon: "heat", label: "Habits", key: "H" },
  { mode: "insights", icon: "chart", label: "Insights", key: "I" },
  { mode: "friends", icon: "friends", label: "Friends", key: "F" },
  { mode: "groups", icon: "groups", label: "Groups", key: "G" },
  { mode: "bookings", icon: "link", label: "Booking", key: "B" },
  { mode: "settings", icon: "settings", label: "Settings", key: "," },
];

/** Which tab the current panel belongs to. */
function tabFor(panel: Panel): TabMode | "event" {
  if (panel.mode === "group") return "groups";
  if (panel.mode === "new" || panel.mode === "details") return "event";
  return panel.mode as TabMode;
}

export function NavRail() {
  const cal = useCalendar();
  const { incoming, invites } = useData();
  const { pending } = useBooking();
  const { user, profile } = useMe();
  const current = cal.panelOpen ? tabFor(cal.panel) : null;
  const eventTab = cal.panel.mode === "new" || cal.panel.mode === "details";

  return (
    <nav
      aria-label="Side panel"
      className={`flex w-[76px] shrink-0 flex-col gap-1 bg-bg py-3 pr-2 ${cal.panelOpen ? "" : "border-l border-line pl-2"}`}
    >
      {eventTab && (
        <Tab
          icon={cal.panel.mode === "new" ? "plus" : "calendar"}
          label={cal.panel.mode === "new" ? "New" : "Details"}
          active={current === "event"}
          flush={cal.panelOpen}
          onClick={() => cal.setPanelOpen(!cal.panelOpen)}
          title={cal.panelOpen ? "Hide event panel" : "Show event panel"}
        />
      )}
      {TABS.map((t) => {
        // Insights is a full-screen dashboard rather than a panel, but sits in the same list.
        if (t.mode === "insights") {
          return <Tab key={t.mode} icon={t.icon} label={t.label} active={cal.analyticsOpen} flush={false} title="Open insights (I)" onClick={() => cal.setAnalyticsOpen(true)} />;
        }
        const active = current === t.mode;
        const badge = t.mode === "friends" ? incoming.length : t.mode === "groups" ? invites.length : t.mode === "bookings" ? pending : 0;
        return (
          <Tab
            key={t.mode}
            icon={t.icon}
            label={t.label}
            active={active}
            flush={cal.panelOpen}
            badge={badge}
            dropTasks={t.mode === "tasks"}
            title={active ? `Hide ${t.label.toLowerCase()} panel` : `Open ${t.label.toLowerCase()}${t.key ? ` (${t.key})` : ""}`}
            onClick={() => (active ? cal.setPanelOpen(false) : cal.setPanel({ mode: t.mode } as Panel))}
          />
        );
      })}
      <div className="mt-auto flex flex-col items-center gap-2 pl-2">
        <button onClick={() => cal.setHelpOpen(true)} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" className="flex h-9 w-9 items-center justify-center rounded-full text-muted transition hover:bg-raised hover:text-text">
          <Icon name="keyboard" size={19} />
        </button>
      </div>
      <div className="flex justify-center pl-2" title={profile.displayName}>
        <button onClick={() => cal.setPanel({ mode: "settings" })} aria-label="Profile and settings" className="flex rounded-full ring-accent transition hover:ring-2">
          <Avatar name={profile.displayName} photoURL={myPhotoURL(profile, user)} uid={user.uid} size={32} />
        </button>
      </div>
    </nav>
  );
}

function Tab({
  icon,
  label,
  active,
  flush,
  badge = 0,
  dropTasks,
  title,
  onClick,
}: {
  icon: IconName;
  label: string;
  active: boolean;
  /** Panel is open: tabs sit flush against it. */
  flush: boolean;
  badge?: number;
  dropTasks?: boolean;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      {...(dropTasks ? { "data-drop-tasks": true } : {})}
      onClick={onClick}
      title={title}
      aria-pressed={active}
      aria-label={label}
      className={`ss-fade-in group relative flex flex-col items-center gap-0.5 py-2.5 text-2xs font-semibold transition ${
        flush ? "rounded-r-sm" : "rounded-sm"
      } ${active ? "bg-rail text-text" : "text-muted hover:bg-raised/60 hover:text-text"}`}
    >
      {/* Accent bar on the edge shared with the panel. */}
      {active && <span aria-hidden className="absolute inset-y-1.5 left-0 w-[3px] rounded-r-full bg-accent" />}
      <Icon name={icon} size={20} className={active ? "text-accent" : ""} />
      {label}
      {badge > 0 && (
        <span className="absolute right-1.5 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-text px-1 text-2xs font-semibold text-bg">{badge}</span>
      )}
    </button>
  );
}
