// Starting a plan from a paper: the questions put to the AI about an uploaded
// article or protocol, and what is done with its answers.
//
// The wizard's questions depend on the study being planned, so the document is
// read in passes. The first settles the handful of answers that decide which
// questions exist at all, and which sample-size calculation fits: the kind of
// question, the design, the types of the outcome and exposure. The second
// answers the questions that apply to that study, while a third fills in
// the calculator (see paperCalc.ts). Everything here is pure: the wording of
// the requests is in paperPrompts.ts, and the route does the talking to the AI.

import { clip, coerce, parseAnswerBlocks, unescapeXml } from "./aiAnswers";
import { type ImportedCalc, calcFitsPlan, stillFromPaper } from "./paperCalc";
import { asCalcState } from "./stats";
import {
  type AnswerBasis,
  type FieldDef,
  type FieldValue,
  type PaperCalcNote,
  type PlanData,
  MAX_SOURCE_CHARS,
  STEPS,
  activeSteps,
  asPaperCalcItems,
  emptyPlan,
  hasValue,
  planContext,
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

/** What the server returns once a paper has been read. */
export interface PaperImportResult {
  /** A working title for the new plan. */
  title: string;
  /** The document that was read, as a short citation. */
  source: string;
  answers: ImportedAnswers;
  paper: number;
  suggested: number;
  /** The sample-size calculator filled in from the document, where it gives the numbers. */
  calc: ImportedCalc | null;
  /** The AI's reply was cut short or held no answers, so some questions were not reached. */
  incomplete: boolean;
}

/** The largest PDF accepted. The AI service takes 32 MB per request, base64 included. */
export const MAX_PDF_BYTES = 20 * 1024 * 1024;

/**
 * The answers that decide which other questions are asked and which
 * sample-size calculation fits, in the order they build on each other.
 */
const FRAME_FIELDS: [stepId: string, key: string][] = [
  ["question", "questionType"],
  ["question", "direction"],
  ["design", "design"],
  ["design", "dataSource"],
  ["design", "allocationUnit"],
  ["definitions", "primaryOutcomeType"],
  ["definitions", "exposureType"],
];

/**
 * Answers about the student's own study, which no document can give. A paper's
 * ethics approval and registration cover the paper's study: copied into a new
 * plan they would end up in a protocol as claims about a study that has
 * neither. They are never asked of the AI, and never taken from what it sends.
 */
const OWN_STUDY = ["participants.ethics", "participants.registration"];

/**
 * Where those answers start instead. Approval is still to be applied for. So is
 * registration where it is the rule — for a trial and for a review; for other
 * studies it is the student's decision, and is left open.
 */
function ownStudyDefaults(plan: PlanData): Record<string, string> {
  const { design, family, question } = planContext(plan);
  const registered =
    family === "review" || question === "synthesis" || !!design?.randomized || !!design?.interventional;
  return {
    "participants.ethics": "Not yet submitted",
    ...(registered ? { "participants.registration": "Planned — not yet registered" } : {}),
  };
}

/** What the student has done themselves, which the document cannot know: left for them. */
const LEFT_TO_STUDENT = new Set(["literature.databases"]);

/** Answers that are a proposal for the student's study however the AI labels them. */
const ALWAYS_SUGGESTED = new Set(["literature.gap"]);

/** Answers that are only worth having when they are printed in the document. */
const PAPER_ONLY = new Set(["literature.links"]);

const questionId = (stepId: string, key: string) => `${stepId}.${key}`;

/** The plan the import starts from. */
export function importBase(plan: PlanData, mode: ImportMode): PlanData {
  if (mode !== "replace") return plan;
  // The calculation belongs to the study being replaced. The feasibility check
  // stays: it is about what the student's own setting can deliver.
  const base: PlanData = { ...plan, answers: {} };
  delete base.calc;
  delete base.paperCalc;
  return base;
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

/** The unanswered questions a document can answer. */
export function paperQuestions(plan: PlanData): ImportQuestion[] {
  return openQuestions(plan).filter((q) => !OWN_STUDY.includes(q.id) && !LEFT_TO_STUDENT.has(q.id));
}

/** The unanswered questions that decide which other questions are asked. */
export function frameQuestions(plan: PlanData): ImportQuestion[] {
  const open = new Map(paperQuestions(plan).map((q) => [q.id, q]));
  return FRAME_FIELDS.map(([stepId, key]) => open.get(questionId(stepId, key))).filter(
    (q): q is ImportQuestion => !!q,
  );
}

/** The longest free-text answer kept, in characters. */
const TEXT_LIMIT = 500;
const PARAGRAPH_LIMIT = 3000;
const LIMITS: Record<string, number> = {
  // The summary of the paper, which the AI review later checks the plan against.
  "literature.evidence": 4000,
};

/**
 * The plan with its long answers shortened, to show the AI what has been
 * answered so far without resending a pasted paper.
 */
export function contextPlan(plan: PlanData, limit = 1200): PlanData {
  const answers: PlanData["answers"] = {};
  for (const [stepId, byKey] of Object.entries(plan.answers)) {
    answers[stepId] = Object.fromEntries(
      Object.entries(byKey).map(([key, value]) => [
        key,
        typeof value === "string" ? clip(value, limit) : value,
      ]),
    );
  }
  return { ...plan, answers };
}

// ───────────────────────── reading the answers ─────────────────────────

/** Pull `<answer key="…" basis="…">…</answer>` blocks out of the AI's reply. */
export function parseImportAnswers(text: string): Record<string, { text: string; basis: AnswerBasis }> {
  const out: Record<string, { text: string; basis: AnswerBasis }> = {};
  for (const block of parseAnswerBlocks(text)) {
    out[block.key] = { text: block.text, basis: block.attrs.basis === "paper" ? "paper" : "suggested" };
  }
  return out;
}

/** The most of a tag's text that is read, in characters. */
const MAX_TAG_TEXT = 4000;

/** The text of the first `<tag>…</tag>` in the reply, or "". */
export function parseTag(text: string, tag: string): string {
  const open = text.indexOf(`<${tag}>`);
  if (open < 0) return "";
  const start = open + tag.length + 2;
  const close = text.indexOf(`</${tag}>`, start);
  if (close < 0) return "";
  return unescapeXml(text.slice(start, Math.min(close, start + MAX_TAG_TEXT)).trim());
}

/** "Not reported", "N/A": the absence of an answer, written out. */
const NON_ANSWER =
  /^(?:not (?:specified|reported|stated|mentioned|described|given|available|provided|applicable|known|clear)|n\/?a|unknown|unclear|[-–—?]+)[.!]?$/i;

/** The addresses in an answer, one per line, with a bare DOI made into a link. */
function linksOnly(text: string): string | null {
  const found: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const url = line.match(/https?:\/\/[^\s<>"'`]+/i)?.[0];
    const doi = line.match(/\b10\.\d{4,9}\/[^\s"<>]+/)?.[0];
    const link = url ?? (doi ? `https://doi.org/${doi}` : null);
    if (link) found.push(link.replace(/[.,;:)\]]+$/, ""));
  }
  return found.length ? [...new Set(found)].join("\n") : null;
}

/**
 * Put the AI's answers into the plan. An answer that does not fit its question
 * (an option the wizard does not offer, an empty string, "not reported") is
 * dropped.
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
    const free = q.field.type === "text" || q.field.type === "textarea";
    if (free && NON_ANSWER.test(draft.text.trim())) continue;
    if (PAPER_ONLY.has(q.id) && draft.basis !== "paper") continue;

    const limit = LIMITS[q.id] ?? (q.field.type === "textarea" ? PARAGRAPH_LIMIT : TEXT_LIMIT);
    let value = coerce(q.field, draft.text, limit);
    if (value !== null && q.id === "literature.links") value = linksOnly(String(value));
    if (value === null) continue;

    const basis: AnswerBasis = ALWAYS_SUGGESTED.has(q.id) ? "suggested" : draft.basis;
    answers[q.stepId] = { ...answers[q.stepId], [q.field.key]: value };
    next[q.stepId] = { ...next[q.stepId], [q.field.key]: { value, basis } };
  }
  return { plan: { ...plan, answers }, imported: next };
}

/**
 * Give the questions about the student's own study their starting answers:
 * approval not yet applied for and, for a trial or a review, registration not
 * yet done. This is done when a reading is put into the plan, so that it goes
 * by the study as the plan has it then.
 */
export function applyOwnStudyDefaults(
  plan: PlanData,
  imported: ImportedAnswers,
): { plan: PlanData; imported: ImportedAnswers } {
  const open = new Map(openQuestions(plan).map((q) => [q.id, q]));
  const answers = { ...plan.answers };
  const next: ImportedAnswers = { ...imported };
  let changed = false;
  for (const [id, value] of Object.entries(ownStudyDefaults(plan))) {
    const q = open.get(id);
    if (!q || !(q.field.options ?? []).includes(value)) continue;
    answers[q.stepId] = { ...answers[q.stepId], [q.field.key]: value };
    next[q.stepId] = { ...next[q.stepId], [q.field.key]: { value, basis: "suggested" } };
    changed = true;
  }
  return changed ? { plan: { ...plan, answers }, imported: next } : { plan, imported };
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

// ───────────────────────── into the plan, and back out ─────────────────────────

export interface AppliedImport {
  /** The plan with the paper's answers in it: the plan as it was, if none of them fits it now. */
  plan: PlanData;
  /** "<stepId>:<fieldKey>" of every answer put in, with where it came from. */
  marks: Record<string, AnswerBasis>;
  /** Answers taken from the paper. */
  paper: number;
  /** Answers proposed where the paper is silent, not counting the two below. */
  suggested: number;
  /** How many of the paper's numbers went into the sample-size calculator. */
  calcItems: number;
  /** Which of the questions about the student's own study were set to "not yet": "ethics", "registration". */
  ownStudy: string[];
}

/**
 * Put what was read from a paper into the plan as it is now. The plan may
 * have moved on while the paper was being read, so the answers are fitted to
 * it again: what the student has answered in the meantime stays theirs, and an
 * answer to a question the plan no longer asks is left out. If nothing is left
 * to put in, the plan is returned as it was, title and all.
 */
export function applyPaperImport(
  now: PlanData,
  result: PaperImportResult,
  mode: ImportMode,
  fileName: string,
): AppliedImport {
  const base = importBase(now, mode);
  const answers: PlanData["answers"] = { ...base.answers };
  let imported: ImportedAnswers = {};
  for (const [stepId, byKey] of Object.entries(result.answers ?? {})) {
    for (const [key, answer] of Object.entries(byKey ?? {})) {
      if (!answer || !hasValue(answer.value) || hasValue(base.answers[stepId]?.[key])) continue;
      if (OWN_STUDY.includes(questionId(stepId, key))) continue;
      answers[stepId] = { ...answers[stepId], [key]: answer.value };
      imported[stepId] = {
        ...imported[stepId],
        [key]: { value: answer.value, basis: answer.basis === "paper" ? "paper" : "suggested" },
      };
    }
  }
  let plan: PlanData = { ...base, answers };
  ({ plan, imported } = pruneImported(plan, imported));
  const source = (result.source || fileName).slice(0, MAX_SOURCE_CHARS);

  // The calculator is set up only if it is not in use and the plan still calls
  // for the calculation the numbers were read for.
  let paperCalc: PaperCalcNote | null = null;
  let inCalculator = 0;
  const state = asCalcState(result.calc?.state);
  if (state && !asCalcState(plan.calc) && calcFitsPlan(plan, state)) {
    const note: PaperCalcNote = { method: state.method, items: asPaperCalcItems(result.calc?.items), source };
    inCalculator = stillFromPaper(state, note).length;
    if (inCalculator) paperCalc = note;
  }
  if (!Object.keys(imported).length && !paperCalc) {
    return { plan: now, marks: {}, paper: 0, suggested: 0, calcItems: 0, ownStudy: [] };
  }
  if (paperCalc) plan = { ...plan, calc: state!, paperCalc };

  // What no document can answer starts at "not yet": approval and registration.
  if (Object.keys(imported).length) ({ plan, imported } = applyOwnStudyDefaults(plan, imported));

  const marks: Record<string, AnswerBasis> = {};
  for (const [stepId, byKey] of Object.entries(imported)) {
    for (const [key, answer] of Object.entries(byKey)) marks[`${stepId}:${key}`] = answer.basis;
  }
  const ownStudy = OWN_STUDY.filter((id) => id.replace(".", ":") in marks);
  const counts = countImported(imported);
  const untitled = !now.title.trim() || now.title === emptyPlan().title;
  plan = {
    ...plan,
    title: result.title && (untitled || mode === "replace") ? result.title : now.title,
    // Marks on answers that were there before stay; replacing leaves none.
    paperMarks: { ...(mode === "replace" ? {} : now.paperMarks), ...marks },
    paperSource: sources(now, mode, source),
  };

  return {
    plan,
    marks,
    paper: counts.paper,
    // The two starting answers about the student's own study are not the paper's silence filled in.
    suggested: counts.suggested - ownStudy.length,
    calcItems: inCalculator,
    ownStudy: ownStudy.map((id) => id.split(".")[1]),
  };
}

/**
 * The papers the plan's unchecked answers come from. A paper read into a plan
 * that still holds unchecked answers or numbers from an earlier one is named
 * beside it, so that those are not taken for the new paper's.
 */
function sources(now: PlanData, mode: ImportMode, source: string): string {
  const earlier = mode === "replace" || !now.paperSource || !uncheckedFromPaper(now).total ? "" : now.paperSource;
  if (!earlier || earlier.includes(source)) return earlier || source;
  const both = `${earlier}; ${source}`;
  return both.length <= MAX_SOURCE_CHARS ? both : source;
}

const sameValue = (a: FieldValue | undefined, b: FieldValue | undefined) =>
  (hasValue(a) ? JSON.stringify(a) : "") === (hasValue(b) ? JSON.stringify(b) : "");

/**
 * A value written out with the keys of each object in order. A plan that has
 * been saved comes back from the database with its keys in another order,
 * which is no change.
 */
function canonical(value: unknown): string {
  return JSON.stringify(value ?? null, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}

/** Set a key of the plan, or take it out when there is nothing to set. */
function put<K extends keyof PlanData>(plan: PlanData, key: K, value: PlanData[K] | undefined): void {
  if (value === undefined) delete plan[key];
  else plan[key] = value;
}

/**
 * Take an import back out. `before` and `after` are the plan on either side
 * of the import; `now` is the plan as it stands, which the student may have
 * worked on since. Only what is still as the import left it goes back to how
 * it was: an answer changed since is the student's, and stays.
 */
export function revertPaperImport(
  now: PlanData,
  before: PlanData,
  after: PlanData,
): { plan: PlanData; reverted: string[] } {
  const answers: PlanData["answers"] = { ...now.answers };
  const paperMarks = { ...now.paperMarks };
  const reverted = new Set<string>();
  const markAsBefore = (token: string) => {
    if (before.paperMarks?.[token]) paperMarks[token] = before.paperMarks[token];
    else delete paperMarks[token];
    reverted.add(token);
  };
  for (const stepId of new Set([...Object.keys(before.answers), ...Object.keys(after.answers)])) {
    const was = before.answers[stepId] ?? {};
    const set = after.answers[stepId] ?? {};
    for (const key of new Set([...Object.keys(was), ...Object.keys(set)])) {
      if (sameValue(was[key], set[key])) continue; // The import did not touch it.
      if (!sameValue(now.answers[stepId]?.[key], set[key])) continue; // Changed since.
      const step = { ...answers[stepId] };
      if (hasValue(was[key])) step[key] = was[key];
      else delete step[key];
      answers[stepId] = step;
      markAsBefore(`${stepId}:${key}`);
    }
  }
  // Where the paper gave the answer the plan already had, the import changed
  // only its mark. That goes back too, unless the answer has been checked since.
  for (const token of new Set([...Object.keys(before.paperMarks ?? {}), ...Object.keys(after.paperMarks ?? {})])) {
    if (reverted.has(token)) continue;
    const set = after.paperMarks?.[token];
    if (before.paperMarks?.[token] === set || now.paperMarks?.[token] !== set) continue;
    markAsBefore(token);
  }

  const plan: PlanData = { ...now, answers, paperMarks };
  if (now.title === after.title) plan.title = before.title;
  put(plan, "paperSource", before.paperSource);
  // The calculator goes back only if it has not been worked on since.
  if (canonical(now.calc) === canonical(after.calc)) {
    put(plan, "calc", before.calc);
    put(plan, "paperCalc", before.paperCalc);
  }
  return { plan, reverted: [...reverted] };
}

// ───────────────────────── what is still to check ─────────────────────────

export interface Unchecked {
  /** Everything still to check: the answers, plus one for the calculator's numbers. */
  total: number;
  /** The answers alone. */
  answers: number;
  /** Those answers, as "<stepId>:<fieldKey>". */
  tokens: string[];
  /** The sample-size calculator still holds numbers from the paper. */
  calc: boolean;
  /** The same count for each section that has something to check. */
  byStep: Record<string, number>;
  /** The first section that still has something to check. */
  firstStep: string | null;
}

/**
 * What came from a paper and has not been checked yet, counting only what is
 * part of the plan as it stands now.
 */
export function uncheckedFromPaper(plan: PlanData): Unchecked {
  const marks = plan.paperMarks && typeof plan.paperMarks === "object" ? plan.paperMarks : {};
  const byStep: Record<string, number> = {};
  const tokens: string[] = [];
  let calc = false;
  let firstStep: string | null = null;
  for (const step of activeSteps(plan)) {
    const given = plan.answers[step.id] ?? {};
    const here = visibleFields(plan, step)
      .filter((f) => `${step.id}:${f.key}` in marks && hasValue(given[f.key]))
      .map((f) => `${step.id}:${f.key}`);
    tokens.push(...here);
    let n = here.length;
    // The calculator's numbers count once, for as long as any is still the paper's.
    if (step.id === "sampleSize" && stillFromPaper(asCalcState(plan.calc), plan.paperCalc).length) {
      calc = true;
      n++;
    }
    if (!n) continue;
    byStep[step.id] = n;
    firstStep ??= step.id;
  }
  return { total: tokens.length + (calc ? 1 : 0), answers: tokens.length, tokens, calc, byStep, firstStep };
}

/** What is still to check, as the subject of a sentence: "12 answers and the sample-size numbers". */
export function describeUnchecked(unchecked: Unchecked): { what: string; plural: boolean } {
  const answers = unchecked.answers ? `${unchecked.answers} answer${unchecked.answers === 1 ? "" : "s"}` : "";
  const numbers = unchecked.calc ? "the sample-size numbers" : "";
  return {
    what: [answers, numbers].filter(Boolean).join(" and "),
    plural: unchecked.calc || unchecked.answers !== 1,
  };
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
