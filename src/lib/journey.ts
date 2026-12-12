// What the planning journey's sketches read out of a plan.
//
// Each section of the wizard draws a small picture of the student's own
// answers: the question taking shape, the evidence gathered, the path a
// participant follows. Working out what to draw is kept here, away from the
// drawing, so that it can be tested.

import { DESIGNS } from "./designs";
import {
  planCalcState,
  planFeasibilityState,
  calcContextFor,
  suggestMethod,
  type Suggestion,
} from "./planCalc";
import {
  assessFeasibility,
  calculate,
  estimateReach,
  fmtInt,
  methodSpec,
  type CalcOutcome,
  type FeasibilityIncomplete,
  type FeasibilityOutcome,
  type MethodSpec,
  type Reach,
} from "./stats";
import {
  STEPS,
  isStepSkipped,
  planContext,
  visibleFields,
  type FieldDef,
  type PlanContext,
  type PlanData,
  type QuestionKind,
} from "./steps";

// ───────────────────────── reading answers ─────────────────────────

/**
 * Answers as the sketches should see them: only questions that are part of
 * the plan right now. An answer left behind in a question that was removed,
 * that no longer applies to the design, or that sits in a skipped section
 * reads as empty.
 */
export interface PlanReader {
  data: PlanData;
  ctx: PlanContext;
  /** The questions of a section that are part of the plan, worded for this study. */
  fields(stepId: string): FieldDef[];
  /** Is this question being asked of this study? */
  asked(stepId: string, key: string): boolean;
  /** One answer as text ("" when unanswered). A multiple choice is joined with commas. */
  text(stepId: string, key: string): string;
  /** A multiple-choice answer as a list. */
  list(stepId: string, key: string): string[];
  /** The question as it is worded for this study. */
  label(stepId: string, key: string): string;
}

export function readPlan(data: PlanData): PlanReader {
  const cache = new Map<string, Map<string, FieldDef>>();
  const fields = (stepId: string): Map<string, FieldDef> => {
    let found = cache.get(stepId);
    if (!found) {
      found = new Map();
      const step = STEPS.find((s) => s.id === stepId);
      if (step && !isStepSkipped(data, stepId)) {
        for (const f of visibleFields(data, step)) found.set(f.key, f);
      }
      cache.set(stepId, found);
    }
    return found;
  };
  const value = (stepId: string, key: string) =>
    fields(stepId).has(key) ? data.answers?.[stepId]?.[key] : undefined;
  return {
    data,
    ctx: planContext(data),
    fields: (stepId) => [...fields(stepId).values()],
    asked: (stepId, key) => fields(stepId).has(key),
    text: (stepId, key) => {
      const v = value(stepId, key);
      if (Array.isArray(v)) return v.filter(Boolean).join(", ");
      return typeof v === "string" ? v.trim() : "";
    },
    list: (stepId, key) => {
      const v = value(stepId, key);
      if (Array.isArray(v)) return v.filter(Boolean);
      return typeof v === "string" && v.trim() ? [v.trim()] : [];
    },
    label: (stepId, key) => fields(stepId).get(key)?.label ?? "",
  };
}

// ───────────────────────── text ─────────────────────────

/** The items of a free-text list: one per line, without bullets or numbering. */
export function listItems(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-–—•*·]+\s*|\(?\d{1,2}[.)]\s+)/, "").trim())
    .filter(Boolean);
}

/** Shorten text to fit a label, at a word boundary where there is one. */
export function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  const kept = space > max * 0.6 ? cut.slice(0, space) : cut;
  return `${kept.replace(/[\s,;:.–—-]+$/, "")}…`;
}

/** The first line of a longer answer: the headline of a pasted justification. */
export function firstLine(text: string): string {
  return (
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? ""
  );
}

export function wordCount(text: string): number {
  return (text.trim().match(/\S+/g) ?? []).length;
}

