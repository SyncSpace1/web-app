"use client";
// Notes and descriptions: stored as Markdown (GitHub flavour). Headings, bold, italic,
// strikethrough, inline code, code blocks, quotes, bullet / numbered / task lists, links,
// tables and dividers. A single line break is kept as a line break (notes written before
// full Markdown, Google imports and the phone all rely on that).
import { useEffect, useRef, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";

// Shared look for the reader and the editor (Tailwind's reset strips list markers, heading
// sizes and so on). Applied to the container, styling the elements inside it.
const PROSE = [
  "break-words [&>*:first-child]:mt-0 [&>*:last-child]:mb-0",
  "[&_p]:my-1 [&_p]:min-h-[1.25em]",
  "[&_h1]:mb-1 [&_h1]:mt-3 [&_h1]:text-xl [&_h1]:font-bold [&_h2]:mb-1 [&_h2]:mt-3 [&_h2]:text-base [&_h2]:font-bold [&_h3]:mb-1 [&_h3]:mt-2 [&_h3]:font-bold",
  "[&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_li>p]:my-0",
  "[&_ul[data-type=taskList]]:list-none [&_ul[data-type=taskList]]:pl-0 [&_li[data-checked]]:flex [&_li[data-checked]]:items-start [&_li[data-checked]]:gap-2 [&_li[data-checked]>label]:mt-[3px] [&_li[data-checked]>div]:flex-1 [&_li[data-checked=true]>div]:text-muted [&_li[data-checked=true]>div]:line-through",
  "[&_.contains-task-list]:list-none [&_.contains-task-list]:pl-1 [&_.task-list-item_input]:mr-2 [&_input[type=checkbox]]:accent-[var(--accent)]",
  "[&_a]:underline [&_a]:underline-offset-2",
  "[&_blockquote]:my-1 [&_blockquote]:border-l-[3px] [&_blockquote]:border-line [&_blockquote]:pl-3 [&_blockquote]:text-muted",
  "[&_code]:rounded-tick [&_code]:bg-container [&_code]:px-1 [&_code]:py-px [&_code]:font-mono [&_code]:text-[0.9em]",
  "[&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-sm [&_pre]:bg-container [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0",
  "[&_hr]:my-3 [&_hr]:border-line",
  "[&_table]:my-2 [&_table]:w-full [&_table]:border-collapse [&_table]:text-left [&_td]:border [&_td]:border-line [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-line [&_th]:bg-container [&_th]:px-2 [&_th]:py-1 [&_th]:font-semibold [&_td>p]:my-0 [&_th>p]:my-0",
  "[&_img]:my-1 [&_img]:max-w-full [&_img]:rounded-sm",
].join(" ");

const linkOut: Components = {
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
};

/** Renders Markdown notes. Raw HTML in the text is shown as text, never run. */
export function RichText({ text, className = "" }: { text: string; className?: string }) {
  return (
    <div className={`${PROSE} ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks]} components={linkOut}>
        {text}
      </ReactMarkdown>
    </div>
  );
}

// ── Editor ────────────────────────────────────────────────────────────────────────────────────
// What you see is what you get: Markdown typed into it converts on the spot ("# " heading,
// **bold**, *italic*, ~~strike~~, `code`, "- " / "1. " / "[ ] " lists, "> " quote, ``` code
// block, --- divider) and the toolbar formats directly. Saved as Markdown.

const EDITOR_CLASS = [
  PROSE,
  "px-3 py-2 text-sm outline-none [&_a]:cursor-text",
  "[&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:float-left [&_p.is-editor-empty:first-child]:before:h-0",
  "[&_p.is-editor-empty:first-child]:before:text-muted [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]",
  "[&_.selectedCell]:bg-accent/15",
].join(" ");

type Tool = { key: string; label: React.ReactNode; title: string; active: (e: Editor) => boolean; run: (e: Editor) => void; className?: string };

const TOOLS: (Tool | "|")[] = [
  { key: "h", label: "H", title: "Heading (cycles H1, H2, H3, text)", className: "font-semibold", active: (e) => e.isActive("heading"), run: (e) => {
      const level = ([1, 2, 3] as const).find((l) => e.isActive("heading", { level: l }));
      if (level === 3) e.chain().focus().setParagraph().run();
      else e.chain().focus().setHeading({ level: level ? ((level + 1) as 2 | 3) : 1 }).run();
    } },
  { key: "b", label: "B", title: "Bold (Ctrl+B)", className: "font-semibold", active: (e) => e.isActive("bold"), run: (e) => e.chain().focus().toggleBold().run() },
  { key: "i", label: "I", title: "Italic (Ctrl+I)", className: "italic", active: (e) => e.isActive("italic"), run: (e) => e.chain().focus().toggleItalic().run() },
  { key: "s", label: "S", title: "Strikethrough (Ctrl+Shift+S)", className: "line-through", active: (e) => e.isActive("strike"), run: (e) => e.chain().focus().toggleStrike().run() },
  { key: "code", label: "</>", title: "Inline code (Ctrl+E)", className: "font-mono", active: (e) => e.isActive("code"), run: (e) => e.chain().focus().toggleCode().run() },
  "|",
  { key: "ul", label: "•", title: "Bulleted list", active: (e) => e.isActive("bulletList"), run: (e) => e.chain().focus().toggleBulletList().run() },
  { key: "ol", label: "1.", title: "Numbered list", active: (e) => e.isActive("orderedList"), run: (e) => e.chain().focus().toggleOrderedList().run() },
  { key: "task", label: "☑", title: "Checklist", active: (e) => e.isActive("taskList"), run: (e) => e.chain().focus().toggleTaskList().run() },
  "|",
  { key: "quote", label: "❝", title: "Quote", active: (e) => e.isActive("blockquote"), run: (e) => e.chain().focus().toggleBlockquote().run() },
  { key: "pre", label: "{ }", title: "Code block", className: "font-mono", active: (e) => e.isActive("codeBlock"), run: (e) => e.chain().focus().toggleCodeBlock().run() },
  { key: "hr", label: "―", title: "Divider", active: () => false, run: (e) => e.chain().focus().setHorizontalRule().run() },
  { key: "table", label: "▦", title: "Table", active: (e) => e.isActive("table"), run: (e) => {
      if (e.isActive("table")) e.chain().focus().addRowAfter().run();
      else e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
    } },
];

/**
 * Notes editor with a formatting toolbar. Reads and writes Markdown. `compact` starts one line high and
 * shows the toolbar only while it is being edited.
 */
export function RichTextEditor({ value, onChange, placeholder, label = "Notes", compact = false, autoFocus = false }: { value: string; onChange: (v: string) => void; placeholder?: string; label?: string; compact?: boolean; autoFocus?: boolean }) {
  const emitted = useRef(value);
  const [linkOpen, setLinkOpen] = useState(false);
  const [href, setHref] = useState("https://");
  const editor = useEditor({
    immediatelyRender: false,
    autofocus: autoFocus ? "end" : false,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false, autolink: true, defaultProtocol: "https" },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit.configure({ table: { resizable: false } }),
      // breaks: one line break stays one line (as notes have always been written).
      Markdown.configure({ markedOptions: { gfm: true, breaks: true } }),
      Placeholder.configure({ placeholder: placeholder ?? "Add notes" }),
    ],
    content: value,
    contentType: "markdown",
    editorProps: { attributes: { class: `${compact ? "" : "min-h-[160px]"} ${EDITOR_CLASS}`, "aria-label": label } },
    onUpdate: ({ editor }) => {
      const md = editor.isEmpty ? "" : editor.getMarkdown().trimEnd();
      emitted.current = md;
      onChange(md);
    },
  });

  // Text replaced from outside (another event opened, Duplicate, reset): load it.
  useEffect(() => {
    if (editor && value !== emitted.current) {
      emitted.current = value;
      editor.commands.setContent(value, { emitUpdate: false, contentType: "markdown" });
    }
  }, [editor, value]);

  const btn = (on: boolean) =>
    `flex h-7 min-w-7 items-center justify-center rounded-sm px-1.5 text-xs transition ${on ? "bg-accent/25 text-text" : "text-muted hover:bg-container hover:text-text"}`;
  const linkOn = !!editor?.isActive("link");
  const openLink = () => {
    setHref((editor?.getAttributes("link").href as string | undefined) ?? "https://");
    setLinkOpen((o) => !o);
  };
  const realUrl = href.trim() && href.trim() !== "https://";
  const applyLink = () => {
    if (!editor) return;
    const url = href.trim();
    const chain = editor.chain().focus().extendMarkRange("link");
    if (!realUrl) chain.unsetLink().run();
    else if (editor.state.selection.empty && !linkOn) chain.insertContent({ type: "text", text: url, marks: [{ type: "link", attrs: { href: url } }] }).run();
    else chain.setLink({ href: url }).run();
    setLinkOpen(false);
  };

  return (
    <div className="ss-card group/editor focus-within:shadow-[0_0_0_2px_var(--accent)]">
      <div
        className={`flex-wrap items-center gap-0.5 border-b border-[var(--rule)] px-1.5 py-1 ${compact ? "hidden group-focus-within/editor:flex" : "flex"}`}
        role="toolbar"
        aria-label="Formatting"
        onMouseDown={(e) => compact && e.preventDefault()} // the text keeps the focus, and so the toolbar stays
      >
        {TOOLS.map((t, i) =>
          t === "|" ? (
            <span key={`sep${i}`} aria-hidden className="mx-0.5 h-4 w-px bg-line" />
          ) : (
            <button
              key={t.key}
              type="button"
              className={`${btn(!!editor && t.active(editor))} ${t.className ?? ""}`}
              title={t.title}
              aria-label={t.title}
              aria-pressed={!!editor && t.active(editor)}
              onClick={() => editor && t.run(editor)}
            >
              {t.label}
            </button>
          ),
        )}
        <span aria-hidden className="mx-0.5 h-4 w-px bg-line" />
        <button type="button" className={btn(linkOn || linkOpen)} title="Link" aria-label="Link" aria-pressed={linkOn} onClick={openLink}>
          Link
        </button>
      </div>
      {linkOpen && (
        <div className="flex items-center gap-1.5 border-b border-[var(--rule)] px-2 py-1.5">
          <input
            autoFocus
            className="ss-input h-8 flex-1 py-1 text-xs"
            value={href}
            aria-label="Link address"
            onChange={(e) => setHref(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyLink();
              } else if (e.key === "Escape") setLinkOpen(false);
            }}
          />
          <button type="button" className="rounded-sm bg-accent px-2.5 py-1 text-xs font-semibold text-on-accent" onClick={applyLink}>
            {!realUrl ? "Remove" : linkOn ? "Update" : "Add"}
          </button>
        </div>
      )}
      {/* Grows with the text up to a point, then scrolls; drag the corner for more room. */}
      <div className="max-h-[420px] resize-y overflow-y-auto">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
