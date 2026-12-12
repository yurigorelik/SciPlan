// Turns what the researcher typed into a sample size, a breakdown by group,
// and a sentence that can go straight into a protocol.
//
// One code path serves the browser (live results while typing), the server
// (plan text for the AI review) and the tests.

import { normInv } from "./distributions";
import {
  type Hypothesis,
  type MethodId,
  type MethodKind,
  type Values,
  methodSpec,
} from "./methods";
import * as P from "./power";
import type { Sides } from "./power";

// ───────────────────────────── state ─────────────────────────────

/** Everything the calculator stores with a plan. Values are kept as typed. */
export interface CalcState {
  method: MethodId;
  hypothesis: Hypothesis;
  /** Error rates, allocation, dropout and clustering — shared by all methods. */
  common: Values;
  /** Inputs of each method, kept separately so switching method loses nothing. */
  inputs: Partial<Record<MethodId, Values>>;
}

export const COMMON_DEFAULTS: Record<string, string> = {
  alpha: "0.05",
  power: "80",
  sides: "2",
  conf: "95",
  dropout: "0",
  ratioIdx: "1",
  ratioRef: "1",
  arms: "2",
  adjustArms: "no",
  cluster: "no",
  clusterSize: "",
  icc: "",
  clusterCv: "0",
};

export function defaultCalcState(method: MethodId = "twoMeans"): CalcState {
  return { method, hypothesis: "superiority", common: { ...COMMON_DEFAULTS }, inputs: {} };
}

/** Read a calculator state out of stored JSON, tolerating anything. */
export function asCalcState(value: unknown): CalcState | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<CalcState>;
  if (typeof v.method !== "string") return null;
  const spec = methodSpec(v.method as MethodId);
  const hypothesis = spec.hypotheses.includes(v.hypothesis as Hypothesis)
    ? (v.hypothesis as Hypothesis)
    : "superiority";
  return {
    method: spec.id,
    hypothesis,
    common: { ...COMMON_DEFAULTS, ...(v.common && typeof v.common === "object" ? v.common : {}) },
    inputs: v.inputs && typeof v.inputs === "object" ? { ...v.inputs } : {},
  };
}

/** Names of the two groups being compared, which depend on the study design. */
export interface GroupNames {
  /** The group of interest: intervention, exposed, cases. */
  idx: string;
  /** The comparison group: control, unexposed, controls. */
  ref: string;
}

export interface CalcContext {
  names?: GroupNames;
  /**
   * Whether the study is an intervention trial. Recruitment benchmarks from
   * randomized trials are only quoted when this is not false.
   */
  trial?: boolean;
  /** The sample is drawn from data that already exist, so nobody is "recruited". */
  existingData?: boolean;
  /** What one unit of the sample is when it is not a person, e.g. "regions". */
  unit?: string;
}

/** How the sample is spoken of: recruited prospectively, or taken from existing data. */
export interface SampleWording {
  /** Completes "Allowing for 10% …". */
  loss: string;
  /** Completes "450 participants …". */
  verb: string;
  /** "to recruit" / "needed", after a number. */
  each: string;
  /** Column and table heading. */
  total: string;
}

export function sampleWording(ctx: CalcContext = {}): SampleWording {
  return ctx.existingData
    ? { loss: "with missing or unusable data", verb: "will be needed", each: "needed", total: "Total needed" }
    : { loss: "dropout or loss to follow-up", verb: "will be recruited", each: "to recruit", total: "Total to recruit" };
}

export function groupNames(method: MethodId, ctx: CalcContext = {}): GroupNames {
  if (method === "caseControl") return { idx: "cases", ref: "controls" };
  return ctx.names ?? { idx: "intervention", ref: "control" };
}

// ───────────────────────────── results ─────────────────────────────

export interface GroupRow {
  label: string;
  /** Participants needed in the analysis. */
  analysed: number;
  /** Participants to recruit, after allowing for dropout. */
  recruit: number;
  clusters?: number;
}

export interface Derived {
  label: string;
  value: string;
  hint?: string;
}

export interface CalcError {
  field?: string;
  message: string;
}

export interface SensitivityTable {
  caption: string;
  columns: string[];
  rows: { label: string; cells: (number | null)[]; current: boolean }[];
}

export interface CalcSuccess {
  ok: true;
  method: MethodId;
  kind: MethodKind;
  groups: GroupRow[];
  totalAnalysed: number;
  totalRecruit: number;
  /** What is being counted: "participants", "pairs". */
  unit: string;
  /** Power actually achieved with the whole-number sample sizes. */
  achievedPower?: number;
  /** Events required (time-to-event designs). */
  events?: number;
  clusters?: number;
  /** Dropout allowance, as a proportion. */
  dropout: number;
  /** Sample-size justification, ready for a protocol. */
  statement: string;
  derived: Derived[];
  warnings: string[];
  test: string;
  sensitivity: SensitivityTable | null;
}

export interface CalcFailure {
  ok: false;
  /** True when the only problem is that required inputs are still empty. */
  incomplete: boolean;
  errors: CalcError[];
}

export type CalcOutcome = CalcSuccess | CalcFailure;

/** What a given, achievable sample size would deliver. */
export interface Assessment {
  /** Power to detect the planned effect (comparison methods). */
  power?: number;
  /** The smallest effect detectable at the planned power; null if none. */
  detectable?: string | null;
  /** Readable lines, the first being the headline. */
  lines: string[];
}

// ───────────────────────────── formatting ─────────────────────────────

export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

/** A number with sensible precision and no trailing zeros. */
export function fmt(x: number, decimals = 2): string {
  if (!Number.isFinite(x)) return "—";
  const abs = Math.abs(x);
  if (abs !== 0 && abs < 0.5 * 10 ** -decimals) return String(Number(x.toPrecision(2)));
  return x.toLocaleString("en-US", { maximumFractionDigits: decimals });
}

/** A proportion shown as a percentage. */
export function fmtPct(p: number, decimals = 1): string {
  return `${fmt(p * 100, decimals)}%`;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function plural(n: number, one: string, many = `${one}s`): string {
  return n === 1 ? one : many;
}

// ───────────────────────────── parsing ─────────────────────────────

/** Parse a typed number, accepting "12,5", "1,250", "40 %". */
export function parseNumber(raw: string): number {
  let s = raw.trim().replace(/\s+/g, "").replace(/%$/, "");
  if (s === "") return NaN;
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, "");
  else if (/^-?\d*,\d+$/.test(s)) s = s.replace(",", ".");
  if (!/^-?(\d+\.?\d*|\.\d+)(e-?\d+)?$/i.test(s)) return NaN;
  return Number(s);
}

interface Rule {
  gt?: number;
  ge?: number;
  lt?: number;
  le?: number;
  ne?: number;
  integer?: boolean;
}

class Reader {
  errors: CalcError[] = [];
  missing = 0;

  constructor(
    private values: Values,
    private defaults: Values = {},
  ) {}

  get failed(): boolean {
    return this.errors.length > 0;
  }

  text(key: string): string {
    const raw = this.values[key];
    const s = raw == null ? "" : String(raw).trim();
    return s !== "" ? s : (this.defaults[key] ?? "");
  }

  fail(field: string | undefined, message: string): void {
    this.errors.push({ field, message });
  }

  /** A required number. `name` completes the sentence "Enter …". */
  number(key: string, name: string, rule: Rule = {}, scale = 1): number {
    const s = this.text(key);
    if (s === "") {
      this.missing++;
      this.fail(key, `Enter ${name}.`);
      return NaN;
    }
    const x = parseNumber(s);
    if (!Number.isFinite(x)) {
      this.fail(key, `${cap(name)} must be a number.`);
      return NaN;
    }
    const bad = (why: string) => {
      this.fail(key, `${cap(name)} must be ${why}.`);
      return NaN;
    };
    if (rule.integer && !Number.isInteger(x)) return bad("a whole number");
    if (rule.gt !== undefined && !(x > rule.gt)) return bad(`greater than ${rule.gt}`);
    if (rule.ge !== undefined && !(x >= rule.ge)) return bad(`at least ${rule.ge}`);
    if (rule.lt !== undefined && !(x < rule.lt)) return bad(`less than ${rule.lt}`);
    if (rule.le !== undefined && !(x <= rule.le)) return bad(`at most ${rule.le}`);
    if (rule.ne !== undefined && x === rule.ne) return bad(`different from ${rule.ne}`);
    return x / scale;
  }

  /** A required percentage strictly between 0 and 100, returned as a proportion. */
  percent(key: string, name: string, rule: Rule = { gt: 0, lt: 100 }): number {
    return this.number(key, name, rule, 100);
  }

  /** An optional number; NaN-free: returns null when blank. */
  optional(key: string, name: string, rule: Rule = {}): number | null {
    if (this.text(key) === "") return null;
    const x = this.number(key, name, rule);
    return Number.isFinite(x) ? x : null;
  }
}

interface Common {
  alpha: number;
  power: number;
  sides: Sides;
  /** Significance level of each comparison, after any Bonferroni adjustment. */
  alphaEach: number;
  /** One-sided level used by non-inferiority, equivalence and exact tests. */
  alphaOne: number;
  /** e.g. "two-sided significance level of 0.05". */
  levelText: string;
  /** e.g. "one-sided significance level of 0.025". */
  levelOneText: string;
  hypothesis: Hypothesis;
  shareIdx: number;
  shareRef: number;
  arms: number;
  dropout: number;
  conf: number;
  cluster: { size: number; icc: number; cv: number; deff: number } | null;
}

