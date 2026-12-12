"use client";
// Rich text for notes/descriptions. Stored as plain text in a small markdown subset
// (the phone app renders the same subset), so older events and Google imports still read fine:
//   **bold**  *italic*  [label](https://link)  "- " bullets  "1. " numbered lines
import { Fragment, useRef } from "react";

const INLINE = /(\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]\n]+\]\((?:https?:\/\/|mailto:)[^)\s]+\)|https?:\/\/[^\s<]+)/g;

function inline(text: string, keyBase: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(INLINE)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push(text.slice(last, idx));
    const tok = m[0];
    const key = `${keyBase}-${i++}`;
    if (tok.startsWith("**")) out.push(<strong key={key}>{inline(tok.slice(2, -2), key)}</strong>);
    else if (tok.startsWith("*")) out.push(<em key={key}>{inline(tok.slice(1, -1), key)}</em>);
    else if (tok.startsWith("[")) {
      const lm = tok.match(/^\[([^\]]+)\]\(([^)]+)\)$/)!;
      out.push(
        <a key={key} href={lm[2]} target="_blank" rel="noopener noreferrer" className="text-accent underline">
          {lm[1]}
        </a>,
      );
    } else {
      const url = tok.replace(/[.,;:!?)]+$/, "");
      out.push(
        <a key={key} href={url} target="_blank" rel="noopener noreferrer" className="text-accent underline">
          {url}
        </a>,
      );
      if (url.length < tok.length) out.push(tok.slice(url.length));
    }
    last = idx + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function RichText({ text, className = "" }: { text: string; className?: string }) {
  const lines = text.split("\n");
  const blocks: React.ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const Tag = list.ordered ? "ol" : "ul";
    const k = `l${blocks.length}`;
    blocks.push(
      <Tag key={k} className={`my-1 ml-5 ${list.ordered ? "list-decimal" : "list-disc"}`}>
        {list.items.map((it, i) => (
          <li key={i}>{inline(it, `${k}-${i}`)}</li>
        ))}
      </Tag>,
    );
    list = null;
  };
  lines.forEach((line, i) => {
    const b = line.match(/^\s*[-•]\s+(.*)$/);
    const n = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (b || n) {
      const ordered = !!n;
      if (list && list.ordered !== ordered) flush();
      list ??= { ordered, items: [] };
      list.items.push((b ?? n)![1]);
      return;
    }
    flush();
    blocks.push(
      <Fragment key={`p${i}`}>
        {line.trim() ? <p>{inline(line, `p${i}`)}</p> : <div className="h-2" />}
      </Fragment>,
    );
  });
  flush();
  return <div className={`break-words ${className}`}>{blocks}</div>;
}

/** A textarea with a small formatting toolbar. Edits the markdown text directly. */
export function RichTextEditor({ value, onChange, placeholder, label = "Notes" }: { value: string; onChange: (v: string) => void; placeholder?: string; label?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);

  const apply = (fn: (sel: string, before: string, after: string) => { text: string; selStart: number; selEnd: number }) => {
    const el = ref.current;
    if (!el) return;
    const { selectionStart: s, selectionEnd: e } = el;
    const r = fn(value.slice(s, e), value.slice(0, s), value.slice(e));
    onChange(r.text);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(r.selStart, r.selEnd);
    });
  };

  const wrap = (mark: string) =>
    apply((sel, before, after) => {
      const inner = sel || "text";
      return { text: `${before}${mark}${inner}${mark}${after}`, selStart: before.length + mark.length, selEnd: before.length + mark.length + inner.length };
    });

  const prefixLines = (make: (i: number) => string) =>
    apply((sel, before, after) => {
      const lineStart = before.lastIndexOf("\n") + 1;
      const head = before.slice(0, lineStart);
      const block = before.slice(lineStart) + sel;
      const lines = (block || "").split("\n").map((l, i) => make(i) + l.replace(/^\s*(?:[-•]|\d+[.)])\s+/, ""));
      const text = lines.join("\n");
      return { text: `${head}${text}${after}`, selStart: head.length, selEnd: head.length + text.length };
    });

  const link = () =>
    apply((sel, before, after) => {
      const label = sel || "link text";
      const url = "https://";
      const md = `[${label}](${url})`;
      const start = before.length + label.length + 3;
      return { text: `${before}${md}${after}`, selStart: start, selEnd: start + url.length };
    });

  const btn = "flex h-7 min-w-7 items-center justify-center rounded-[6px] px-1.5 text-xs text-muted transition hover:bg-container hover:text-text";
  return (
    <div className="rounded-[8px] ring-1 ring-line focus-within:ring-accent">
      <div className="flex items-center gap-0.5 border-b border-line px-1.5 py-1" role="toolbar" aria-label="Formatting">
        <button type="button" className={`${btn} font-black`} title="Bold (Ctrl+B)" aria-label="Bold" onClick={() => wrap("**")}>
          B
        </button>
        <button type="button" className={`${btn} italic`} title="Italic (Ctrl+I)" aria-label="Italic" onClick={() => wrap("*")}>
          I
        </button>
        <button type="button" className={btn} title="Bulleted list" aria-label="Bulleted list" onClick={() => prefixLines(() => "- ")}>
          • List
        </button>
        <button type="button" className={btn} title="Numbered list" aria-label="Numbered list" onClick={() => prefixLines((i) => `${i + 1}. `)}>
          1. List
        </button>
        <button type="button" className={btn} title="Link" aria-label="Link" onClick={link}>
          Link
        </button>
      </div>
      <textarea
        ref={ref}
        aria-label={label}
        className="block min-h-[96px] w-full resize-y rounded-b-[8px] bg-transparent px-3 py-2 text-sm outline-none"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
            e.preventDefault();
            wrap("**");
          } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "i") {
            e.preventDefault();
            wrap("*");
          }
        }}
      />
    </div>
  );
}
