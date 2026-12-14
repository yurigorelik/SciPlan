// Setting up the sample-size calculator from an uploaded paper.
//
// A paper's sample-size paragraph — or, failing that, its results — holds the
// numbers a similar study would start from: the outcome in the control group,
// the variability, the difference aimed for, the power. The AI is asked for
// exactly the inputs of the calculation that fits the study, may only use
// numbers that are in the document, and has to say where each one is.
//
// Nothing it returns is trusted. Every value is read as the calculator reads
// what a researcher types, and one the calculator rejects is left out. The
// sample size itself is always worked out by the calculator, never by the AI.

import { clip, parseAnswerBlocks, unwrap } from "./aiAnswers";
import { calcContextFor, initialCalcState } from "./planCalc";
import { type PaperCalcItem, type PaperCalcNote, type PlanData, isStepSkipped } from "./steps";
import {
  type CalcField,
  type CalcState,
  type Hypothesis,
  type MethodSpec,
  type Values,
  COMMON_DEFAULTS,
  asCalcState,
  calculate,
  groupNames,
  methodSpec,
  parseNumber,
  visibleCalcFields,
} from "./stats";

export interface CalcQuestion {
  /** "calc.<key>", the key the AI answers under. */
  id: string;
  key: string;
  /** An input of the calculation itself, or one of the study settings. */
  scope: "input" | "setting";
  /** The input's name, with the names of the study's two groups filled in. */
  label: string;
  type: CalcField["type"] | "ratio";
  unit?: string;
  options?: { value: string; label: string }[];
  help: string;
  /** For an input that exists only for some choices: the choice it needs. */
  requires?: { key: string; values: string[] };
  /** The value the calculator uses when none is given. */
  def?: string;
}

export interface CalcRequest {
  /** The calculator as it starts for this plan: the method, the aim, the settings the design implies. */
  state: CalcState;
  /** The names of the two groups compared. */
  names: { idx: string; ref: string };
  questions: CalcQuestion[];
}