function readCommon(state: CalcState): { c: Common; reader: Reader } {
  const spec = methodSpec(state.method);
  const r = new Reader(state.common, COMMON_DEFAULTS);
  const alpha = r.number("alpha", "the significance level", { gt: 0, lt: 0.5 });
  const power = r.number("power", "the power", { ge: 50, lt: 100 }, 100);
  const sides: Sides = r.text("sides") === "1" ? 1 : 2;
  const conf = r.number("conf", "the confidence level", { ge: 50, lt: 100 }, 100);
  const dropout = r.number("dropout", "the expected dropout", { ge: 0, le: 90 }, 100);

  let shareIdx = 1;
  let shareRef = 1;
  if (spec.ratio) {
    const a = r.number("ratioIdx", "the first part of the allocation ratio", { gt: 0 });
    const b = r.number("ratioRef", "the second part of the allocation ratio", { gt: 0 });
    if (Number.isFinite(a) && Number.isFinite(b)) {
      const m = Math.min(a, b);
      shareIdx = a / m;
      shareRef = b / m;
    }
  }

  let arms = 2;
  let comparisons = 1;
  if (spec.arms && state.hypothesis === "superiority") {
    arms = r.number("arms", "the number of groups", { ge: 2, le: 10, integer: true });
    if (!Number.isFinite(arms)) arms = 2;
    if (arms > 2 && r.text("adjustArms") === "yes") comparisons = arms - 1;
  }

  let cluster: Common["cluster"] = null;
  if (spec.cluster && r.text("cluster") === "yes") {
    const size = r.number("clusterSize", "the average number of participants per cluster", { ge: 1 });
    const icc = r.number("icc", "the intracluster correlation (ICC)", { ge: 0, le: 1 });
    const cv = r.number("clusterCv", "the variation in cluster size", { ge: 0, le: 3 });
    if (Number.isFinite(size) && Number.isFinite(icc) && Number.isFinite(cv)) {
      cluster = { size, icc, cv, deff: P.designEffect(size, icc, cv) };
    }
  }

  const alphaEach = alpha / comparisons;
  const alphaOne = alphaEach / sides;
  const adj =
    comparisons > 1
      ? ` (${fmt(alpha, 4)} divided between the ${comparisons} comparisons with the control group, Bonferroni)`
      : "";
  const c: Common = {
    alpha,
    power,
    sides,
    alphaEach,
    alphaOne,
    levelText: `${sides === 2 ? "two-sided" : "one-sided"} significance level of ${fmt(alphaEach, 4)}${adj}`,
    levelOneText: `one-sided significance level of ${fmt(alphaOne, 4)}`,
    hypothesis: spec.hypotheses.includes(state.hypothesis) ? state.hypothesis : "superiority",
    shareIdx,
    shareRef,
    arms,
    dropout,
    conf,
    cluster,
  };
  return { c, reader: r };
}

// ───────────────────────── comparison plans ─────────────────────────

/** A comparison whose power can be evaluated at any sample size. */
interface Plan {
  labels: string[];
  /** Relative group sizes; the smallest is 1. */
  shares: number[];
  unit: string;
  /** Power for the given group sizes (independent participants). */
  power: (sizes: number[]) => number;
  /** Exact designs that cannot be found by a monotone search. */
  exact?: (target: number) => number[] | null;
  /** The opening sentence: what the study is powered to do. */
  lead: (power: string) => string;
  /** Replaces the standard "This requires …" sentence. */
  sizeSentence?: (sizes: number[]) => string;
  /** Several interchangeable groups of equal size (ANOVA). */
  equalGroups?: boolean;
  test: string;
  derived: (sizes: number[]) => Derived[];
  warnings: (sizes: number[]) => string[];
  events?: (sizes: number[]) => number;
  /** The quantity that can be traded against sample size. */
  effect: Effect | null;
}

interface Effect {
  /** Current value, on a scale where larger is easier to detect. */
  value: number;
  max: number;
  rebuild: (e: number) => Plan | null;
  describe: (e: number) => string;
}

const first = (n: number[]) => n[0];
const last = (n: number[]) => n[n.length - 1];

function armLayout(c: Common, g: GroupNames): { labels: string[]; shares: number[] } {
  if (c.arms <= 2) {
    return { labels: [cap(g.idx), cap(g.ref)], shares: [c.shareIdx, c.shareRef] };
  }
  const labels: string[] = [];
  const shares: number[] = [];
  for (let i = 1; i < c.arms; i++) {
    labels.push(`${cap(g.idx)} ${i}`);
    shares.push(c.shareIdx);
  }
  labels.push(cap(g.ref));
  shares.push(c.shareRef);
  return { labels, shares };
}

function cohenLabel(d: number, small: number, medium: number, large: number): string {
  const a = Math.abs(d);
  if (a < small) return "very small by Cohen's benchmarks";
  if (a < medium) return "small by Cohen's benchmarks";
  if (a < large) return "medium by Cohen's benchmarks";
  return "large by Cohen's benchmarks";
}

const NO_WARNINGS = () => [] as string[];

function planTwoMeans(r: Reader, c: Common, g: GroupNames): Plan | null {
  const layout = armLayout(c, g);
  const base = { ...layout, unit: "participants", test: "Two-sample t-test" };
  if (c.hypothesis === "superiority") {
    const diff = Math.abs(r.number("diff", "the difference worth detecting", { ne: 0 }));
    const sd = r.number("sd", "the standard deviation", { gt: 0 });
    if (r.failed) return null;
    const build = (d: number): Plan => ({
      ...base,
      power: (n) => P.powerTwoMeans(last(n), first(n), d, sd, c.alphaEach, c.sides),
      lead: (pw) =>
        `The study is designed to have ${pw} power to detect a difference in means of ${fmt(d)} between the ${g.idx} and ${g.ref} groups (standard deviation ${fmt(sd)}; standardized difference d = ${fmt(d / sd)}), using a two-sample t-test at a ${c.levelText}.`,
      derived: () => [
        {
          label: "Standardized difference (Cohen's d)",
          value: fmt(d / sd),
          hint: cohenLabel(d / sd, 0.2, 0.5, 0.8),
        },
      ],
      warnings: () =>
        d / sd > 1.5
          ? [
              `A standardized difference of ${fmt(d / sd)} is very large. Check the difference and the SD: effects this big are unusual in clinical research, and an overestimate leaves the study underpowered.`,
            ]
          : [],
      effect: {
        value: d,
        max: 20 * sd,
        rebuild: build,
        describe: (e) => `a difference in means of ${fmt(e)} (d = ${fmt(e / sd)})`,
      },
    });
    return build(diff);
  }

  const margin = r.number("margin", "the margin", { gt: 0 });
  const trueDiff = r.number("trueDiff", "the expected true difference");
  const sd = r.number("sd", "the standard deviation", { gt: 0 });
  if (r.failed) return null;

  if (c.hypothesis === "noninferiority") {
    if (!(margin + trueDiff > 0)) {
      r.fail("trueDiff", "The expected difference is already worse than the margin, so non-inferiority could not be shown.");
      return null;
    }
    const build = (m: number): Plan | null =>
      m + trueDiff > 0
        ? {
            ...base,
            test: "One-sided two-sample t-test against the non-inferiority margin",
            power: (n) =>
              P.powerTwoMeansNonInferiority(last(n), first(n), m + trueDiff, sd, c.alphaOne),
            lead: (pw) =>
              `The study is designed to have ${pw} power to show that the ${g.idx} group is not worse than the ${g.ref} group by more than ${fmt(m)} (the non-inferiority margin), assuming a standard deviation of ${fmt(sd)} and a true difference of ${fmt(trueDiff)}, using a one-sided t-test at a ${c.levelOneText.replace("one-sided ", "")}.`,
            derived: () => [
              { label: "Margin in SD units", value: fmt(m / sd) },
              {
                label: "Confidence interval used",
                value: `${fmt((1 - 2 * c.alphaOne) * 100, 1)}% two-sided`,
                hint: "non-inferiority is shown when it excludes the margin",
              },
            ],
            warnings: NO_WARNINGS,
            effect: {
              value: m,
              max: 20 * sd + Math.abs(trueDiff),
              rebuild: build,
              describe: (e) => `a non-inferiority margin of ${fmt(e)}`,
            },
          }
        : null;
    return build(margin);
  }

  if (!(Math.abs(trueDiff) < margin)) {
    r.fail("trueDiff", "The expected difference must be smaller than the equivalence margin.");
    return null;
  }
  const build = (m: number): Plan | null =>
    Math.abs(trueDiff) < m
      ? {
          ...base,
          test: "Two one-sided t-tests (TOST)",
          power: (n) =>
            P.powerTwoMeansEquivalence(last(n), first(n), m, trueDiff, sd, c.alphaOne),
          lead: (pw) =>
            `The study is designed to have ${pw} power to show that the means of the ${g.idx} and ${g.ref} groups differ by less than ${fmt(m)} in either direction (the equivalence margin), assuming a standard deviation of ${fmt(sd)} and a true difference of ${fmt(trueDiff)}, using two one-sided t-tests, each at a significance level of ${fmt(c.alphaOne, 4)}.`,
          derived: () => [
            { label: "Margin in SD units", value: fmt(m / sd) },
            {
              label: "Confidence interval used",
              value: `${fmt((1 - 2 * c.alphaOne) * 100, 1)}% two-sided`,
              hint: "equivalence is shown when it lies wholly inside ±margin",
            },
          ],
          warnings: NO_WARNINGS,
          effect: {
            value: m,
            max: 20 * sd + Math.abs(trueDiff),
            rebuild: build,
            describe: (e) => `an equivalence margin of ±${fmt(e)}`,
          },
        }
      : null;
  return build(margin);
}

/** Smallest expected count of events or non-events in any group. */
function smallestCell(n: number[], p: number[]): number {
  let m = Infinity;
  for (let i = 0; i < n.length; i++) m = Math.min(m, n[i] * p[i], n[i] * (1 - p[i]));
  return m;
}

function riskSummary(pIdx: number, pRef: number): Derived[] {
  const rd = pIdx - pRef;
  const out: Derived[] = [
    { label: "Absolute difference", value: `${fmt(rd * 100, 1)} percentage points` },
    { label: "Relative risk", value: fmt(pIdx / pRef) },
    { label: "Odds ratio", value: fmt((pIdx / (1 - pIdx)) / (pRef / (1 - pRef))) },
  ];
  if (rd !== 0) {
    out.push({
      label: "One extra or prevented outcome per",
      value: `${fmtInt(Math.ceil(1 / Math.abs(rd) - 1e-9))} people`,
      hint: "the number needed to treat (or harm)",
    });
  }
  return out;
}

