// Quick-add text for a to-do, like "Write essay 2h #School". A tag is "#" plus the name of one of my
// event types. Names can have spaces, so tags are looked up among the types; any other "#…" is just text.
// The phone app (lib/calendar/type_tags.dart) follows the same rules.

export interface Tag {
  /** Where it is in the text, "#" included. */
  start: number;
  end: number;
  /** The type's name, as it is saved. */
  name: string;
}

const isSpace = (c: string | undefined) => c === undefined || /\s/.test(c);

/** The tags in the text. Capitals don't matter, and the longest name wins ("#Work out" over "#Work"). */
export function findTags(text: string, names: string[]): Tag[] {
  const tags: Tag[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== "#" || !isSpace(text[i - 1])) continue;
    let best: string | null = null;
    for (const name of names) {
      const typed = text.slice(i + 1, i + 1 + name.length);
      if (!name || typed.toLowerCase() !== name.toLowerCase() || !isSpace(text[i + 1 + name.length])) continue;
      if (best === null || name.length > best.length || (name.length === best.length && typed === name)) best = name;
    }
    if (best === null) continue;
    tags.push({ start: i, end: i + 1 + best.length, name: best });
    i += best.length;
  }
  return tags;
}

/** Splits the text into title, length and type. An item has one type, so the last tag counts. */
export function parseQuick(text: string, names: string[]): { title: string; durationMin?: number; type?: string } {
  const tags = findTags(text, names);
  const parts: string[] = [];
  let from = 0;
  for (const t of tags) {
    parts.push(text.slice(from, t.start).trim());
    from = t.end;
  }
  parts.push(text.slice(from).trim());
  const rest = parts.filter(Boolean).join(" ");
  const type = tags.at(-1)?.name;

  const m = rest.match(/\s+(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|m|min|mins|minutes?)$/i);
  if (!m) return { title: rest, type };
  const n = parseFloat(m[1]);
  const min = /^h/i.test(m[2]) ? Math.round(n * 60) : Math.round(n);
  return { title: rest.slice(0, m.index).trim(), durationMin: Math.max(5, Math.min(min, 24 * 60)), type };
}

/** The tag being typed at the caret, and the types it could become; null when there are none to offer. */
export function suggestTags(text: string, caret: number, names: string[]): { start: number; query: string; names: string[] } | null {
  let start = caret - 1;
  while (start >= 0 && !(text[start] === "#" && isSpace(text[start - 1]))) start--;
  if (start < 0) return null;
  const query = text.slice(start + 1, caret);
  const q = query.toLowerCase();
  if (/^\s/.test(q)) return null;
  const rank = (name: string) => (name === query ? 0 : name.toLowerCase() === q ? 1 : name.toLowerCase().startsWith(q) ? 2 : name.toLowerCase().includes(q) ? 3 : 4);
  const found = names.filter((n) => rank(n) < 4).sort((a, b) => rank(a) - rank(b));
  // Nothing left to complete.
  if (!found.length || (found.length === 1 && rank(found[0]) < 2)) return null;
  return { start, query, names: found };
}

/** Writes the picked type in place of the tag being typed, with the caret after it. */
export function insertTag(text: string, start: number, caret: number, name: string): { text: string; caret: number } {
  let end = caret;
  while (!isSpace(text[end])) end++;
  const head = `${text.slice(0, start)}#${name} `;
  return { text: head + text.slice(end).trimStart(), caret: head.length };
}