/** "Superiority (expect a difference)" → "Superiority". */
export function beforeBracket(option: string): string {
  return option.replace(/\s*\(.*$/, "").trim();
}

/** "1 paper", "3 papers". */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${fmtInt(n)} ${n === 1 ? one : many}`;
}

// ───────────────────────── key papers ─────────────────────────

export interface Reference {
  kind: "doi" | "pubmed" | "link" | "note";
  /** The student's own words for the paper, when the line has any. */
  title: string;
  /** Where it points: a DOI, a PubMed number or a site. Empty for a plain note. */
  source: string;
  /** Only ever an http(s) address. */
  href?: string;
}

const TRAILING = /[).,;\]]+$/;

/** The papers listed under "key papers": one per line, as a link where the line holds one. */
export function references(text: string): Reference[] {
  const out: Reference[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const url = line.match(/https?:\/\/[^\s<>"'`]+/i)?.[0].replace(TRAILING, "");
    const doi = line.match(/\b10\.\d{4,9}\/[^\s"<>]+/)?.[0].replace(TRAILING, "");
    const pmid =
      line.match(/\bPMID:?\s*(\d{4,9})\b/i)?.[1] ??
      url?.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/i)?.[1];
    // What is left of the line once the address is taken out is the student's note.
    const title = line
      .replace(/https?:\/\/[^\s<>"'`]+/gi, " ")
      .replace(/\b(?:doi:?\s*)?10\.\d{4,9}\/[^\s"<>]+/gi, " ")
      .replace(/\bPMID:?\s*\d{4,9}\b/gi, " ")
      .replace(/\s+/g, " ")
      .replace(/^[\s\-–—:,.;()[\]]+|[\s\-–—:,;([]+$/g, "");
    const named = /[A-Za-z]{3}/.test(title) ? title : "";

    if (pmid) {
      out.push({
        kind: "pubmed",
        title: named,
        source: `PubMed ${pmid}`,
        href: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
      });
    } else if (doi) {
      out.push({ kind: "doi", title: named, source: `doi:${doi}`, href: `https://doi.org/${encodeURI(doi)}` });
    } else if (url) {
      const site = siteOf(url);
      if (site) out.push({ kind: "link", title: named, source: site, href: url });
      else out.push({ kind: "note", title: line, source: "" });
    } else {
      out.push({ kind: "note", title: line, source: "" });
    }
  }
  return out;
}

/** "https://www.nejm.org/doi/full/…" → "nejm.org", or "" if it is not a web address. */
function siteOf(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return u.hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

// ───────────────────────── the question, as a frame ─────────────────────────

export const QUESTION_KINDS: Record<QuestionKind, string> = {
  descriptive: "Descriptive question",
  association: "Association question",
  causal: "Causal question",
  prediction: "Prediction question",
  diagnostic: "Diagnostic question",
  qualitative: "Qualitative question",
  synthesis: "Evidence synthesis",
};

export type SlotKey = "population" | "intervention" | "comparator" | "outcome" | "timeframe";

export interface FrameSlot {
  key: SlotKey;
  /** The words that lead into this block: "In", "compared with". Empty until the kind of question is known. */
  lead: string;
  /** One letter for the block, as in PICO. */
  letter: string;
  /** What the block is called for this kind of question. */
  name: string;
  value: string;
}

const LETTERS: Record<SlotKey, string> = {
  population: "P",
  intervention: "I",
  comparator: "C",
  outcome: "O",
  timeframe: "T",
};

// How the building blocks read as one sentence, for each kind of question.
const FRAMES: Record<QuestionKind, [SlotKey, string][]> = {
  causal: [
    ["population", "In"],
    ["intervention", "does"],
    ["comparator", "compared with"],
    ["outcome", "change"],
  ],
  association: [
    ["population", "In"],
    ["intervention", "is"],
    ["comparator", "compared with"],
    ["outcome", "associated with"],
  ],
  descriptive: [
    ["population", "In"],
    ["outcome", "what is"],
  ],
  prediction: [
    ["population", "In"],
    ["intervention", "how well do"],
    ["outcome", "predict"],
  ],
  diagnostic: [
    ["population", "In"],
    ["intervention", "how accurately does"],
    ["comparator", "judged against"],
    ["outcome", "detect"],
  ],
  qualitative: [
    ["population", "Among"],
    ["intervention", "what can be learned about"],
  ],
  synthesis: [
    ["population", "In"],
    ["intervention", "what does existing research show about"],
    ["comparator", "compared with"],
    ["outcome", "for"],
  ],
};

const PLAIN_ORDER: SlotKey[] = ["population", "intervention", "comparator", "outcome"];

/** "Reference standard (C) — how the true condition is established" → C, "Reference standard". */
function slotName(label: string, key: SlotKey): { letter: string; name: string } {
  const lettered = label.match(/^(.*?)\s*\(([A-Z])\)/);
  if (lettered) return { letter: lettered[2], name: lettered[1].trim() };
  return { letter: LETTERS[key], name: label.split(" — ")[0].trim() };
}

/**
 * The building blocks of the research question, in the order they read as a
 * sentence. Only blocks that are being asked of this study are included.
 */
export function questionFrame(plan: PlanReader): FrameSlot[] {
  const kind = plan.ctx.question;
  const order: [SlotKey, string][] = kind ? FRAMES[kind] : PLAIN_ORDER.map((k) => [k, ""]);
  const slots: [SlotKey, string][] = [...order, ["timeframe", ""]];
  return slots
    .filter(([key]) => plan.asked("question", key))
    .map(([key, lead]) => ({
      key,
      lead,
      ...slotName(plan.label("question", key), key),
      value: plan.text("question", key),
    }));
}

export interface AssembledQuestion {
  /**
   * The blocks in reading order, each with the words that lead into it and
   * what separates it from the block before (a comma or a space).
   */
  parts: { sep: string; lead: string; value: string }[];
  /** The time frame, when one is given. */
  time: string;
  /** The whole sentence. */
  text: string;
}

/**
 * The blocks joined into one sentence — a starting point for the student's
 * own wording. The blocks are used exactly as they were typed. Null until the
 * kind of question is chosen and every block (the time frame aside) is filled
 * in.
 */
export function assembleQuestion(plan: PlanReader): AssembledQuestion | null {
  if (!plan.ctx.question) return null;
  const slots = questionFrame(plan);
  const blocks = slots.filter((s) => s.key !== "timeframe");
  if (blocks.length < 2 || blocks.some((s) => !s.value)) return null;
  const tidy = (value: string) => value.replace(/[.?!\s]+$/, "");
  // The population opens the sentence and the comparison is an aside, so each
  // is set off by commas; the other blocks run on.
  const aside = (key: SlotKey) => key === "population" || key === "comparator";
  const parts = blocks.map((s, i) => ({
    sep: i === 0 ? "" : aside(blocks[i - 1].key) || s.key === "comparator" ? ", " : " ",
    lead: i === 0 ? s.lead.charAt(0).toUpperCase() + s.lead.slice(1) : s.lead,
    value: tidy(s.value),
  }));
  const time = tidy(slots.find((s) => s.key === "timeframe")?.value ?? "");
  const body = parts.map((p) => `${p.sep}${p.lead} ${p.value}`).join("");
  return { parts, time, text: `${body}${time ? ` (time frame: ${time})` : ""}?` };
}

// ───────────────────────── designs that fit a question ─────────────────────────

/**
 * The designs usually chosen for each kind of question, most reliable first.
 * These are the designs named in the hint under the design question.
 */
export const SUGGESTED_DESIGNS: Record<QuestionKind, string[]> = {
  descriptive: ["Cross-sectional study / survey", "Cohort study — prospective", "Case series / case report"],
  association: [
    "Cohort study — prospective",
    "Cohort study — retrospective",
    "Case-control study",
    "Cross-sectional study / survey",
  ],
  causal: [
    "Randomized controlled trial — parallel groups",
    "Non-randomized controlled study (with a comparison group)",
    "Interrupted time series",
    "Cohort study — prospective",
  ],
  prediction: ["Prediction model study (prognostic or diagnostic)"],
  diagnostic: ["Diagnostic accuracy study"],
  qualitative: ["Qualitative study", "Mixed-methods study"],
  synthesis: ["Systematic review / meta-analysis"],
};

/** The suggested designs with what each one is, for the student to choose from. */
export function suggestedDesigns(kind: QuestionKind | null): { label: string; about: string }[] {
  if (!kind) return [];
  return SUGGESTED_DESIGNS[kind].flatMap((label) => {
    const d = DESIGNS.find((x) => x.label === label);
    return d ? [{ label: d.label, about: d.about.split(/(?<=\.)\s/)[0] }] : [];
  });
}

// ───────────────────────── sample size ─────────────────────────

export interface SampleSummary {
  /** The calculation in use; null when the design is not sized by one. */
  method: MethodSpec | null;
  /** What the plan implies about the calculation (guidance when none applies). */
  suggestion: Suggestion;
  /** The result, or what is still missing. Null when there is no calculation. */
  outcome: CalcOutcome | null;
  /** Needed against expected, once both are known. */
  feasibility: FeasibilityOutcome | null;
  /** What the study can expect to reach when there is no target to compare with. */
  reach: Reach | FeasibilityIncomplete | null;
  /** The student has not used the calculator yet. */
  untouched: boolean;
}

/** The sample-size calculation and feasibility check, exactly as the planner works them out. */
export function sampleSummary(data: PlanData): SampleSummary {
  const state = planCalcState(data);
  const ctx = calcContextFor(data);
  const suggestion = suggestMethod(data);
  const feasibility = planFeasibilityState(data);
  const untouched = !data.calc;
  if (state.method === "none") {
    return {
      method: null,
      suggestion,
      outcome: null,
      feasibility: null,
      reach: estimateReach(feasibility, state, ctx),
      untouched,
    };
  }
  const outcome = calculate(state, ctx);
  return {
    method: methodSpec(state.method),
    suggestion,
    outcome,
    feasibility: outcome.ok ? assessFeasibility(feasibility, state, outcome, ctx) : null,
    reach: outcome.ok ? null : estimateReach(feasibility, state, ctx),
    untouched,
  };
}

/**
 * How many dots stand for the sample, and how many people each dot is worth:
 * a round number that keeps the picture to at most `max` dots.
 */
export function dotScale(total: number, max = 120): { per: number; dots: number } {
  if (!(total > 0)) return { per: 1, dots: 0 };
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];
  const per = steps.find((s) => total / s <= max) ?? Math.ceil(total / max);
  return { per, dots: Math.max(1, Math.round(total / per)) };
}

// ───────────────────────── one line per section ─────────────────────────

const join = (parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" · ");

/**
 * The decision a section records, in one line — what a reader most needs to
 * know about it. Empty when the section says nothing yet.
 */
export function stageHeadline(plan: PlanReader, stepId: string): string {
  switch (stepId) {
    case "question": {
      const own = plan.text("question", "question");
      if (own) return own;
      const built = assembleQuestion(plan);
      if (built) return built.text;
      return join(questionFrame(plan).map((s) => s.value));
    }
    case "literature": {
      const sources = plan.list("literature", "databases").length;
      const papers = references(plan.text("literature", "links")).length;
      const words = wordCount(plan.text("literature", "evidence"));
      return join([
        sources > 0 && `${count(sources, "source")} searched`,
        papers > 0 && count(papers, "key paper"),
        words > 0 && `${count(words, "word")} of evidence pasted`,
        plan.text("literature", "gap") && "gap stated",
      ]);
    }
    case "design": {
      const blinding = plan.text("design", "blinding");
      return join([
        plan.text("design", "design"),
        plan.text("design", "comparatorType") && `comparison: ${plan.text("design", "comparatorType").toLowerCase()}`,
        blinding && blinding !== "Not applicable" && blinding,
      ]);
    }
    case "participants": {
      const inc = listItems(plan.text("participants", "inclusion")).length;
      const exc = listItems(plan.text("participants", "exclusion")).length;
      return join([
        plan.list("participants", "setting").slice(0, 2).join(", "),
        plan.text("participants", "sampling"),
        inc > 0 && count(inc, "inclusion criterion", "inclusion criteria"),
        exc > 0 && count(exc, "exclusion criterion", "exclusion criteria"),
      ]);
    }
    case "definitions": {
      const from = plan.text("definitions", "exposureName");
      const to = plan.text("definitions", "primaryOutcomeName");
      const type = plan.text("definitions", "primaryOutcomeType");
      if (from && to) return `${from} → ${to}${type ? ` (${type.toLowerCase()})` : ""}`;
      return join([from, to, plan.text("definitions", "topics") && "interview topics listed"]);
    }
    case "sampleSize": {
      const target = firstLine(plan.text("sampleSize", "targetN"));
      if (target) return target;
      if (isStepSkipped(plan.data, "sampleSize") || !plan.data.calc) return "";
      const s = sampleSummary(plan.data);
      if (s.outcome?.ok) return `${fmtInt(s.outcome.totalRecruit)} ${s.outcome.unit} from the calculation`;
      return "";
    }
    case "analysis":
      return join([plan.text("analysis", "primaryTest"), plan.text("analysis", "effectMeasure")]);
    default:
      return "";
  }
}