function planTwoProportions(r: Reader, c: Common, g: GroupNames): Plan | null {
  const layout = armLayout(c, g);
  const pRef = r.percent("pRef", `the percentage with the outcome in the ${g.ref} group`);

  if (c.hypothesis === "superiority") {
    const mode = r.text("effectAs") || "percent";
    let pIdx = NaN;
    if (mode === "rr") {
      const rr = r.number("rr", "the relative risk", { gt: 0, ne: 1 });
      pIdx = rr * pRef;
      if (Number.isFinite(pIdx) && pIdx >= 1) {
        r.fail("rr", `A relative risk of ${fmt(rr)} would put the ${g.idx} group above 100%.`);
      }
    } else if (mode === "or") {
      const or = r.number("or", "the odds ratio", { gt: 0, ne: 1 });
      pIdx = P.exposureInCases(pRef, or);
    } else {
      pIdx = r.percent("pIdx", `the percentage with the outcome in the ${g.idx} group`);
      if (Number.isFinite(pIdx) && Number.isFinite(pRef) && pIdx === pRef) {
        r.fail("pIdx", "The two percentages are the same, so there is no difference to detect.");
      }
    }
    const continuity = r.text("continuity") === "yes";
    if (r.failed) return null;
    const up = pIdx > pRef;
    const build = (delta: number): Plan | null => {
      const p = up ? pRef + delta : pRef - delta;
      if (!(p > 0 && p < 1)) return null;
      return {
        ...layout,
        unit: "participants",
        test: continuity ? "Fisher's exact test" : "Chi-squared test",
        power: (n) =>
          P.powerTwoProportions(last(n), first(n), pRef, p, c.alphaEach, c.sides, continuity),
        lead: (pw) =>
          `The study is designed to have ${pw} power to detect a difference between ${fmtPct(p)} with the outcome in the ${g.idx} group and ${fmtPct(pRef)} in the ${g.ref} group (relative risk ${fmt(p / pRef)}), using a ${continuity ? "continuity-corrected chi-squared test (appropriate for Fisher's exact test)" : "chi-squared test"} at a ${c.levelText}.`,
        derived: () => riskSummary(p, pRef),
        warnings: (n) =>
          smallestCell([first(n), last(n)], [p, pRef]) < 5
            ? [
                "Fewer than 5 participants are expected with (or without) the outcome in one group. Plan Fisher's exact test and use the continuity-corrected sample size.",
              ]
            : [],
        effect: {
          value: delta,
          max: (up ? 1 - pRef : pRef) - 1e-6,
          rebuild: build,
          describe: (e) =>
            `${fmtPct(up ? pRef + e : pRef - e)} versus ${fmtPct(pRef)} (a difference of ${fmt(e * 100, 1)} percentage points)`,
        },
      };
    };
    return build(Math.abs(pIdx - pRef));
  }

  const pIdxRaw = r.text("pIdx") === "" ? pRef : r.percent("pIdx", `the percentage expected in the ${g.idx} group`);
  const margin = r.number("margin", "the margin", { gt: 0, lt: 100 }, 100);
  if (r.failed) return null;
  const pIdx = pIdxRaw;

  if (c.hypothesis === "noninferiority") {
    const good = r.text("outcomeIs") !== "bad";
    const favour = good ? pIdx - pRef : pRef - pIdx;
    if (!(margin + favour > 0)) {
      r.fail("pIdx", "The expected difference is already worse than the margin, so non-inferiority could not be shown.");
      return null;
    }
    const build = (m: number): Plan | null =>
      m + favour > 0
        ? {
            ...layout,
            unit: "participants",
            test: "One-sided test of the risk difference against the non-inferiority margin",
            power: (n) =>
              P.powerTwoProportionsNonInferiority(last(n), first(n), pRef, pIdx, m + favour, c.alphaOne),
            lead: (pw) =>
              `The study is designed to have ${pw} power to show that the percentage with the outcome in the ${g.idx} group is no more than ${fmt(m * 100, 1)} percentage points ${good ? "lower" : "higher"} than in the ${g.ref} group (the non-inferiority margin), assuming true percentages of ${fmtPct(pIdx)} and ${fmtPct(pRef)}, using a one-sided test of the difference in proportions at a significance level of ${fmt(c.alphaOne, 4)}.`,
            derived: () => [
              {
                label: "Confidence interval used",
                value: `${fmt((1 - 2 * c.alphaOne) * 100, 1)}% two-sided`,
                hint: "non-inferiority is shown when it excludes the margin",
              },
            ],
            warnings: NO_WARNINGS,
            effect: {
              value: m,
              max: 0.999,
              rebuild: build,
              describe: (e) => `a non-inferiority margin of ${fmt(e * 100, 1)} percentage points`,
            },
          }
        : null;
    return build(margin);
  }

  if (!(Math.abs(pIdx - pRef) < margin)) {
    r.fail("pIdx", "The expected difference must be smaller than the equivalence margin.");
    return null;
  }
  const build = (m: number): Plan | null =>
    Math.abs(pIdx - pRef) < m
      ? {
          ...layout,
          unit: "participants",
          test: "Two one-sided tests (TOST) of the risk difference",
          power: (n) =>
            P.powerTwoProportionsEquivalence(last(n), first(n), pRef, pIdx, m, c.alphaOne),
          lead: (pw) =>
            `The study is designed to have ${pw} power to show that the percentages with the outcome in the ${g.idx} and ${g.ref} groups differ by less than ${fmt(m * 100, 1)} percentage points in either direction (the equivalence margin), assuming true percentages of ${fmtPct(pIdx)} and ${fmtPct(pRef)}, using two one-sided tests, each at a significance level of ${fmt(c.alphaOne, 4)}.`,
          derived: () => [
            {
              label: "Confidence interval used",
              value: `${fmt((1 - 2 * c.alphaOne) * 100, 1)}% two-sided`,
              hint: "equivalence is shown when it lies wholly inside ±margin",
            },
          ],
          warnings: NO_WARNINGS,
          effect: {
            value: m,
            max: 0.999,
            rebuild: build,
            describe: (e) => `an equivalence margin of ±${fmt(e * 100, 1)} percentage points`,
          },
        }
      : null;
  return build(margin);
}

function planCaseControl(r: Reader, c: Common): Plan | null {
  const pRef = r.percent("pRef", "the percentage of controls who are exposed");
  const or = r.number("or", "the odds ratio", { gt: 0, ne: 1 });
  const continuity = r.text("continuity") === "yes";
  if (r.failed) return null;
  const sign = or > 1 ? 1 : -1;
  const build = (logOr: number): Plan => {
    const o = Math.exp(sign * logOr);
    const pIdx = P.exposureInCases(pRef, o);
    return {
      labels: ["Cases", "Controls"],
      shares: [c.shareIdx, c.shareRef],
      unit: "participants",
      test: continuity ? "Fisher's exact test" : "Chi-squared test / unconditional logistic regression",
      power: (n) =>
        P.powerTwoProportions(last(n), first(n), pRef, pIdx, c.alphaEach, c.sides, continuity),
      lead: (pw) =>
        `The study is designed to have ${pw} power to detect an odds ratio of ${fmt(o)} for the exposure, assuming that ${fmtPct(pRef)} of controls are exposed (implying ${fmtPct(pIdx)} of cases), using a ${continuity ? "continuity-corrected chi-squared test" : "chi-squared test"} at a ${c.levelText}.`,
      sizeSentence: (n) =>
        `This requires ${fmtInt(first(n))} cases and ${fmtInt(last(n))} controls (${fmtInt(first(n) + last(n))} participants in total).`,
      derived: () => [
        { label: "Cases exposed (implied)", value: fmtPct(pIdx) },
        { label: "Controls exposed", value: fmtPct(pRef) },
      ],
      warnings: (n) => {
        const w: string[] = [];
        if (smallestCell([first(n), last(n)], [pIdx, pRef]) < 5) {
          w.push("Fewer than 5 exposed (or unexposed) participants are expected in one group. Plan an exact test and use the continuity-corrected sample size.");
        }
        if (c.shareRef / c.shareIdx > 4) {
          w.push("Beyond about four controls per case, extra controls add very little power.");
        }
        return w;
      },
      effect: {
        value: logOr,
        max: Math.log(1000),
        rebuild: build,
        describe: (e) => `an odds ratio of ${fmt(Math.exp(sign * e))}`,
      },
    };
  };
  return build(Math.abs(Math.log(or)));
}

