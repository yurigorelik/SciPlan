// Turning the AI's drafted answers into values the wizard's questions can hold.
// Shared by "Draft with AI" and by the import of a paper.

import type { FieldDef, FieldValue } from "./steps";

export function textOf(content: { type: string; text?: string }[]): string {
  return content
    .map((b) => (b.type === "text" ? (b.text ?? "") : ""))
    .join("")
    .trim();
}

export interface DescribeOptions {
  /** The key the answer is given under; the field's own by default. */
  key?: string;
  /** Replaces the standard description of a free-text answer. */
  freeText?: string;
  /** What the question means or how to answer it, where the label alone is not enough. */
  note?: string;
  /** What some of the options mean, by option. */
  glossary?: Record<string, string>;
  /** An example of a free-text answer: the field's placeholder by default, null for none. */
  example?: string | null;
}

/** Describe one question for the model, including its allowed options. */
export function describeField(f: FieldDef, opts: DescribeOptions = {}): string {
  const lines = [`key: ${opts.key ?? f.key}`, `question: ${f.label}`];
  if (opts.note) lines.push(`note: ${opts.note}`);
  if (f.type === "select") {
    lines.push("answer with exactly one of these options, copied verbatim:");
    for (const o of f.options ?? []) lines.push(`  - ${o}`);
  } else if (f.type === "multiselect") {
    lines.push(
      'answer with one or more of these options, copied verbatim and separated by " | ":',
    );
    for (const o of f.options ?? []) lines.push(`  - ${o}`);
  } else {
    lines.push(
      opts.freeText ??
        (f.type === "textarea"
          ? "answer in free text (at most three sentences)"
          : "answer in free text (one short phrase or sentence)"),
    );
    const example = opts.example === undefined ? f.placeholder : opts.example;
    if (example) lines.push(`example of the shape wanted: ${example}`);
  }
  const explained = (f.options ?? []).filter((o) => opts.glossary?.[o]);
  if (explained.length) {
    lines.push("what the options mean (the explanation is not part of the option):");
    for (const o of explained) lines.push(`  - ${o}: ${opts.glossary![o]}`);
  }
  return lines.join("\n");
}

/** Pull `<answer key="…">…</answer>` blocks out of a section draft. */
export function parseAnswers(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /<answer\s+key="([^"]+)"[^>]*>([\s\S]*?)<\/answer>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) out[m[1]] = m[2].trim();
  return out;
}

export interface AnswerBlock {
  key: string;
  /** Every attribute of the opening tag, `key` included, by lower-case name. */
  attrs: Record<string, string>;
  text: string;
}

/** The longest opening tag read, and the most of a block's text kept, in characters. */
const MAX_TAG_CHARS = 2000;
const MAX_BLOCK_CHARS = 20_000;

/** Where the opening tag that starts before `from` ends: its first ">" outside quotation marks, or -1. */
function endOfTag(text: string, from: number): number {
  const limit = Math.min(text.length, from + MAX_TAG_CHARS);
  let quote = "";
  for (let i = from; i < limit; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === ">") {
      return i;
    }
  }
  return -1;
}

const isNameChar = (c: string) => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_" || c === "-";
const isSpace = (c: string) => c === " " || c === "\n" || c === "\t" || c === "\r" || c === "\f" || c === "\v";

/** The `name="value"` pairs of an opening tag, by lower-case name. */
function readAttrs(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const n = tag.length;
  let i = 0;
  while (i < n) {
    if (!isNameChar(tag[i])) {
      i++;
      continue;
    }
    const start = i;
    while (i < n && isNameChar(tag[i])) i++;
    const name = tag.slice(start, i);
    let j = i;
    while (j < n && isSpace(tag[j])) j++;
    if (tag[j] !== "=") continue;
    j++;
    while (j < n && isSpace(tag[j])) j++;
    const quote = tag[j];
    if (quote !== '"' && quote !== "'") continue;
    const close = tag.indexOf(quote, j + 1);
    if (close < 0) break;
    attrs[name.toLowerCase()] = unescapeXml(tag.slice(j + 1, close).trim());
    i = close + 1;
  }
  return attrs;
}

/**
 * Pull `<answer key="…" other="…">…</answer>` blocks out of a reply, with
 * their attributes. A quoted attribute may contain a ">". A block that was
 * never closed ends where the next one begins, so that it cannot swallow its
 * neighbours; one cut off at the end of the reply is left out.
 *
 * The reply is read in a single pass, by hand. It can run to hundreds of
 * thousands of characters and is not always well formed, and a pattern that
 * has to back out of a long run of spaces or quotation marks would hold the
 * server up for everyone while it did.
 */
