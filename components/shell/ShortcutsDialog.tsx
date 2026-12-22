"use client";
import { useEffect } from "react";
import { useCalendar } from "@/components/providers/CalendarProvider";
import { SHORTCUTS } from "./Shortcuts";
import { IconButton } from "@/components/ui/ui";
import { Icon } from "@/components/ui/Icon";

export function ShortcutsDialog() {
  const { helpOpen, setHelpOpen } = useCalendar();
  useEffect(() => {
    if (!helpOpen) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "?") {
        e.preventDefault();
        e.stopPropagation();
        setHelpOpen(false);
      }
    };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  }, [helpOpen, setHelpOpen]);
  if (!helpOpen) return null;
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4" onMouseDown={() => setHelpOpen(false)}>
      <div role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onMouseDown={(e) => e.stopPropagation()} className="rounded-lg bg-raised shadow-pop ss-fade-in max-h-[85vh] w-full max-w-lg overflow-y-auto bg-rail p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-xl font-bold">Keyboard shortcuts</h2>
          <IconButton label="Close" onClick={() => setHelpOpen(false)}>
            <Icon name="close" size={16} />
          </IconButton>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          {SHORTCUTS.map(([k, d]) => (
            <div key={k} className="contents">
              <dt>
                <kbd className="rounded-sm border border-line bg-bg px-1.5 py-0.5 font-mono text-xs">{k}</kbd>
              </dt>
              <dd className="text-muted">{d}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