function planTimeToEvent(r: Reader, c: Common, g: GroupNames): Plan | null {
  const ni = c.hypothesis === "noninferiority";
  let hr = NaN;
  let hrMargin = NaN;
  let hrTrue = NaN;
  if (ni) {
    hrMargin = r.number("hrMargin", "the non-inferiority margin", { gt: 1 });
    hrTrue = r.number("hrTrue", "the expected true hazard ratio", { gt: 0 });
    if (Number.isFinite(hrMargin) && Number.isFinite(hrTrue) && !(hrTrue < hrMargin)) {
      r.fail("hrTrue", "The expected hazard ratio must be below the non-inferiority margin.");
    }
  } else {
    hr = r.number("hr", "the hazard ratio", { gt: 0, ne: 1 });
  }
  const byMedian = r.text("eventInput") === "median";
  let pEventRef = NaN;
  let hazardRef = NaN;
  let accrual = 0;
  let followUp = 0;
  if (byMedian) {
    const median = r.number("medianRef", `the median time to the event in the ${g.ref} group`, { gt: 0 });
    accrual = r.number("accrual", "the recruitment period", { ge: 0 });
    followUp = r.number("followUp", "the further follow-up", { ge: 0 });
    hazardRef = Math.LN2 / median;
    if (Number.isFinite(accrual) && Number.isFinite(followUp) && !(accrual + followUp > 0)) {
      r.fail("followUp", "Recruitment and follow-up cannot both be zero.");
    }
  } else {
    pEventRef = r.percent("pEventRef", `the percentage of the ${g.ref} group expected to have the event`);
  }
  if (r.failed) return null;

  /** Probability of an event in each group, for a true hazard ratio. */
  const eventProbabilities = (trueHr: number): { ref: number; idx: number } =>
    byMedian
      ? {
          ref: P.eventProbabilityExponential(hazardRef, accrual, followUp),
          idx: P.eventProbabilityExponential(hazardRef * trueHr, accrual, followUp),
        }
      : { ref: pEventRef, idx: 1 - Math.pow(1 - pEventRef, trueHr) };

  const shareOf = (n: number[]) => first(n) / (first(n) + last(n));
  const basisText = (p: { ref: number; idx: number }) =>
    byMedian
      ? `a median time to the event of ${fmt(Math.LN2 / hazardRef)} in the ${g.ref} group, recruitment over ${fmt(accrual)} and a further ${fmt(followUp)} of follow-up (so that about ${fmtPct(p.ref)} of the ${g.ref} group and ${fmtPct(p.idx)} of the ${g.idx} group have an event)`
      : `that ${fmtPct(p.ref)} of the ${g.ref} group and ${fmtPct(p.idx)} of the ${g.idx} group have an event during the study`;

  const make = (
    trueHr: number,
    logDistance: number,
    lead: Plan["lead"],
    effect: Effect,
    test: string,
    alpha: number,
    sides: Sides,
  ): Plan => {
    const p = eventProbabilities(trueHr);
    const pi = c.shareIdx / (c.shareIdx + c.shareRef);
    // Events come in whole numbers: the requirement is rounded up, and the
    // sample is sized to be expected to deliver at least that many.
    const wholeEvents = (power: number) => Math.ceil(P.eventsLogRank(pi, logDistance, alpha, sides, power) - 1e-9);
    const eventsNeeded = wholeEvents(c.power);
    const expected = (n: number[]) => first(n) * p.idx + last(n) * p.ref;
    return {
      labels: [cap(g.idx), cap(g.ref)],
      shares: [c.shareIdx, c.shareRef],
      unit: "participants",
      test,
      power: (n) => P.powerLogRank(expected(n), shareOf(n), logDistance, alpha, sides),
      exact: (target) => {
        const units = wholeEvents(target) / (c.shareIdx * p.idx + c.shareRef * p.ref);
        if (!Number.isFinite(units) || units > MAX_UNITS) return null;
        return [Math.ceil(c.shareIdx * units - 1e-9), Math.ceil(c.shareRef * units - 1e-9)];
      },
      lead,
      sizeSentence: (n) =>
        `This requires ${fmtInt(eventsNeeded)} events in total (Schoenfeld's formula). Assuming ${basisText(p)}, ${fmtInt(first(n))} participants are needed in the ${g.idx} group and ${fmtInt(last(n))} in the ${g.ref} group (${fmtInt(first(n) + last(n))} in total).`,
      derived: (n) => [
        { label: "Events required", value: fmtInt(eventsNeeded), hint: "the analysis is driven by events, not by participants" },
        { label: `${cap(g.ref)} group with an event`, value: fmtPct(p.ref) },
        { label: `${cap(g.idx)} group with an event`, value: fmtPct(p.idx) },
        { label: "Events expected at this sample size", value: fmtInt(Math.floor(expected(n) + 1e-9)) },
      ],
      warnings: () =>
        (p.ref + p.idx) / 2 < 0.1
          ? ["Fewer than 10% of participants are expected to have an event, so the study must be very large. A longer follow-up or a higher-risk population would reduce it."]
          : [],
      events: () => eventsNeeded,
      effect,
    };
  };

  if (ni) {
    const build = (logDistance: number): Plan => {
      const m = hrTrue * Math.exp(logDistance);
      return make(
        hrTrue,
        logDistance,
        (pw) =>
          `The study is designed to have ${pw} power to show that the hazard ratio (${g.idx} versus ${g.ref}) is below the non-inferiority margin of ${fmt(m)}, assuming a true hazard ratio of ${fmt(hrTrue)}, using a one-sided test at a significance level of ${fmt(c.alphaOne, 4)}.`,
        {
          value: logDistance,
          max: Math.log(100),
          rebuild: build,
          describe: (e) => `a non-inferiority margin of hazard ratio ${fmt(hrTrue * Math.exp(e))}`,
        },
        "Cox regression: upper confidence limit of the hazard ratio against the margin",
        c.alphaOne,
        1,
      );
    };
    return build(Math.log(hrMargin) - Math.log(hrTrue));
  }

  const sign = hr < 1 ? -1 : 1;
  const build = (logHr: number): Plan => {
    const h = Math.exp(sign * logHr);
    return make(
      h,
      logHr,
      (pw) =>
        `The study is designed to have ${pw} power to detect a hazard ratio of ${fmt(h)} (${g.idx} versus ${g.ref}), using a log-rank test at a ${c.levelText}.`,
      {
        value: logHr,
        max: Math.log(100),
        rebuild: build,
        describe: (e) => `a hazard ratio of ${fmt(Math.exp(sign * e))}`,
      },
      "Log-rank test / Cox proportional-hazards regression",
      c.alphaEach,
      c.sides,
    );
  };
  return build(Math.abs(Math.log(hr)));
}

function planTwoRates(r: Reader, c: Common, g: GroupNames): Plan | null {
  const rateRef = r.number("rateRef", `the event rate in the ${g.ref} group`, { gt: 0 });
  const ratio = r.number("rateRatio", "the rate ratio", { gt: 0, ne: 1 });
  const time = r.number("time", "the average follow-up per participant", { gt: 0 });
  const dispersion = r.number("dispersion", "the over-dispersion", { ge: 0 });
  if (r.failed) return null;
  const sign = ratio < 1 ? -1 : 1;
  const model = dispersion > 0 ? "negative binomial regression" : "Poisson regression";
  const build = (logRatio: number): Plan => {
    const rr = Math.exp(sign * logRatio);
    const rateIdx = rateRef * rr;
    return {
      labels: [cap(g.idx), cap(g.ref)],
      shares: [c.shareIdx, c.shareRef],
      unit: "participants",
      test: cap(model),
      power: (n) =>
        P.powerTwoRates(last(n), first(n), rateRef, rateIdx, time, dispersion, c.alphaEach, c.sides),
      lead: (pw) =>
        `The study is designed to have ${pw} power to detect a rate ratio of ${fmt(rr)} (${fmt(rateIdx, 3)} versus ${fmt(rateRef, 3)} events per participant per unit of time in the ${g.idx} and ${g.ref} groups), with an average follow-up of ${fmt(time)} per participant${dispersion > 0 ? ` and a negative binomial dispersion of ${fmt(dispersion)}` : ""}, using ${model} at a ${c.levelText}.`,
      derived: (n) => [
        { label: `Rate in the ${g.idx} group`, value: fmt(rateIdx, 3) },
        {
          label: "Events expected at this sample size",
          value: fmtInt(first(n) * rateIdx * time + last(n) * rateRef * time),
        },
      ],
      warnings: NO_WARNINGS,
      effect: {
        value: logRatio,
        max: Math.log(100),
        rebuild: build,
        describe: (e) => `a rate ratio of ${fmt(Math.exp(sign * e))}`,
      },
    };
  };
  return build(Math.abs(Math.log(ratio)));
}

function planAnova(r: Reader, c: Common): Plan | null {
  let k = NaN;
  let f = NaN;
  let how = "";
  if ((r.text("effectInput") || "means") === "f") {
    k = r.number("groups", "the number of groups", { ge: 2, le: 20, integer: true });
    f = r.number("f", "the effect size f", { gt: 0 });
    how = "";
  } else {
    const raw = r.text("means");
    const sd = r.number("sd", "the standard deviation", { gt: 0 });
    if (raw === "") {
      r.missing++;
      r.fail("means", "Enter the expected mean in each group.");
    } else {
      // Semicolons allow decimal commas ("5,5; 6,5"); otherwise commas or spaces separate.
      const parts = raw.includes(";") ? raw.split(";") : raw.split(/[\s,]+/);
      const means = parts.map((x) => x.trim()).filter(Boolean).map(parseNumber);
      if (means.some((m) => !Number.isFinite(m))) {
        r.fail("means", "The expected means must be numbers separated by commas, for example 50, 55, 60.");
      } else if (means.length < 2) {
        r.fail("means", "Enter one expected mean for each group (at least two).");
      } else if (means.length > 20) {
        r.fail("means", "At most 20 groups are supported.");
      } else {
        k = means.length;
        f = P.cohenF(means, sd);
        how = ` (expected means ${means.map((m) => fmt(m)).join(", ")}; standard deviation ${fmt(sd)})`;
        if (Number.isFinite(f) && !(f > 0)) {
          r.fail("means", "The expected means are all the same, so there is no difference to detect.");
        }
      }
    }
  }
  if (r.failed) return null;
  const labels = Array.from({ length: k }, (_, i) => `Group ${i + 1}`);
  const build = (e: number): Plan => ({
    labels,
    shares: labels.map(() => 1),
    equalGroups: true,
    unit: "participants",
    test: "One-way analysis of variance (ANOVA)",
    power: (n) => P.powerAnova(first(n), k, e, c.alpha),
    lead: (pw) =>
      `The study is designed to have ${pw} power to detect differences between the ${k} groups corresponding to an effect size of f = ${fmt(e, 3)}${e === f ? how : ""}, using one-way analysis of variance at a significance level of ${fmt(c.alpha, 4)}.`,
    derived: () => [
      { label: "Effect size (Cohen's f)", value: fmt(e, 3), hint: cohenLabel(e, 0.1, 0.25, 0.4) },
    ],
    warnings: () =>
      k === 2 ? ["With two groups this is the same as comparing two means; that method also handles unequal group sizes."] : [],
    effect: {
      value: e,
      max: 10,
      rebuild: build,
      describe: (x) => `an effect size of f = ${fmt(x, 3)}`,
    },
  });
  return build(f);
}