export function parseAnswerBlocks(text: string): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const opening = /<answer\s/g;
  const CLOSE = "</answer>";
  // The next closing tag at or after the place last looked from; -1 once there are none left.
  let close = -2;
  let at = 0;
  for (;;) {
    opening.lastIndex = at;
    const start = opening.exec(text)?.index ?? -1;
    if (start < 0) break;
    const tagEnd = endOfTag(text, start + 7);
    if (tagEnd < 0) {
      at = start + 7;
      continue;
    }
    opening.lastIndex = tagEnd + 1;
    const next = opening.exec(text)?.index ?? -1;
    if (close !== -1 && close <= tagEnd) close = text.indexOf(CLOSE, tagEnd + 1);
    const closed = close !== -1 && (next < 0 || close < next);
    // Cut off at the end of the reply: nothing after it says where it would have ended.
    if (!closed && next < 0) break;
    const end = closed ? close : next;
    const attrs = readAttrs(text.slice(start + 7, tagEnd));
    if (attrs.key) {
      const body = text.slice(tagEnd + 1, Math.min(end, tagEnd + 1 + MAX_BLOCK_CHARS));
      out.push({ key: attrs.key, attrs, text: unescapeXml(body.trim()) });
    }
    at = closed ? close + CLOSE.length : next;
  }
  return out;
}

export function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/**
 * Force a draft into a value the field can actually hold. Options are matched
 * against the real list, so the model can never introduce an option the wizard
 * doesn't offer; anything unmatched is dropped rather than stored. `limit` is
 * the longest free-text answer kept, in characters.
 */
export function coerce(field: FieldDef, draft: string, limit?: number): FieldValue | null {
  const text = unwrap(draft);
  if (!text) return null;

  if (field.type === "select") {
    return pickOptions(field.options ?? [], optionText(field, text))[0] ?? null;
  }

  if (field.type === "multiselect") {
    const picked = pickOptions(field.options ?? [], optionText(field, text));
    return picked.length ? picked : null;
  }

  return clip(text, limit ?? (field.type === "textarea" ? 2000 : 400));
}

/**
 * A draft without the quotation marks and the space a model sometimes wraps
 * an answer in. (Done by hand: a pattern anchored at the end of the text takes
 * time that grows with the square of a long run of such characters inside it.)
 */
export function unwrap(draft: string): string {
  const wrapping = (c: string) => c === '"' || c === "'" || c === "`" || isSpace(c) || c === "\u00a0";
  let a = 0;
  let b = draft.length;
  while (a < b && wrapping(draft[a])) a++;
  while (b > a && wrapping(draft[b - 1])) b--;
  return draft.slice(a, b).trim();
}

/**
 * An answer that names options, ready for matching: no longer than every
 * option together could make it, and with each run of space reduced to one
 * space or one line break.
 */
function optionText(field: FieldDef, text: string): string {
  const room = 2 * (field.options ?? []).reduce((n, o) => n + o.length + 3, 200);
  return text
    .slice(0, room)
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n[ \n]*/g, "\n");
}

/**
 * Cut a text to a length — at the end of a line or sentence where one is near
 * enough, otherwise between words — and show that it was cut.
 */
export function clip(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const room = text.slice(0, Math.max(1, limit - 1));
  // A natural break is only used if it keeps most of the text.
  const floor = room.length * 0.6;
  const natural = Math.max(room.lastIndexOf("\n"), room.lastIndexOf(". ") + 1, room.lastIndexOf("; ") + 1);
  const space = room.lastIndexOf(" ");
  const at = natural > floor ? natural : space > floor ? space : room.length;
  return `${room.slice(0, at).trimEnd()}…`;
}

/**
 * Match a draft against the allowed options.
 *
 * The whole string is tried first, because several options contain commas of
 * their own ("Lifestyle (diet, exercise, smoking)") and splitting on them first
 * would shred the option into unmatchable fragments. Separators are then tried
 * from most to least explicit, stopping at the first that matches anything.
 */
function pickOptions(options: string[], text: string): string[] {
  const exact = options.find((o) => normalize(o) === normalize(text));
  if (exact) return [exact];

  for (const separator of [/\s*\|\s*/, /\n+/, /\s*,\s*/]) {
    const parts = text
      .split(separator)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length < 2) continue;
    const picked = parts
      .map((part) => matchOption(options, part))
      .filter((v): v is string => !!v);
    if (picked.length) return [...new Set(picked)];
  }

  // Last resort: a single lightly-reworded option (trailing period, truncation).
  const fuzzy = matchOption(options, text);
  return fuzzy ? [fuzzy] : [];
}

function matchOption(options: string[], candidate: string): string | null {
  const c = normalize(candidate);
  if (!c) return null;
  const exact = options.find((o) => normalize(o) === c);
  if (exact) return exact;
  // Tolerate a truncated or lightly reworded option, but only when one option
  // is clearly meant.
  const partial = options.filter(
    (o) => normalize(o).startsWith(c) || c.startsWith(normalize(o)),
  );
  return partial.length === 1 ? partial[0] : null;
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[‐-―]/g, "-")
    .replace(/[^a-z0-9%.:<>/+-]+/g, " ")
    .trim();
}
