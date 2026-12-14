// Turning the AI's drafted answers into values the wizard's questions can hold.
// Shared by "Draft with AI" and by the import of a paper.

import type { FieldDef, FieldValue } from "./steps";

export function textOf(content: { type: string; text?: string }[]): string {
  return content
    .map((b) => (b.type === "text" ? (b.text ?? "") : ""))
    .join("")
    .trim();
}

/** Describe one question for the model, including its allowed options. */
export function describeField(f: FieldDef, key: string = f.key, freeText?: string): string {
  const lines = [`key: ${key}`, `question: ${f.label}`];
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
      freeText ??
        (f.type === "textarea"
          ? "answer in free text (at most three sentences)"
          : "answer in free text (one short phrase or sentence)"),
    );
    if (f.placeholder) lines.push(`example of the shape wanted: ${f.placeholder}`);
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

/**
 * Force a draft into a value the field can actually hold. Options are matched
 * against the real list, so the model can never introduce an option the wizard
 * doesn't offer; anything unmatched is dropped rather than stored.
 */
export function coerce(field: FieldDef, draft: string): FieldValue | null {
  const text = draft.replace(/^["'`]+|["'`]+$/g, "").trim();
  if (!text) return null;

  if (field.type === "select") {
    return pickOptions(field.options ?? [], text)[0] ?? null;
  }

  if (field.type === "multiselect") {
    const picked = pickOptions(field.options ?? [], text);
    return picked.length ? picked : null;
  }

  const limit = field.type === "textarea" ? 2000 : 400;
  return text.slice(0, limit);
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