function planPairedMeans(r: Reader, c: Common): Plan | null {
  const diff = Math.abs(r.number("diff", "the change worth detecting", { ne: 0 }));
  let sdDiff = NaN;
  let how = "";
  if (r.text("sdInput") === "sdCorr") {
    const sd = r.number("sd", "the standard deviation of the outcome", { gt: 0 });
    const corr = r.number("corr", "the correlation between the two measurements", { gt: -1, lt: 1 });
    sdDiff = sd * Math.sqrt(2 * (1 - corr));
    how = `, from an outcome standard deviation of ${fmt(sd)} and a correlation of ${fmt(corr)} between the two measurements`;
  } else {
    sdDiff = r.number("sdDiff", "the standard deviation of the changes", { gt: 0 });
  }
  if (r.failed) return null;
  const build = (d: number): Plan => ({
    labels: ["Participants"],
    shares: [1],
    unit: "participants, each measured twice",
    test: "Paired t-test",
    power: (n) => P.powerOneMean(first(n), d, sdDiff, c.alphaEach, c.sides),
    lead: (pw) =>
      `The study is designed to have ${pw} power to detect a mean within-person change of ${fmt(d)} (standard deviation of the changes ${fmt(sdDiff)}${how}), using a paired t-test at a ${c.levelText}.`,
    derived: () => [
      { label: "SD of the changes", value: fmt(sdDiff) },
      { label: "Standardized change", value: fmt(d / sdDiff), hint: cohenLabel(d / sdDiff, 0.2, 0.5, 0.8) },
    ],
    warnings: NO_WARNINGS,
    effect: {
      value: d,
      max: 20 * sdDiff,
      rebuild: build,
      describe: (e) => `a mean change of ${fmt(e)}`,
    },
  });
  return build(diff);
}

function planPairedProportions(r: Reader, c: Common): Plan | null {
  const p1 = r.percent("p1", "the percentage positive in the first condition");
  const p2 = r.percent("p2", "the percentage positive in the second condition");
  const corr = r.number("corr", "the correlation between the paired results", { ge: -1, le: 1 });
  if (!r.failed && p1 === p2) r.fail("p2", "The two percentages are the same, so there is no change to detect.");
  if (r.failed) return null;
  const up = p2 > p1;
  const build = (delta: number): Plan | null => {
    const q = up ? p1 + delta : p1 - delta;
    if (!(q > 0 && q < 1)) return null;
    const d = P.discordantPairs(p1, q, corr);
    return {
      labels: ["Pairs"],
      shares: [1],
      unit: "pairs",
      test: "McNemar's test",
      power: (n) => P.powerPairedProportions(first(n), d.p10, d.p01, c.alphaEach, c.sides),
      lead: (pw) =>
        `The study is designed to have ${pw} power to detect a difference between ${fmtPct(p1)} and ${fmtPct(q)} positive in paired observations (${fmtPct(d.p10 + d.p01)} of pairs expected to disagree; correlation between paired results ${fmt(corr)}), using McNemar's test at a ${c.levelText}.`,
      derived: () => [
        { label: "Pairs expected to disagree", value: fmtPct(d.p10 + d.p01), hint: "only these pairs carry information" },
        { label: "Matched odds ratio", value: d.p01 > 0 ? fmt(d.p10 / d.p01) : "—" },
      ],
      warnings: NO_WARNINGS,
      effect: {
        value: delta,
        max: (up ? 1 - p1 : p1) - 1e-6,
        rebuild: build,
        describe: (e) => `${fmtPct(up ? p1 + e : p1 - e)} versus ${fmtPct(p1)}`,
      },
    };
  };
  return build(Math.abs(p2 - p1));
}

function planOneMean(r: Reader, c: Common): Plan | null {
  const diff = Math.abs(r.number("diff", "the difference worth detecting", { ne: 0 }));
  const sd = r.number("sd", "the standard deviation", { gt: 0 });
  if (r.failed) return null;
  const build = (d: number): Plan => ({
    labels: ["Participants"],
    shares: [1],
    unit: "participants",
    test: "One-sample t-test",
    power: (n) => P.powerOneMean(first(n), d, sd, c.alphaEach, c.sides),
    lead: (pw) =>
      `The study is designed to have ${pw} power to detect a difference of ${fmt(d)} between the group mean and the reference value (standard deviation ${fmt(sd)}), using a one-sample t-test at a ${c.levelText}.`,
    derived: () => [
      { label: "Standardized difference", value: fmt(d / sd), hint: cohenLabel(d / sd, 0.2, 0.5, 0.8) },
    ],
    warnings: NO_WARNINGS,
    effect: { value: d, max: 20 * sd, rebuild: build, describe: (e) => `a difference of ${fmt(e)}` },
  });
  return build(diff);
}

function planOneProportion(r: Reader, c: Common): Plan | null {
  const p0 = r.percent("p0", "the benchmark rate");
  const p1 = r.percent("p1", "the rate you hope for");
  if (!r.failed && p0 === p1) r.fail("p1", "The two rates are the same, so there is nothing to detect.");
  if (r.failed) return null;
  const up = p1 > p0;
  const at = (n: number, p: number) => P.exactBinomialAt(Math.max(1, Math.floor(n)), p0, p, c.alphaOne);
  const build = (delta: number): Plan | null => {
    const p = up ? p0 + delta : p0 - delta;
    if (!(p > 0 && p < 1)) return null;
    return {
      labels: ["Participants"],
      shares: [1],
      unit: "participants",
      test: "Exact binomial test",
      power: (n) => at(first(n), p).power,
      exact: (target) => {
        const d = P.exactBinomialDesign(p0, p, c.alphaOne, target);
        if (d) return [d.n];
        const approx = P.nOneProportionApprox(p0, p, c.alphaOne, target);
        return Number.isFinite(approx) && approx < 1e9 ? [Math.ceil(approx)] : null;
      },
      lead: (pw) =>
        `The study is designed to have ${pw} power to distinguish a rate of ${fmtPct(p)} from the benchmark of ${fmtPct(p0)}, using an exact binomial test at a ${c.levelOneText} (single-stage design of A'Hern).`,
      sizeSentence: (n) => {
        const d = at(first(n), p);
        const rule =
          d.direction === "atLeast"
            ? `${fmtInt(d.r)} or more of the ${fmtInt(d.n)} participants have the outcome`
            : `${fmtInt(d.r)} or fewer of the ${fmtInt(d.n)} participants have the outcome`;
        return `This requires ${fmtInt(d.n)} participants. The benchmark will be rejected if ${rule} (actual significance level ${fmt(d.alpha, 3)}, actual power ${fmtPct(d.power)}).`;
      },
      derived: (n) => {
        const d = at(first(n), p);
        return [
          {
            label: "Decision rule",
            value: `${d.direction === "atLeast" ? "≥" : "≤"} ${fmtInt(d.r)} of ${fmtInt(d.n)}`,
            hint: "outcomes needed to reject the benchmark",
          },
          { label: "Actual significance level", value: fmt(d.alpha, 3) },
        ];
      },
      warnings: (n) =>
        first(n) > 5000
          ? ["This is too large for the exact search, so a normal approximation was used."]
          : [],
      effect: {
        value: delta,
        max: (up ? 1 - p0 : p0) - 1e-6,
        rebuild: build,
        describe: (e) => `a rate of ${fmtPct(up ? p0 + e : p0 - e)} (benchmark ${fmtPct(p0)})`,
      },
    };
  };
  return build(Math.abs(p1 - p0));
}

function planCorrelation(r: Reader, c: Common): Plan | null {
  const rho = r.number("r", "the correlation", { gt: -1, lt: 1, ne: 0 });
  if (r.failed) return null;
  const sign = rho < 0 ? -1 : 1;
  const build = (e: number): Plan => ({
    labels: ["Participants"],
    shares: [1],
    unit: "participants",
    test: "Test of a Pearson correlation coefficient",
    power: (n) => P.powerCorrelation(first(n), e, c.alphaEach, c.sides),
    lead: (pw) =>
      `The study is designed to have ${pw} power to detect a correlation of ${fmt(sign * e)} between the two measurements, using a test of the correlation coefficient (Fisher's z transformation) at a ${c.levelText}.`,
    derived: () => [
      { label: "Variance shared (r²)", value: fmtPct(e * e), hint: cohenLabel(e, 0.1, 0.3, 0.5) },
    ],
    warnings: NO_WARNINGS,
    effect: { value: e, max: 0.999, rebuild: build, describe: (x) => `a correlation of ${fmt(sign * x)}` },
  });
  return build(Math.abs(rho));
}

function planRegression(r: Reader, c: Common): Plan | null {
  const tested = r.number("tested", "the number of predictors being tested", { ge: 1, le: 200, integer: true });
  const others = r.number("others", "the number of other variables", { ge: 0, le: 200, integer: true });
  const r2 = r.percent("r2", "the variation explained by the tested predictors");
  const r2Others = r.number("r2Others", "the variation explained by the other variables", { ge: 0, lt: 100 }, 100);
  if (!r.failed && !(r2 + r2Others < 1)) {
    r.fail("r2Others", "The two percentages of variation explained must add up to less than 100%.");
  }
  if (r.failed) return null;
  const total = tested + others;
  const build = (e: number): Plan | null => {
    if (!(e > 0 && e + r2Others < 1)) return null;
    const f2 = e / (1 - e - r2Others);
    return {
      labels: ["Participants"],
      shares: [1],
      unit: "participants",
      test: "F test in multiple linear regression",
      power: (n) => P.powerRegression(first(n), tested, total, f2, c.alpha),
      lead: (pw) =>
        `The study is designed to have ${pw} power to detect that ${fmtInt(tested)} ${plural(tested, "predictor")} ${plural(tested, "explains", "explain")} ${fmtPct(e)} of the variation in the outcome (effect size f² = ${fmt(f2, 3)}) in a linear regression model with ${fmtInt(total)} ${plural(total, "predictor")}, using an F test at a significance level of ${fmt(c.alpha, 4)}.`,
      derived: (n) => [
        { label: "Effect size (Cohen's f²)", value: fmt(f2, 3), hint: cohenLabel(f2, 0.02, 0.15, 0.35) },
        { label: "Participants per predictor", value: fmt(first(n) / total, 1) },
      ],
      warnings: NO_WARNINGS,
      effect: {
        value: e,
        max: 1 - r2Others - 1e-6,
        rebuild: build,
        describe: (x) => `${fmtPct(x)} of the variation explained`,
      },
    };
  };
  return build(r2);
}

