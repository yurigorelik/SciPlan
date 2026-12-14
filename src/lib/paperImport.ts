// Starting a plan from a paper: the questions put to the AI about an uploaded
// article or protocol, and what is done with its answers.
//
// The wizard's questions depend on the study being planned, so the document is
// read in two passes. The first settles the handful of answers that decide
// which questions exist at all (the kind of question, the design, the types of
// the outcome and exposure). The second answers every question that applies to
// that study. Everything here is pure: the route does the talking to the AI.

import { coerce, describeField } from "./aiAnswers";
import {
  type AnswerBasis,
  type FieldDef,
  type FieldValue,
  type PlanData,
  STEPS,
  activeSteps,
  hasValue,
  visibleFields,
} from "./steps";

/** Keep what is already answered and fill the rest, or start the answers afresh. */
export type ImportMode = "blank" | "replace";

export type { AnswerBasis };

export interface ImportQuestion {
  /** "<stepId>.<fieldKey>", the key the AI answers under. */
  id: string;
  stepId: string;
  field: FieldDef;
}

export interface ImportedAnswer {
  value: FieldValue;
  basis: AnswerBasis;
}

/** stepId -> fieldKey -> the answer taken from the document. */
export type ImportedAnswers = Record<string, Record<string, ImportedAnswer>>;

/** The largest PDF accepted. The AI service takes 32 MB per request, base64 included. */
export const MAX_PDF_BYTES = 20 * 1024 * 1024;

/** The answers that decide which other questions are asked, in the order they build on each other. */
const FRAME_FIELDS: [stepId: string, key: string][] = [
  ["question", "questionType"],
  ["design", "design"],
  ["design", "dataSource"],
  ["definitions", "primaryOutcomeType"],
  ["definitions", "exposureType"],
];

const questionId = (stepId: string, key: string) => `${stepId}.${key}`;

/** The plan the import starts from. */
export function importBase(plan: PlanData, mode: ImportMode): PlanData {
  return mode === "replace" ? { ...plan, answers: {} } : plan;
}

/** Every unanswered question that is part of this plan as it stands. */
export function openQuestions(plan: PlanData): ImportQuestion[] {
  const out: ImportQuestion[] = [];
  for (const step of activeSteps(plan)) {
    const answers = plan.answers[step.id] ?? {};
    for (const field of visibleFields(plan, step)) {
      if (!hasValue(answers[field.key])) {
        out.push({ id: questionId(step.id, field.key), stepId: step.id, field });
      }
    }
  }
  return out;
}

/** The unanswered questions that decide which other questions are asked. */
export function frameQuestions(plan: PlanData): ImportQuestion[] {
  const open = new Map(openQuestions(plan).map((q) => [q.id, q]));
  return FRAME_FIELDS.map(([stepId, key]) => open.get(questionId(stepId, key))).filter(
    (q): q is ImportQuestion => !!q,
  );
}

const TEXT_SHAPE =
  "answer in free text (one short phrase or sentence, with the document's own figures and terms)";
const PARAGRAPH_SHAPE =
  "answer in free text: as specific as the document allows, in at most about 100 words; put separate items (criteria, variables, time points) on separate lines";

/** Guidance for questions that mean something particular when the plan starts from a document. */
const SPECIAL_SHAPES: Record<string, string> = {
  "literature.links":
    "give the DOI or web address of this document if it shows one, and nothing else; if it shows none, leave this question out",
  "literature.evidence":
    "give the document's citation (authors, year, title, journal) on the first line, then a summary of its design, sample size, main results and effect sizes with the figures it reports, in at most about 200 words",
  "literature.gap":
    "say what this document leaves unanswered — its stated limitations and suggestions for future research — that a similar new study could address",
  "literature.databases":
    "choose the databases the document says were searched; if it describes no literature search, leave this question out",
};

/** The questions as put to the AI, under the heading of their section. */
export function describeQuestions(questions: ImportQuestion[]): string {
  const blocks: string[] = [];
  for (const step of STEPS) {
    const mine = questions.filter((q) => q.stepId === step.id);
    if (!mine.length) continue;
    blocks.push(
      `── Section: ${step.title} ──`,
      ...mine.map((q) =>
        describeField(
          q.field,
          q.id,
          SPECIAL_SHAPES[q.id] ?? (q.field.type === "textarea" ? PARAGRAPH_SHAPE : TEXT_SHAPE),
        ),
      ),
    );
  }
  return blocks.join("\n\n");
}