/** The calculator as filled in from a document. */
export interface ImportedCalc {
  state: CalcState;
  /** What was taken from the document, and where it says it is. */
  items: PaperCalcItem[];
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Every combination of choices for a set of select inputs. */
function combinations(selects: CalcField[], base: Values): Values[] {
  let out: Values[] = [base];
  for (const s of selects) {
    out = out.flatMap((v) => (s.options ?? []).map((o) => ({ ...v, [s.key]: o.value })));
  }
  return out;
}

/** The inputs of a method that can come up for this aim, each with the choice it depends on. */
function inputQuestions(
  spec: MethodSpec,
  hypothesis: Hypothesis,
  named: (s: string) => string,
): CalcQuestion[] {
  const defaults: Values = {};
  for (const f of spec.fields) if (f.def !== undefined) defaults[f.key] = f.def;
  // Only choices that are themselves on offer for this aim are varied.
  const selects = spec.fields.filter(
    (f) => f.type === "select" && (!f.showIf || f.showIf(defaults, hypothesis)),
  );
  const combos = combinations(selects, defaults);

  const out: CalcQuestion[] = [];
  for (const f of spec.fields) {
    const shown = combos.filter((v) => !f.showIf || f.showIf(v, hypothesis));
    if (!shown.length) continue;
    let requires: CalcQuestion["requires"];
    if (shown.length < combos.length) {
      for (const s of selects) {
        if (s.key === f.key) continue;
        const values = (s.options ?? []).map((o) => o.value);
        // The input depends on this choice alone if, for each value of it, the
        // input is either always or never there.
        const alone = values.every((value) => {
          const with_ = combos.filter((c) => c[s.key] === value);
          const n = with_.filter((c) => shown.includes(c)).length;
          return n === 0 || n === with_.length;
        });
        const on = values.filter((value) => shown.some((c) => c[s.key] === value));
        if (alone && on.length < values.length) {
          requires = { key: s.key, values: on };
          break;
        }
      }
    }
    out.push({
      id: `calc.${f.key}`,
      key: f.key,
      scope: "input",
      // As the calculator's own screen shows it.
      label: capital(named(f.label)),
      type: f.type,
      unit: f.unit,
      options: f.options,
      help: named(f.help),
      requires,
      def: f.def,
    });
  }
  return out;
}

/** The study settings shown for this calculation, as the calculator's own screen shows them. */
function settingQuestions(
  spec: MethodSpec,
  state: CalcState,
  names: { idx: string; ref: string },
  existingData: boolean,
): CalcQuestion[] {
  const compare = spec.kind === "compare";
  const out: CalcQuestion[] = [];
  const add = (q: Omit<CalcQuestion, "id" | "scope" | "def"> & { def?: string }) =>
    out.push({ ...q, id: `calc.${q.key}`, scope: "setting", def: q.def ?? state.common[q.key] });

  if (compare) {
    add({
      key: "power",
      label: "Power",
      type: "percent",
      help: "The chance of detecting the effect if it is real, as the document's sample-size calculation sets it (commonly 80 or 90).",
    });
    add({
      key: "alpha",
      label: "Significance level (alpha)",
      type: "number",
      help: "As a proportion, for example 0.05: the level the document's sample-size calculation uses.",
    });
    if (state.method !== "anova" && state.method !== "regression") {
      const oneDirection = state.hypothesis !== "superiority" || state.method === "oneProportion";
      add({
        key: "sides",
        label: oneDirection ? "How the significance level is stated" : "One- or two-sided test",
        type: "select",
        options: oneDirection
          ? [
              { value: "2", label: "the level above is two-sided, so the test uses half of it" },
              { value: "1", label: "the level above is already one-sided" },
            ]
          : [
              { value: "2", label: "two-sided" },
              { value: "1", label: "one-sided" },
            ],
        help: oneDirection
          ? "This comparison is always tested in one direction. A one-sided 0.025 is the same as a two-sided 0.05."
          : "Two-sided unless the document says its test is one-sided.",
      });
    }
  }
  if (spec.kind === "estimate") {
    add({
      key: "conf",
      label: "Confidence level",
      type: "percent",
      help: "How sure the interval should be (commonly 95).",
    });
  }
  add({
    key: "dropout",
    label: existingData
      ? "Unusable or incomplete records"
      : compare
        ? "Expected dropout"
        : "Non-response or unusable data",
    type: "percent",
    help: "The allowance the document's sample-size calculation makes for people or records that will not give a usable outcome. Failing that, the percentage the document reports as lost, withdrawn or unusable.",
  });
  if (spec.ratio) {
    add({
      key: "ratio",
      label: `Group sizes, ${names.idx} : ${names.ref}`,
      type: "ratio",
      help: `1:1 for equal groups, 2:1 for twice as many ${names.idx} as ${names.ref}. From the allocation ratio or, where the groups are not allocated, from the number the document has in each group, reduced to small numbers (for example 1:3).`,
      def: `${state.common.ratioIdx ?? "1"}:${state.common.ratioRef ?? "1"}`,
    });
  }
  if (spec.arms && state.hypothesis === "superiority") {
    add({
      key: "arms",
      label: "Number of groups compared",
      type: "number",
      help: `Including the ${names.ref} group: 2 for one ${names.idx} group and one ${names.ref} group.`,
    });
    add({
      key: "adjustArms",
      label: "Significance level shared between the comparisons",
      type: "select",
      options: [
        { value: "no", label: "each comparison is tested at the full level" },
        { value: "yes", label: "the level is divided between the comparisons (Bonferroni)" },
      ],
      help: `Only with three or more groups, each ${names.idx} group being compared with the ${names.ref} group. If the significance level you give is one the document has already divided between its comparisons, answer no: it must not be divided twice.`,
    });
  }
  if (spec.cluster && state.common.cluster === "yes") {
    add({
      key: "clusterSize",
      label: "Participants per cluster",
      type: "number",
      help: "The average number analyzed in each cluster.",
    });
    add({
      key: "icc",
      label: "Intracluster correlation (ICC)",
      type: "number",
      help: "Between 0 and 1: as the document's sample-size calculation assumes it or its results report it.",
    });
    add({
      key: "clusterCv",
      label: "Variation in cluster size",
      type: "number",
      help: "The coefficient of variation of the cluster sizes: 0 when all clusters are the same size.",
    });
  }
  return out;
}

/**
 * What to ask a document about the sample size of this plan, or null when
 * there is nothing to ask: no calculation fits the study, the section is
 * skipped, or the student has already set the calculator up.
 */
export function calcRequest(plan: PlanData): CalcRequest | null {
  if (isStepSkipped(plan, "sampleSize")) return null;
  if (asCalcState(plan.calc)) return null;
  const state = initialCalcState(plan);
  const spec = methodSpec(state.method);
  if (spec.kind === "none") return null;
  const ctx = calcContextFor(plan);
  const names = groupNames(state.method, ctx);
  const named = (s: string) => s.replace(/\{idx\}/g, names.idx).replace(/\{ref\}/g, names.ref);
  return {
    state,
    names,
    questions: [
      ...inputQuestions(spec, state.hypothesis, named),
      ...settingQuestions(spec, state, names, !!ctx.existingData),
    ],
  };
}

// ───────────────────────── reading the answers ─────────────────────────

/** A number without the noise of binary fractions: 0.1 + 0.2 reads as 0.3. */
function tidy(x: number): string {
  return String(Number(x.toPrecision(12)));
}

/** The longest answer that can be a value: a number, a ratio, a short list, the name of an option. */
const MAX_VALUE_CHARS = 200;

/**
 * One typed number, allowing a unit after it ("5 mmHg", "30%") but not a
 * second number ("30 to 40", "30, 20": two figures, not thirty point two).
 */
function readNumber(text: string): number {
  const m = /^(-?(?:\d[\d.,]*|\.\d+)(?:e-?\d+)?)\s*(?:[^\d\s.,][^\d]*)?$/i.exec(text);
  return m ? parseNumber(m[1]) : NaN;
}

/** An answer as the calculator would hold it, or null if it is not a value for this input. */
function cleanValue(q: CalcQuestion, raw: string): string | null {
  const text = unwrap(raw);
  if (!text || text.length > MAX_VALUE_CHARS) return null;

  if (q.type === "select") {
    const t = text.toLowerCase();
    const options = q.options ?? [];
    const hit =
      options.find((o) => o.value.toLowerCase() === t) ??
      options.find((o) => o.label.toLowerCase() === t) ??
      options.find((o) => t.startsWith(`${o.value.toLowerCase()} `));
    if (hit) return hit.value;
    // "One-sided", "two-tailed": the usual words for the two ways a level is
    // stated. Words for both ("one- or two-sided") are no answer.
    if (q.key === "sides" && /sided|tailed/.test(t)) {
      const one = /\b(?:one|1|single)\b/.test(t);
      const two = /\b(?:two|2|both|double)\b/.test(t);
      if (one !== two) return one ? "1" : "2";
    }
    return null;
  }

  if (q.type === "ratio") {
    const m = /^(\d+(?:[.,]\d+)?)\s*(?::|to|\/)\s*(\d+(?:[.,]\d+)?)$/i.exec(text);
    if (!m) return null;
    const a = parseNumber(m[1]);
    const b = parseNumber(m[2]);
    return a > 0 && b > 0 ? `${tidy(a)}:${tidy(b)}` : null;
  }

  if (q.type === "list") {
    const parts = (text.includes(";") ? text.split(";") : text.split(/[\s,]+/))
      .map((part) => part.trim())
      .filter(Boolean)
      .map(parseNumber);
    return parts.length >= 2 && parts.every(Number.isFinite) ? parts.map(tidy).join(", ") : null;
  }

  let x = readNumber(text);
  if (!Number.isFinite(x)) return null;
  // "5%" for a significance level and "0.9" for a power are the same numbers
  // written the other way round; nothing else they could mean is a valid value.
  if (q.key === "alpha" && /%/.test(text)) x /= 100;
  const scaled = q.key === "power" || q.key === "conf";
  if (scaled && x > 0 && x < 1) x *= 100;
  // A margin is a size, whichever sign the document writes it with.
  if (q.key === "margin" && x < 0) x = -x;
  // Any other percentage below 1 is believed only with its sign: a bare 0.3
  // may be 0.3%, or a proportion of 0.3 — thirty per cent. It is left out
  // rather than guessed at.
  if (q.type === "percent" && !scaled && x > 0 && x < 1 && !/%|per\s?cent/i.test(text)) return null;
  return tidy(x);
}

/** The value as a reader would write it. */
function shownValue(q: CalcQuestion, value: string): string {
  if (q.type === "select") return q.options?.find((o) => o.value === value)?.label ?? value;
  if (q.type === "ratio") return value.replace(":", " : ");
  if (q.type === "percent") return q.unit && q.unit !== "%" ? `${value} ${q.unit}` : `${value}%`;
  return q.unit ? `${value} ${q.unit}` : value;
}

/** Take a value back out of a calculator state, leaving what the calculator started with. */
function unset(state: CalcState, q: CalcQuestion, start: CalcState): CalcState {
  if (q.scope === "input") {
    const inputs = { ...(state.inputs[state.method] ?? {}) };
    delete inputs[q.key];
    return { ...state, inputs: { ...state.inputs, [state.method]: inputs } };
  }
  const common = { ...state.common };
  for (const key of q.type === "ratio" ? ["ratioIdx", "ratioRef"] : [q.key]) {
    common[key] = start.common[key] ?? COMMON_DEFAULTS[key];
  }
  return { ...state, common };
}

/**
 * Fill the calculator in from the AI's reply. Returns null when the document
 * gave nothing the calculator can use.
 */
export function readCalcAnswers(
  plan: PlanData,
  request: CalcRequest,
  reply: string,
): ImportedCalc | null {
  const spec = methodSpec(request.state.method);
  const byId = new Map(request.questions.map((q) => [q.id, q]));
  // The choices that only say in which form a number is given.
  const choosers = new Set(request.questions.map((q) => q.requires?.key).filter((k): k is string => !!k));
  const given = new Map<string, { q: CalcQuestion; value: string; from: string }>();
  for (const block of parseAnswerBlocks(reply)) {
    const q = byId.get(block.key);
    if (!q) continue;
    const value = cleanValue(q, block.text);
    const from = clip((block.attrs.from ?? "").replace(/\s+/g, " ").trim(), 220);
    // A number taken from the document has to come with the place it was
    // found. A choice between options is not a number: it says how the numbers
    // beside it are meant, and they would be misread without it.
    if (value === null || (!from && q.type !== "select")) continue;
    given.set(q.key, { q, value, from });
  }

  // A significance level and whether it is one- or two-sided are one
  // statement. Where the comparison is tested in one direction the calculator
  // halves a level it takes for two-sided, so a level that comes without its
  // sidedness is left to the student rather than guessed at.
  if (byId.has("calc.sides")) {
    const oneDirection = request.state.hypothesis !== "superiority" || request.state.method === "oneProportion";
    if (!given.has("alpha") || (oneDirection && !given.has("sides"))) {
      if (oneDirection) given.delete("alpha");
      given.delete("sides");
    }
  }
  // Likewise the direction that counts as worse: it only matters when the two
  // groups are expected to differ, and then the expected percentage cannot be
  // placed without it.
  if (
    byId.has("calc.outcomeIs") &&
    !given.has("outcomeIs") &&
    given.has("pIdx") &&
    given.get("pIdx")!.value !== given.get("pRef")?.value
  ) {
    given.delete("pIdx");
  }
  if (!given.size) return null;

  // A number given for one form of an input chooses that form, whatever form
  // the reply names: the number is what the document holds.
  for (const key of choosers) {
    const chooser = byId.get(`calc.${key}`);
    const forms = request.questions
      .filter((q) => q.requires?.key === key && given.has(q.key))
      .flatMap((q) => q.requires!.values);
    if (!chooser || !forms.length) continue;
    const chosen = given.get(key)?.value;
    if (!chosen || !forms.includes(chosen)) given.set(key, { q: chooser, value: forms[0], from: "" });
  }

  const inputs: Values = {};
  const settings: Values = {};
  for (const { q, value } of given.values()) {
    if (q.scope === "input") inputs[q.key] = value;
    else if (q.type === "ratio") [settings.ratioIdx, settings.ratioRef] = value.split(":");
    else settings[q.key] = value;
  }

  // Inputs that do not exist for the form chosen are dropped.
  const withDefaults: Values = {};
  for (const f of spec.fields) if (f.def !== undefined) withDefaults[f.key] = f.def;
  Object.assign(withDefaults, inputs);
  const visible = new Set(visibleCalcFields(spec, withDefaults, request.state.hypothesis).map((f) => f.key));
  for (const key of Object.keys(inputs)) {
    if (!visible.has(key)) {
      delete inputs[key];
      given.delete(key);
    }
  }
  // Sharing the significance level only arises with three or more groups.
  if (given.has("adjustArms") && !(parseNumber(settings.arms ?? request.state.common.arms ?? "2") > 2)) {
    delete settings.adjustArms;
    given.delete("adjustArms");
  }

  let state: CalcState = {
    ...request.state,
    common: { ...request.state.common, ...settings },
    inputs: { ...request.state.inputs, [request.state.method]: inputs },
  };

  // The calculator has the last word: a value it rejects is left out, and the
  // rest are tried again.
  const ctx = calcContextFor(plan);
  for (let round = 0; round < 10; round++) {
    const outcome = calculate(state, ctx);
    if (outcome.ok) break;
    const rejected = outcome.errors
      .map((e) => (e.field === "ratioIdx" || e.field === "ratioRef" ? "ratio" : e.field))
      .filter((key): key is string => !!key && given.has(key));
    if (!rejected.length) break;
    for (const key of new Set(rejected)) {
      state = unset(state, given.get(key)!.q, request.state);
      given.delete(key);
    }
  }

  // A choice of form is kept only with the number it was chosen for.
  for (const key of choosers) {
    const chosen = given.get(key);
    if (!chosen) continue;
    const used = request.questions.some(
      (q) => q.requires?.key === key && given.has(q.key) && q.requires.values.includes(chosen.value),
    );
    if (!used) {
      state = unset(state, chosen.q, request.state);
      given.delete(key);
    }
  }

  // Nor is it a number from the document, so it is not listed.
  const items: PaperCalcItem[] = request.questions
    .filter((q) => given.has(q.key) && !choosers.has(q.key))
    .map((q) => {
      const { value, from } = given.get(q.key)!;
      return { key: q.key, scope: q.scope, label: q.label, value, shown: shownValue(q, value), from };
    });
  return items.length ? { state, items } : null;
}

// ───────────────────────── what is still as the paper gave it ─────────────────────────

/** A stored value as text. What is stored is not always what the calculator wrote. */
const held = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");

/** The value the calculator now holds for something a paper supplied. */
export function currentCalcValue(calc: CalcState, item: Pick<PaperCalcItem, "key" | "scope">): string {
  if (item.scope === "input") return held(calc.inputs?.[calc.method]?.[item.key]);
  if (item.key === "ratio") return `${held(calc.common?.ratioIdx)}:${held(calc.common?.ratioRef)}`;
  return held(calc.common?.[item.key]);
}

/** The inputs and settings the calculator shows for a calculation as it stands. */
function inUse(calc: CalcState): Set<string> {
  const spec = methodSpec(calc.method);
  const values: Values = {};
  for (const f of spec.fields) if (f.def !== undefined) values[f.key] = f.def;
  for (const [key, value] of Object.entries(calc.inputs?.[calc.method] ?? {})) values[key] = held(value);
  return new Set([
    ...visibleCalcFields(spec, values, calc.hypothesis).map((f) => `input:${f.key}`),
    ...settingQuestions(spec, calc, { idx: "", ref: "" }, false).map((q) => `setting:${q.key}`),
  ]);
}

/**
 * The numbers from a paper that are still in the calculator as the paper gave
 * them. One the student has since changed is theirs, and is no longer listed;
 * nor is one for an input the calculation no longer has, since the student
 * chose another way to describe the effect.
 */
export function stillFromPaper(calc: CalcState | null, note: PaperCalcNote | undefined): PaperCalcItem[] {
  if (!calc || !note || !Array.isArray(note.items) || calc.method !== note.method) return [];
  let shown: Set<string>;
  try {
    shown = inUse(calc);
  } catch {
    return [];
  }
  return note.items.filter(
    (item) =>
      item &&
      typeof item.key === "string" &&
      typeof item.value === "string" &&
      shown.has(`${item.scope === "setting" ? "setting" : "input"}:${item.key}`) &&
      currentCalcValue(calc, item) === item.value,
  );
}

/**
 * Whether a calculation set up for a paper's study is the one the plan calls
 * for: the same method, the same aim, and clustering allowed for or not as the
 * design implies. The plan moves on while a paper is read — through the
 * paper's own answers, and through the student's work in the meantime.
 */
export function calcFitsPlan(plan: PlanData, calc: CalcState): boolean {
  if (isStepSkipped(plan, "sampleSize")) return false;
  const start = initialCalcState(plan);
  const clustered = (state: CalcState) => state.common.cluster === "yes";
  return (
    start.method === calc.method && start.hypothesis === calc.hypothesis && clustered(start) === clustered(calc)
  );
}