function buildPlan(state: CalcState, c: Common, ctx: CalcContext): { plan: Plan | null; reader: Reader } {
  const spec = methodSpec(state.method);
  const defaults: Values = {};
  for (const f of spec.fields) if (f.def !== undefined) defaults[f.key] = f.def;
  const r = new Reader(state.inputs[state.method] ?? {}, defaults);
  const g = groupNames(state.method, ctx);
  let plan: Plan | null = null;
  switch (state.method) {
    case "twoMeans":
      plan = planTwoMeans(r, c, g);
      break;
    case "twoProportions":
      plan = planTwoProportions(r, c, g);
      break;
    case "caseControl":
      plan = planCaseControl(r, c);
      break;
    case "timeToEvent":
      plan = planTimeToEvent(r, c, g);
      break;
    case "twoRates":
      plan = planTwoRates(r, c, g);
      break;
    case "anova":
      plan = planAnova(r, c);
      break;
    case "pairedMeans":
      plan = planPairedMeans(r, c);
      break;
    case "pairedProportions":
      plan = planPairedProportions(r, c);
      break;
    case "oneMean":
      plan = planOneMean(r, c);
      break;
    case "oneProportion":
      plan = planOneProportion(r, c);
      break;
    case "correlation":
      plan = planCorrelation(r, c);
      break;
    case "regression":
      plan = planRegression(r, c);
      break;
    default:
      plan = null;
  }
  // Studies of regions, practices or other groups count those, not people.
  if (plan && ctx.unit && plan.unit === "participants") {
    plan.unit = ctx.unit;
    if (plan.labels.length === 1) plan.labels = [cap(ctx.unit)];
  }
  return { plan, reader: r };
}

// ───────────────────────── solving and sizing ─────────────────────────

const MAX_UNITS = 2e8;

/** Smallest whole-number group sizes that reach the target power. */
function solveSizes(plan: Plan, target: number): number[] | null {
  if (plan.exact) return plan.exact(target);
  const at = (u: number) => plan.shares.map((s) => s * u);
  const reaches = (u: number) => plan.power(at(u)) >= target;
  let lo = 1;
  let hi = 2;
  while (!reaches(hi)) {
    lo = hi;
    hi *= 2;
    if (hi > MAX_UNITS) return null;
  }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (reaches(mid)) hi = mid;
    else lo = mid;
  }
  return plan.shares.map((s) => Math.ceil(s * hi - 1e-9));
}

interface Sized {
  /** Sizes before any design effect. */
  independent: number[];
  rows: GroupRow[];
  totalAnalysed: number;
  totalRecruit: number;
  clusters?: number;
}

function inflate(n: number, dropout: number): number {
  return dropout > 0 ? Math.ceil(n / (1 - dropout) - 1e-9) : n;
}

function sizeUp(plan: Plan, independent: number[], c: Common): Sized {
  const rows: GroupRow[] = independent.map((n, i) => {
    if (!c.cluster) return { label: plan.labels[i], analysed: n, recruit: inflate(n, c.dropout) };
    const clusters = Math.ceil((n * c.cluster.deff) / c.cluster.size - 1e-9);
    const analysed = Math.ceil(clusters * c.cluster.size - 1e-9);
    return { label: plan.labels[i], analysed, recruit: inflate(analysed, c.dropout), clusters };
  });
  return {
    independent,
    rows,
    totalAnalysed: rows.reduce((s, r) => s + r.analysed, 0),
    totalRecruit: rows.reduce((s, r) => s + r.recruit, 0),
    clusters: c.cluster ? rows.reduce((s, r) => s + (r.clusters ?? 0), 0) : undefined,
  };
}

/** The sizes a plan's power function should see for these final group rows. */
function effectiveSizes(rows: GroupRow[], c: Common): number[] {
  const deff = c.cluster?.deff ?? 1;
  return rows.map((r) => r.analysed / deff);
}

function listGroups(rows: GroupRow[], key: "analysed" | "recruit"): string {
  return rows.map((r) => `${fmtInt(r[key])} ${r.label.toLowerCase()}`).join(", ");
}

function standardSizeSentence(plan: Plan, sizes: number[], g: GroupNames): string {
  const total = fmtInt(sizes.reduce((s, n) => s + n, 0));
  if (sizes.length === 1) return `This requires ${fmtInt(sizes[0])} ${plan.unit}.`;
  const unit = plan.unit.split(",")[0];
  if (plan.equalGroups) {
    return `This requires ${fmtInt(sizes[0])} ${unit} in each of the ${sizes.length} groups (${total} in total).`;
  }
  if (sizes.length === 2) {
    return `This requires ${fmtInt(sizes[0])} ${unit} in the ${g.idx} group and ${fmtInt(sizes[1])} in the ${g.ref} group (${total} in total).`;
  }
  return `This requires ${fmtInt(sizes[0])} ${unit} in each of the ${sizes.length - 1} ${g.idx} groups and ${fmtInt(last(sizes))} in the ${g.ref} group (${total} in total).`;
}

function dropoutSentence(sized: Sized, c: Common, unit: string, w: SampleWording): string {
  if (!(c.dropout > 0)) return "";
  const each = sized.rows.length > 1 ? ` (${listGroups(sized.rows, "recruit")})` : "";
  return ` Allowing for ${fmtPct(c.dropout)} ${w.loss}, ${fmtInt(sized.totalRecruit)} ${unit.split(",")[0]} ${w.verb}${each}.`;
}

function clusterSentence(sized: Sized, c: Common): string {
  if (!c.cluster) return "";
  const k = c.cluster;
  const per = sized.rows.map((r) => `${fmtInt(r.clusters ?? 0)} clusters (${fmtInt(r.analysed)} participants) in the ${r.label.toLowerCase()} group`);
  return ` Because participants are clustered (about ${fmt(k.size, 1)} per cluster, intracluster correlation ${fmt(k.icc, 3)}${k.cv > 0 ? `, coefficient of variation of cluster size ${fmt(k.cv)}` : ""}), these numbers are multiplied by a design effect of ${fmt(k.deff)}, giving ${per.join(" and ")}: ${fmtInt(sized.totalAnalysed)} participants in ${fmtInt(sized.clusters ?? 0)} clusters.`;
}

function commonWarnings(c: Common, spec: { ratio: boolean }, state: CalcState): string[] {
  const w: string[] = [];
  if (c.power < 0.8) w.push("Power below 80% is usually considered too low: the study would often miss a real effect.");
  if (c.sides === 1 && c.hypothesis === "superiority" && state.method !== "oneProportion") {
    w.push("A one-sided test assumes an effect in the other direction would be ignored. Journals and regulators usually expect a two-sided test (or a one-sided level of 0.025).");
  }
  if (spec.ratio && Math.max(c.shareIdx, c.shareRef) > 1.001 && state.method !== "caseControl") {
    w.push("Unequal group sizes need more participants in total than equal groups for the same power.");
  }
  if (c.arms > 2 && state.common.adjustArms !== "yes") {
    w.push(`With ${c.arms - 1} comparisons against the control group and no adjustment, the chance of at least one false-positive result is higher than ${fmt(c.alpha, 4)}.`);
  }
  return w;
}

function sensitivityFor(plan: Plan, c: Common, w: SampleWording): SensitivityTable | null {
  if (!plan.effect) return null;
  const powers = Array.from(new Set([0.8, 0.9, c.power])).sort((a, b) => a - b);
  const factors = [0.75, 1, 1.25];
  const rows = factors.map((f) => {
    const e = Math.min(plan.effect!.value * f, plan.effect!.max);
    const p = f === 1 ? plan : plan.effect!.rebuild(e);
    const cells = powers.map((pw) => {
      if (!p) return null;
      const sizes = solveSizes(p, pw);
      return sizes ? sizeUp(p, sizes, c).totalRecruit : null;
    });
    return { label: cap(plan.effect!.describe(e)), cells, current: f === 1 };
  });
  return {
    caption: `${w.total} if the assumptions change`,
    columns: powers.map((p) => `${fmt(p * 100, 1)}% power`),
    rows,
  };
}

// ───────────────────────── estimation and models ─────────────────────────

function fail(reader: Reader, extra: Reader | null = null): CalcFailure {
  const errors = [...reader.errors, ...(extra?.errors ?? [])];
  const missing = reader.missing + (extra?.missing ?? 0);
  return { ok: false, incomplete: missing === errors.length, errors };
}

