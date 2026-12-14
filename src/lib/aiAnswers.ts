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

/**
 * Pull `<answer key="…" other="…">…</answer>` blocks out of a reply, with
 * their attributes. A quoted attribute may contain a ">". A block that was
 * never closed ends where the next one begins, so that it cannot swallow its
 * neighbours; one cut off at the end of the reply is left out.
 */
export function parseAnswerBlocks(text: string): AnswerBlock[] {
  const out: AnswerBlock[] = [];
  const re = /<answer\s+((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)(?:<\/answer>|(?=<answer\s))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const attrs: Record<string, string> = {};
    const attr = /([a-zA-Z_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let a: RegExpExecArray | null;
    while ((a = attr.exec(m[1])) !== null) {
      attrs[a[1].toLowerCase()] = unescapeXml((a[2] ?? a[3] ?? "").trim());
    }
    if (attrs.key) out.push({ key: attrs.key, attrs, text: unescapeXml(m[2].trim()) });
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
  const text = draft.replace(/^["'`]+|["'`]+$/g, "").trim();
  if (!text) return null;

  if (field.type === "select") {
    return pickOptions(field.options ?? [], text)[0] ?? null;
  }

  if (field.type === "multiselect") {
    const picked = pickOptions(field.options ?? [], text);
    return picked.length ? picked : null;
  }

  return clip(text, limit ?? (field.type === "textarea" ? 2000 : 400));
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