/** Pull `<answer key="…" basis="…">…</answer>` blocks out of the AI's reply. */
export function parseImportAnswers(text: string): Record<string, { text: string; basis: AnswerBasis }> {
  const out: Record<string, { text: string; basis: AnswerBasis }> = {};
  const re = /<answer\s+([^>]*)>([\s\S]*?)<\/answer>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const key = /\bkey="([^"]+)"/.exec(m[1])?.[1];
    if (!key) continue;
    const basis = /\bbasis="paper"/.test(m[1]) ? "paper" : "suggested";
    out[key] = { text: unescapeXml(m[2].trim()), basis };
  }
  return out;
}

/** The text of one `<tag>…</tag>` in the reply, or "". */
export function parseTag(text: string, tag: string): string {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text);
  return m ? unescapeXml(m[1].trim()) : "";
}

function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/**
 * Put the AI's answers into the plan. An answer that does not fit its question
 * (an option the wizard does not offer, an empty string) is dropped.
 */
export function applyImportAnswers(
  plan: PlanData,
  questions: ImportQuestion[],
  reply: string,
  imported: ImportedAnswers,
): { plan: PlanData; imported: ImportedAnswers } {
  const parsed = parseImportAnswers(reply);
  const answers = { ...plan.answers };
  const next: ImportedAnswers = { ...imported };
  for (const q of questions) {
    const draft = parsed[q.id];
    if (!draft) continue;
    const value = coerce(q.field, draft.text);
    if (value === null) continue;
    answers[q.stepId] = { ...answers[q.stepId], [q.field.key]: value };
    next[q.stepId] = { ...next[q.stepId], [q.field.key]: { value, basis: draft.basis } };
  }
  return { plan: { ...plan, answers }, imported: next };
}

/**
 * Drop imported answers that no longer belong to the plan: questions that do
 * not apply to the study as it has now been framed, and choices the question
 * no longer offers for it. Answers the student gave are never touched.
 */
export function pruneImported(
  plan: PlanData,
  imported: ImportedAnswers,
): { plan: PlanData; imported: ImportedAnswers } {
  let current = plan;
  let kept = imported;
  // Removing one answer can change which questions apply, so repeat until stable.
  for (let pass = 0; pass < 5; pass++) {
    const answers = { ...current.answers };
    const next: ImportedAnswers = {};
    let changed = false;
    for (const [stepId, byKey] of Object.entries(kept)) {
      const step = STEPS.find((s) => s.id === stepId);
      const fields = step ? visibleFields(current, step) : [];
      for (const [key, answer] of Object.entries(byKey)) {
        const field = fields.find((f) => f.key === key);
        if (field && fits(field, answer.value)) {
          next[stepId] = { ...next[stepId], [key]: answer };
        } else {
          const rest = { ...answers[stepId] };
          delete rest[key];
          answers[stepId] = rest;
          changed = true;
        }
      }
    }
    kept = next;
    if (!changed) break;
    current = { ...current, answers };
  }
  return { plan: current, imported: kept };
}

function fits(field: FieldDef, value: FieldValue): boolean {
  const options = field.options ?? [];
  if (field.type === "select") return typeof value === "string" && options.includes(value);
  if (field.type === "multiselect") {
    return Array.isArray(value) && value.length > 0 && value.every((v) => options.includes(v));
  }
  return typeof value === "string";
}

/** How many answers were taken from the document, and how many were proposed. */
export function countImported(imported: ImportedAnswers): { paper: number; suggested: number } {
  let paper = 0;
  let suggested = 0;
  for (const byKey of Object.values(imported)) {
    for (const a of Object.values(byKey)) {
      if (a.basis === "paper") paper++;
      else suggested++;
    }
  }
  return { paper, suggested };
}

/** Is this the start of a PDF file? */
export function looksLikePdf(bytes: Uint8Array): boolean {
  // "%PDF-", allowing for the few stray bytes some writers put first.
  const magic = [0x25, 0x50, 0x44, 0x46, 0x2d];
  const end = Math.min(bytes.length, 1024) - magic.length;
  for (let i = 0; i <= end; i++) {
    if (magic.every((b, j) => bytes[i + j] === b)) return true;
  }
  return false;
}