function estimateOutcome(state: CalcState, c: Common, r: Reader, w: SampleWording, existing: boolean): CalcOutcome {
  const spec = methodSpec(state.method);
  const confText = `${fmt(c.conf * 100, 1)}%`;
  const one = (
    n0: number,
    statement: string,
    derived: Derived[],
    warnings: string[],
    table: SensitivityTable | null,
    rows?: GroupRow[],
    word = "non-response or unusable data",
  ): CalcSuccess => {
    const analysed = Math.ceil(n0 - 1e-9);
    const groups = rows ?? [{ label: "Participants", analysed, recruit: inflate(analysed, c.dropout) }];
    const totalAnalysed = groups.reduce((s, g) => s + g.analysed, 0);
    const totalRecruit = rows ? inflate(totalAnalysed, c.dropout) : groups[0].recruit;
    const extra =
      c.dropout > 0
        ? existing
          ? ` Allowing for ${fmtPct(c.dropout)} ${w.loss}, ${fmtInt(totalRecruit)} participants ${w.verb}.`
          : ` Allowing for ${fmtPct(c.dropout)} ${word}, ${fmtInt(totalRecruit)} participants will be approached.`
        : "";
    return {
      ok: true,
      method: state.method,
      kind: spec.kind,
      groups,
      totalAnalysed,
      totalRecruit,
      unit: "participants",
      dropout: c.dropout,
      statement: statement + extra,
      derived,
      warnings,
      test: cap(spec.test),
      sensitivity: table,
    };
  };
  const marginTable = (
    margin: number,
    need: (m: number) => number,
    label: (m: number) => string,
  ): SensitivityTable => ({
    caption: `${w.total} for a different margin of error`,
    columns: [`${confText} confidence`],
    rows: [0.5, 1, 2].map((f) => ({
      label: label(margin * f),
      cells: [inflate(Math.ceil(need(margin * f) - 1e-9), c.dropout)],
      current: f === 1,
    })),
  });

  if (state.method === "estimateProportion") {
    const p = r.percent("p", "the expected percentage");
    const margin = r.number("margin", "the margin of error", { gt: 0, le: 50 }, 100);
    const population = r.optional("population", "the population size", { ge: 2 });
    const deff = r.number("deff", "the design effect", { ge: 1, le: 20 });
    if (r.failed) return fail(r);
    const need = (m: number) => {
      const n = P.nEstimateProportion(p, m, c.conf, population, deff);
      return population ? Math.min(n, population) : n;
    };
    const n = need(margin);
    const warnings: string[] = [];
    if (Math.min(p, 1 - p) * (n / deff) < 5 || p - margin <= 0 || p + margin >= 1) {
      warnings.push("The expected percentage is close to 0% or 100%, where the usual formula is unreliable. Report a Wilson or exact (Clopper–Pearson) confidence interval and treat this sample size as a minimum.");
    }
    if (population && n >= population) warnings.push("The required sample is the whole population: a census.");
    const statement = `A sample of ${fmtInt(Math.ceil(n - 1e-9))} participants allows a percentage expected to be about ${fmtPct(p)} to be estimated to within ±${fmt(margin * 100, 1)} percentage points with ${confText} confidence${population ? `, after a finite-population correction for a source population of ${fmtInt(population)}` : ""}${deff > 1 ? ` and a design effect of ${fmt(deff)} for the sampling design` : ""}.`;
    return one(
      n,
      statement,
      [
        { label: "Expected confidence interval", value: `${fmtPct(Math.max(0, p - margin))} to ${fmtPct(Math.min(1, p + margin))}` },
        ...(deff > 1 ? [{ label: "Simple random sample equivalent", value: fmtInt(Math.ceil(n / deff)) }] : []),
      ],
      warnings,
      marginTable(margin, need, (m) => `±${fmt(m * 100, 1)} percentage points`),
    );
  }

  if (state.method === "estimateMean") {
    const sd = r.number("sd", "the standard deviation", { gt: 0 });
    const margin = r.number("margin", "the margin of error", { gt: 0 });
    const population = r.optional("population", "the population size", { ge: 2 });
    const deff = r.number("deff", "the design effect", { ge: 1, le: 20 });
    if (r.failed) return fail(r);
    const need = (m: number) => {
      const n = Math.max(2, P.nEstimateMean(sd, m, c.conf, population, deff));
      return population ? Math.min(n, population) : n;
    };
    const n = need(margin);
    const statement = `A sample of ${fmtInt(Math.ceil(n - 1e-9))} participants allows a mean to be estimated to within ±${fmt(margin)} with ${confText} confidence, assuming a standard deviation of ${fmt(sd)}${population ? `, after a finite-population correction for a source population of ${fmtInt(population)}` : ""}${deff > 1 ? ` and a design effect of ${fmt(deff)} for the sampling design` : ""}.`;
    return one(
      n,
      statement,
      [{ label: "Margin as a share of the SD", value: fmt(margin / sd) }],
      n < 30 ? ["With fewer than about 30 participants, use a t-based confidence interval; it will be slightly wider than planned here."] : [],
      marginTable(margin, need, (m) => `±${fmt(m)}`),
    );
  }

  // Diagnostic accuracy.
  const se = r.percent("se", "the expected sensitivity");
  const sp = r.percent("sp", "the expected specificity");
  const margin = r.number("margin", "the margin of error", { gt: 0, le: 50 }, 100);
  const prev = r.percent("prev", "the percentage of people tested who have the condition");
  if (r.failed) return fail(r);
  const s = P.nDiagnosticAccuracy(se, sp, margin, prev, c.conf);
  const total = Math.ceil(s.total - 1e-9);
  const withCondition = Math.round(total * prev);
  const rows: GroupRow[] = [
    { label: "With the condition", analysed: withCondition, recruit: inflate(withCondition, c.dropout) },
    { label: "Without the condition", analysed: total - withCondition, recruit: inflate(total - withCondition, c.dropout) },
  ];
  const needSe = Math.ceil(s.withCondition - 1e-9);
  const needSp = Math.ceil(s.withoutCondition - 1e-9);
  const statement = `To estimate a sensitivity of about ${fmtPct(se)} and a specificity of about ${fmtPct(sp)}, each to within ±${fmt(margin * 100, 1)} percentage points with ${confText} confidence, ${fmtInt(needSe)} participants with the target condition and ${fmtInt(needSp)} without it are needed (Buderer's method). With the condition present in ${fmtPct(prev)} of those tested, ${fmtInt(total)} participants must be tested; the number is driven by ${s.drivenBy}.`;
  const warnings: string[] = [];
  if (Math.min(se, 1 - se) * needSe < 5 || Math.min(sp, 1 - sp) * needSp < 5) {
    warnings.push("Sensitivity or specificity is expected to be close to 100%, where the usual formula is unreliable. Report exact (Clopper–Pearson) confidence intervals and treat this sample size as a minimum.");
  }
  if (prev < 0.1) {
    warnings.push("The condition is uncommon among those tested, so many people must be tested to find enough with it. Consider a setting where it is more common, noting that spectrum of disease affects accuracy.");
  }
  const table: SensitivityTable = {
    caption: "Total to test for a different margin of error",
    columns: [`${confText} confidence`],
    rows: [0.5, 1, 2].map((f) => ({
      label: `±${fmt(margin * f * 100, 1)} percentage points`,
      cells: [inflate(Math.ceil(P.nDiagnosticAccuracy(se, sp, margin * f, prev, c.conf).total - 1e-9), c.dropout)],
      current: f === 1,
    })),
  };
  return one(
    total,
    statement,
    [
      { label: "Needed for sensitivity", value: `${fmtInt(needSe)} with the condition` },
      { label: "Needed for specificity", value: `${fmtInt(needSp)} without the condition` },
    ],
    warnings,
    table,
    rows,
    "indeterminate results or missing reference standard",
  );
}

function predictionOutcome(state: CalcState, c: Common, r: Reader, w: SampleWording): CalcOutcome {
  const prev = r.percent("prev", "the percentage who will have the outcome");
  const params = r.number("params", "the number of candidate predictor parameters", { ge: 1, le: 1000, integer: true });
  let r2: number | null = null;
  if (r.text("r2Input") === "known") {
    r2 = r.number("r2", "the Cox–Snell R²", { gt: 0, lt: 1 });
    if (Number.isFinite(r2) && Number.isFinite(prev) && !(r2 < P.maxCoxSnellR2(prev))) {
      r.fail("r2", `With ${fmtPct(prev)} having the outcome, the Cox–Snell R² cannot exceed ${fmt(P.maxCoxSnellR2(prev), 3)}.`);
    }
  }
  if (r.failed) return fail(r);
  const s = P.nPredictionModelBinary(prev, params, r2);
  const n = Math.ceil(s.n - 1e-9);
  const events = Math.ceil(n * prev - 1e-9);
  const rows: GroupRow[] = [
    { label: "With the outcome", analysed: events, recruit: inflate(events, c.dropout) },
    { label: "Without the outcome", analysed: n - events, recruit: inflate(n - events, c.dropout) },
  ];
  const totalRecruit = inflate(n, c.dropout);
  const statement =
    `At least ${fmtInt(n)} participants, of whom about ${fmtInt(events)} have the outcome (${fmt((n * prev) / params, 1)} events per candidate predictor parameter), are needed to develop a model with ${fmtInt(params)} candidate predictor ${plural(params, "parameter")} when ${fmtPct(prev)} have the outcome and the anticipated Cox–Snell R² is ${fmt(s.r2, 3)}${r2 === null ? " (15% of its maximum, a cautious default)" : ""}. ` +
    `This is the largest of the three criteria of Riley and colleagues: shrinkage of predictor effects of no more than 10% (${fmtInt(Math.ceil(s.nShrinkage))}), a difference of no more than 0.05 between apparent and adjusted Nagelkerke R² (${fmtInt(Math.ceil(s.nOptimism))}), and estimation of the overall risk to within ±0.05 (${fmtInt(Math.ceil(s.nOverallRisk))}).` +
    (c.dropout > 0 ? ` Allowing for ${fmtPct(c.dropout)} with missing outcome or predictor data, ${fmtInt(totalRecruit)} participants ${w.verb}.` : "");
  const table: SensitivityTable = {
    caption: `${w.total} for a different number of predictor parameters`,
    columns: ["Participants"],
    rows: [0.5, 1, 1.5].map((f) => {
      const p = Math.max(1, Math.round(params * f));
      return {
        label: `${fmtInt(p)} ${plural(p, "parameter")}`,
        cells: [inflate(Math.ceil(P.nPredictionModelBinary(prev, p, r2).n - 1e-9), c.dropout)],
        current: f === 1,
      };
    }),
  };
  return {
    ok: true,
    method: state.method,
    kind: "model",
    groups: rows,
    totalAnalysed: n,
    totalRecruit,
    unit: "participants",
    dropout: c.dropout,
    statement,
    derived: [
      { label: "Events per predictor parameter", value: fmt((n * prev) / params, 1), hint: "the old '10 events per variable' rule is not a reliable guide" },
      { label: "Cox–Snell R² assumed", value: fmt(s.r2, 3), hint: `maximum possible ${fmt(s.maxR2, 3)}` },
      { label: "Criterion 1 — shrinkage ≥ 0.90", value: fmtInt(Math.ceil(s.nShrinkage)) },
      { label: "Criterion 2 — optimism in R² ≤ 0.05", value: fmtInt(Math.ceil(s.nOptimism)) },
      { label: "Criterion 3 — overall risk ± 0.05", value: fmtInt(Math.ceil(s.nOverallRisk)) },
    ],
    warnings: [
      "This is for developing a model. Validating an existing model in new data needs its own, separate sample-size calculation.",
    ],
    test: "Logistic regression (prediction model development)",
    sensitivity: table,
  };
}

/** An estimate worded for studies that count regions or other groups, not people. */
function inUnits(out: CalcSuccess, unit: string): CalcSuccess {
  const reword = (text: string) => text.replaceAll("participants", unit);
  return {
    ...out,
    unit,
    statement: reword(out.statement),
    warnings: out.warnings.map(reword),
    groups: out.groups.map((g) => (g.label === "Participants" ? { ...g, label: cap(unit) } : g)),
  };
}

// ───────────────────────────── public API ─────────────────────────────

