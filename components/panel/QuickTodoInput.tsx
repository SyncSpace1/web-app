"use client";
// The quick-add box of the To-dos panel. Typing "#" offers my event types, and a tag shows in its type's colour.
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { findTags, insertTag, suggestTags } from "@/lib/typeTags";
import type { EventType } from "@/lib/types";

export function QuickTodoInput({ value, onChange, types }: { value: string; onChange: (text: string) => void; types: EventType[] }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const marks = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  /** Where the tag starts whose menu was closed with Escape. */
  const [closed, setClosed] = useState<number | null>(null);
  /** Where the caret goes once a picked tag is in the text. */
  const caretTo = useRef<number | null>(null);

  const names = useMemo(() => types.map((t) => t.name), [types]);
  const colorOf = (name: string) => types.find((t) => t.name === name)?.color;
  const tags = findTags(value, names);
  const found = focused ? suggestTags(value, Math.min(caret, value.length), names) : null;
  const menu = found && found.start !== closed ? found : null;
  const at = menu ? Math.min(active, menu.names.length - 1) : 0;

  /** A long text scrolls inside the box, and the colours behind its tags have to follow. */
  const syncScroll = () => {
    if (marks.current && input.current) marks.current.scrollLeft = input.current.scrollLeft;
  };

  useLayoutEffect(() => {
    if (caretTo.current !== null) {
      input.current?.setSelectionRange(caretTo.current, caretTo.current);
      caretTo.current = null;
    }
    syncScroll();
  }, [value]);

  useLayoutEffect(() => {
    list.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const pick = (name: string) => {
    if (!menu) return;
    const next = insertTag(value, menu.start, caret, name);
    caretTo.current = next.caret;
    setCaret(next.caret);
    setActive(0);
    onChange(next.text);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!menu || e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((at + (e.key === "ArrowDown" ? 1 : -1) + menu.names.length) % menu.names.length);
    } else if (e.key === "Enter" || e.key === "Tab") {
      if (e.shiftKey) return;
      // Already typed in full: Enter adds the to-do.
      if (e.key === "Enter" && menu.names[at].toLowerCase() === menu.query.toLowerCase()) return;
      e.preventDefault();
      pick(menu.names[at]);
    } else if (e.key === "Escape") {
      // Closes the menu, not the panel.
      e.preventDefault();
      e.stopPropagation();
      setClosed(menu.start);
    }
  };

  return (
    <div className="relative min-w-0 flex-1">
      <div className="relative isolate">
        <input
          ref={input}
          className="ss-input"
          placeholder={types.length ? "Add a to-do… (try “Gym 1h #type”)" : "Add a to-do… (try “Gym 1h”)"}
          value={value}
          onChange={(e) => {
            const text = e.target.value;
            setCaret(e.target.selectionStart ?? text.length);
            setActive(0);
            // Forget the closed menu once its "#" is gone.
            if (closed !== null && text[closed] !== "#") setClosed(null);
            onChange(text);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onScroll={syncScroll}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-label="New to-do"
          aria-autocomplete="list"
          aria-expanded={!!menu}
          aria-controls={`${id}-types`}
          aria-activedescendant={menu ? `${id}-${at}` : undefined}
          autoComplete="off"
          data-quick="task"
        />
        {/* The same text, unseen, so the colours sit exactly behind the tags. */}
        <div ref={marks} aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden whitespace-pre border border-transparent px-3 py-2 text-sm text-transparent">
          {tags.map((t, i) => (
            <span key={t.start}>
              {value.slice(i ? tags[i - 1].end : 0, t.start)}
              <mark className="rounded-tile text-transparent" style={{ background: `color-mix(in srgb, ${colorOf(t.name)} 38%, transparent)` }}>
                {value.slice(t.start, t.end)}
              </mark>
            </span>
          ))}
          {value.slice(tags.at(-1)?.end ?? 0)}
        </div>
      </div>
      {menu && (
        <div ref={list} id={`${id}-types`} role="listbox" aria-label="Event types" className="ss-fade-in absolute left-0 top-full z-50 mt-1 max-h-60 w-full overflow-y-auto rounded-md bg-raised p-1 shadow-pop">
          {menu.names.map((name, i) => (
            <div
              key={name}
              id={`${id}-${i}`}
              data-i={i}
              role="option"
              aria-selected={i === at}
              onMouseEnter={() => setActive(i)}
              // mousedown, not click: keeps the focus in the box.
              onMouseDown={(e) => {
                e.preventDefault();
                pick(name);
              }}
              className={`flex cursor-pointer items-center gap-2.5 rounded-sm px-2.5 py-1.5 text-sm ${i === at ? "bg-container" : ""}`}
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: colorOf(name) }} />
              <span className="truncate">{name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