/** Compute the sample size for the calculator's current state. */
export function calculate(state: CalcState, ctx: CalcContext = {}): CalcOutcome {
  const spec = methodSpec(state.method);
  if (spec.kind === "none") {
    return { ok: false, incomplete: true, errors: [] };
  }
  const { c, reader: commonReader } = readCommon(state);
  const w = sampleWording(ctx);

  if (spec.kind === "estimate" || spec.kind === "model") {
    const defaults: Values = {};
    for (const f of spec.fields) if (f.def !== undefined) defaults[f.key] = f.def;
    const r = new Reader(state.inputs[state.method] ?? {}, defaults);
    if (commonReader.failed) return fail(commonReader);
    if (spec.kind === "model") return predictionOutcome(state, c, r, w);
    const out = estimateOutcome(state, c, r, w, !!ctx.existingData);
    return ctx.unit && out.ok && state.method !== "diagnostic" ? inUnits(out, ctx.unit) : out;
  }

  const { plan, reader } = buildPlan(state, c, ctx);
  if (!plan || commonReader.failed) return fail(reader, commonReader);

  const independent = solveSizes(plan, c.power);
  if (!independent) {
    return {
      ok: false,
      incomplete: false,
      errors: [{ message: "No realistic sample size reaches this power with these inputs. The effect to detect is too small or cannot be reached at all." }],
    };
  }
  const g = groupNames(state.method, ctx);
  const sized = sizeUp(plan, independent, c);
  const achieved = plan.power(effectiveSizes(sized.rows, c));
  const statement =
    plan.lead(fmtPct(c.power)) +
    " " +
    (plan.sizeSentence ? plan.sizeSentence(independent) : standardSizeSentence(plan, independent, g)) +
    clusterSentence(sized, c) +
    dropoutSentence(sized, c, plan.unit, w);

  const warnings = [...plan.warnings(independent), ...commonWarnings(c, spec, state)];
  if (c.cluster) {
    const fewest = Math.min(...sized.rows.map((r) => r.clusters ?? Infinity));
    if (fewest < 5) {
      warnings.push(`Only ${fmtInt(fewest)} ${plural(fewest, "cluster")} in a group. With so few clusters the standard analysis is unreliable and a single unusual cluster can decide the result; more, smaller clusters are safer.`);
    }
    if (c.cluster.icc === 0) warnings.push("An intracluster correlation of 0 means clustering has no effect. Use an estimate from a similar study; even small values matter when clusters are large.");
  }
  if (sized.totalRecruit > 100000) {
    warnings.push("This is a very large study. Check that the effect to detect and its variability are realistic.");
  }

  const derived = plan.derived(independent);
  if (c.cluster) derived.push({ label: "Design effect", value: fmt(c.cluster.deff), hint: "how much clustering inflates the sample size" });
  derived.push({ label: "Power with these whole numbers", value: fmtPct(achieved) });

  return {
    ok: true,
    method: state.method,
    kind: spec.kind,
    groups: sized.rows,
    totalAnalysed: sized.totalAnalysed,
    totalRecruit: sized.totalRecruit,
    unit: plan.unit,
    achievedPower: achieved,
    events: plan.events?.(independent),
    clusters: sized.clusters,
    dropout: c.dropout,
    statement,
    derived,
    warnings,
    test: plan.test,
    sensitivity: sensitivityFor(plan, c, w),
  };
}

/**
 * What would a given number of analysable participants deliver? Used by the
 * feasibility check: the achievable power for the planned effect, and the
 * smallest effect that could still be detected at the planned power.
 */
export function assessAt(
  state: CalcState,
  totalAnalysed: number,
  ctx: CalcContext = {},
): Assessment | null {
  const spec = methodSpec(state.method);
  if (spec.kind === "none" || !(totalAnalysed > 0)) return null;
  const { c, reader: commonReader } = readCommon(state);
  if (commonReader.failed) return null;
  const defaults: Values = {};
  for (const f of spec.fields) if (f.def !== undefined) defaults[f.key] = f.def;
  const confText = `${fmt(c.conf * 100, 1)}%`;

  if (spec.kind === "estimate") {
    const r = new Reader(state.inputs[state.method] ?? {}, defaults);
    const units = ctx.unit ?? "participants";
    if (state.method === "estimateProportion") {
      const p = r.percent("p", "p");
      const population = r.optional("population", "population", { ge: 2 });
      const deff = r.number("deff", "deff", { ge: 1, le: 20 });
      if (r.failed) return null;
      const m = P.marginEstimateProportion(totalAnalysed, p, c.conf, population, deff);
      return { lines: [`With ${fmtInt(totalAnalysed)} ${units} the margin of error would be ±${fmt(m * 100, 1)} percentage points (${confText} confidence).`] };
    }
    if (state.method === "estimateMean") {
      const sd = r.number("sd", "sd", { gt: 0 });
      const population = r.optional("population", "population", { ge: 2 });
      const deff = r.number("deff", "deff", { ge: 1, le: 20 });
      if (r.failed) return null;
      const m = P.marginEstimateMean(totalAnalysed, sd, c.conf, population, deff);
      return { lines: [`With ${fmtInt(totalAnalysed)} ${units} the margin of error would be ±${fmt(m)} (${confText} confidence).`] };
    }
    const se = r.percent("se", "se");
    const sp = r.percent("sp", "sp");
    const prev = r.percent("prev", "prev");
    if (r.failed) return null;
    const z = normInv(1 - (1 - c.conf) / 2);
    const mSe = z * Math.sqrt((se * (1 - se)) / (totalAnalysed * prev));
    const mSp = z * Math.sqrt((sp * (1 - sp)) / (totalAnalysed * (1 - prev)));
    return {
      lines: [
        `With ${fmtInt(totalAnalysed)} people tested (about ${fmtInt(totalAnalysed * prev)} with the condition), sensitivity would be estimated to within ±${fmt(mSe * 100, 1)} and specificity to within ±${fmt(mSp * 100, 1)} percentage points (${confText} confidence).`,
      ],
    };
  }

  if (spec.kind === "model") {
    const r = new Reader(state.inputs[state.method] ?? {}, defaults);
    const prev = r.percent("prev", "prev");
    const params = r.number("params", "params", { ge: 1, integer: true });
    const r2In = r.text("r2Input") === "known" ? r.number("r2", "r2", { gt: 0, lt: 1 }) : null;
    if (r.failed) return null;
    const s = P.nPredictionModelBinary(prev, params, r2In);
    const shrink = P.expectedShrinkage(totalAnalysed, params, s.r2);
    let supportable = 0;
    for (let p = 1; p <= 2000; p++) {
      if (P.nPredictionModelBinary(prev, p, r2In).n <= totalAnalysed) supportable = p;
      else break;
    }
    return {
      lines: [
        `With ${fmtInt(totalAnalysed)} participants (about ${fmtInt(totalAnalysed * prev)} with the outcome, ${fmt((totalAnalysed * prev) / params, 1)} events per parameter) the expected shrinkage factor is ${fmt(shrink)} (target 0.90 or higher).`,
        supportable > 0
          ? `That sample supports a model with at most ${fmtInt(supportable)} candidate predictor ${plural(supportable, "parameter")}.`
          : "That sample is too small to develop a reliable model, even with a single predictor.",
      ],
    };
  }

  const { plan } = buildPlan(state, c, ctx);
  if (!plan) return null;
  const deff = c.cluster?.deff ?? 1;
  const shareSum = plan.shares.reduce((s, x) => s + x, 0);
  const sizes = plan.shares.map((s) => (totalAnalysed * s) / shareSum / deff);
  const at = (p: Plan) => p.power(sizes);
  const power = at(plan);
  // Non-inferiority and equivalence are shown, not detected, and what gives is the margin.
  const showing =
    c.hypothesis === "noninferiority" ? "show non-inferiority" : c.hypothesis === "equivalence" ? "show equivalence" : null;
  const lines = [
    `With ${fmtInt(totalAnalysed)} ${plan.unit.split(",")[0]} in the analysis, the power to ${showing ?? "detect the planned effect"} would be ${fmtPct(power, 0)}.`,
  ];

  let detectable: string | null = null;
  const e = plan.effect;
  if (e) {
    const powerAt = (x: number) => {
      const p = x === e.value ? plan : e.rebuild(x);
      return p ? at(p) : 0;
    };
    if (powerAt(e.max) >= c.power) {
      let lo = 0;
      let hi = e.max;
      for (let i = 0; i < 60; i++) {
        const mid = 0.5 * (lo + hi);
        if (powerAt(mid) >= c.power) hi = mid;
        else lo = mid;
      }
      detectable = e.describe(hi);
      lines.push(
        showing
          ? `At ${fmtPct(c.power, 0)} power, that sample would need ${detectable} or wider.`
          : `At ${fmtPct(c.power, 0)} power, the smallest effect that sample could detect is ${detectable}.`,
      );
    } else {
      lines.push(
        showing
          ? `No margin, however wide, would reach ${fmtPct(c.power, 0)} power with that sample.`
          : `No effect, however large, would reach ${fmtPct(c.power, 0)} power with that sample.`,
      );
    }
  }
  return { power, detectable, lines };
}

/** The planned sample-size justification as plain lines for the plan text. */
export function describeCalculation(state: CalcState, ctx: CalcContext = {}): string[] {
  const spec = methodSpec(state.method);
  if (spec.kind === "none") return ["Sample-size method: no formal calculation for this design."];
  const out = calculate(state, ctx);
  const lines = [`Sample-size method: ${spec.label}.`];
  if (!out.ok) {
    lines.push(
      out.incomplete
        ? "Calculation not completed: required inputs are missing."
        : `Calculation not possible: ${out.errors.map((e) => e.message).join(" ")}`,
    );
    return lines;
  }
  const w = sampleWording(ctx);
  lines.push(`Calculated sample size: ${out.statement}`);
  lines.push(
    `Groups: ${out.groups.map((g) => `${g.label} — ${fmtInt(g.analysed)} analyzed, ${fmtInt(g.recruit)} ${w.each}${g.clusters ? ` (${fmtInt(g.clusters)} clusters)` : ""}`).join("; ")}. ${w.total}: ${fmtInt(out.totalRecruit)}.`,
  );
  if (out.warnings.length) lines.push(`Calculator warnings: ${out.warnings.join(" ")}`);
  return lines;
}
