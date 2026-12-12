// Can the study actually get the sample it needs?
//
// The feasibility check sets the calculated sample size against simple
// recruitment arithmetic (or the number of existing records), and translates
// any shortfall into consequences a researcher can act on: how long it would
// really take, how many sites it needs, what power is left, and what effect
// could still be detected.

import {
  type Assessment,
  type CalcContext,
  type CalcState,
  type CalcSuccess,
  assessAt,
  calculate,
  fmt,
  fmtInt,
  fmtPct,
  parseNumber,
} from "./calculator";
import type { Values } from "./methods";

export type FeasibilityMode = "recruit" | "records";

export interface FeasibilityState {
  mode: FeasibilityMode;
  values: Values;
}

export const FEASIBILITY_DEFAULTS: Record<string, string> = {
  sites: "1",
  perSiteMonth: "",
  takePart: "",
  months: "",
  records: "",
  usable: "100",
};

export function defaultFeasibilityState(mode: FeasibilityMode = "recruit"): FeasibilityState {
  return { mode, values: { ...FEASIBILITY_DEFAULTS } };
}

export function asFeasibilityState(value: unknown): FeasibilityState | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Partial<FeasibilityState>;
  return {
    mode: v.mode === "records" ? "records" : "recruit",
    values: { ...FEASIBILITY_DEFAULTS, ...(v.values && typeof v.values === "object" ? v.values : {}) },
  };
}

/**
 * Recruitment benchmark for randomized trials: Walters et al., BMJ Open
 * 2017;7:e015276 (doi:10.1136/bmjopen-2016-015276) — 151 trials funded by the
 * UK Health Technology Assessment program.
 */
export const RECRUITMENT_BENCHMARK = {
  trials: 151,
  medianPerSiteMonth: 0.92,
  upperQuartilePerSiteMonth: 2.79,
  reachedTargetPct: 56,
  medianRetentionPct: 89,
  citation: "Walters et al., BMJ Open 2017",
  doi: "10.1136/bmjopen-2016-015276",
};

export type Verdict = "comfortable" | "tight" | "short" | "far";

export interface FeasibilityResult {
  ok: true;
  /** What the numbers count: "participants", "cases", "records". */
  basis: string;
  required: number;
  /** Expected recruits per month across all sites (recruitment mode). */
  perMonth: number | null;
  /** Expected recruits per site per month (recruitment mode). */
  perSiteMonth: number | null;
  /** Recruits expected in the time available, or records available. */
  achievable: number;
  /** Achievable as a proportion of required. */
  ratio: number;
  verdict: Verdict;
  /** Months it would take to reach the requirement at this rate. */
  monthsNeeded: number | null;
  /** Sites needed to reach the requirement in the time available. */
  sitesNeeded: number | null;
  /** Participants who would end up in the analysis. */
  analysable: number;
  assessment: Assessment | null;
  headline: string;
  /** How the numbers were arrived at. */
  workings: string;
  /** Consequences of the shortfall, or reassurance. */
  consequences: string[];
  /** Concrete ways to close a gap. */
  options: string[];
  /** A realism note against published recruitment rates. */
  benchmark: string | null;
  /** One paragraph for the plan and the protocol. */
  summary: string;
}

export interface FeasibilityIncomplete {
  ok: false;
  missing: string[];
  errors: string[];
}

export type FeasibilityOutcome = FeasibilityResult | FeasibilityIncomplete;

function read(
  values: Values,
  key: string,
  name: string,
  missing: string[],
  errors: string[],
  min: number,
  max: number,
): number {
  const raw = (values[key] ?? "").toString().trim() || FEASIBILITY_DEFAULTS[key] || "";
  if (raw === "") {
    missing.push(key);
    return NaN;
  }
  const x = parseNumber(raw);
  if (!Number.isFinite(x) || x < min || x > max) {
    errors.push(`${name} must be a number between ${fmt(min)} and ${fmtInt(max)}.`);
    return NaN;
  }
  return x;
}

function verdictOf(ratio: number): Verdict {
  if (ratio >= 1.2) return "comfortable";
  if (ratio >= 1) return "tight";
  if (ratio >= 0.7) return "short";
  return "far";
}

/** Design-specific ways to need fewer participants. */
function designOptions(state: CalcState, result: CalcSuccess, ctx: CalcContext, fromRecords: boolean): string[] {
  const out: string[] = [];
  const common = state.common;
  switch (state.method) {
    case "twoProportions":
      out.push("If the outcome can be measured on a continuous scale rather than as yes/no, the study usually needs far fewer participants.");
      break;
    case "twoMeans":
      out.push("Measuring the outcome at baseline and adjusting for it (analysis of covariance) reduces the sample size needed, more so the more strongly baseline and follow-up values are correlated.");
      // Only where the investigator assigns the treatment can it be given twice.
      if (ctx.trial !== false && !fromRecords && (!state.common.cluster || state.common.cluster === "no")) {
        out.push("If each participant can receive both treatments (a crossover design), far fewer participants are needed.");
      }
      break;
    case "timeToEvent":
      out.push("The calculation is driven by events: a longer follow-up or a higher-risk population yields the required events from fewer participants.");
      break;
    case "caseControl": {
      const perCase = parseNumber(String(common.ratioRef ?? "1")) / parseNumber(String(common.ratioIdx ?? "1"));
      if (Number.isFinite(perCase) && perCase < 4) {
        const alt: string[] = [];
        for (const k of [2, 3, 4]) {
          if (k <= perCase) continue;
          const o = calculate({ ...state, common: { ...common, ratioIdx: "1", ratioRef: String(k) } }, ctx);
          if (o.ok) alt.push(`${fmtInt(o.groups[0].recruit)} cases with ${k} controls per case`);
        }
        if (alt.length) {
          out.push(`If cases are the limiting factor, use more controls per case: ${alt.join(", ")} (instead of ${fmtInt(result.groups[0].recruit)}).`);
        }
      }
      break;
    }
    case "estimateProportion":
    case "estimateMean":
    case "diagnostic":
      out.push("Accepting a wider margin of error reduces the sample size sharply: doubling the margin needs a quarter of the participants.");
      break;
    case "predictionModel":
      out.push("Reduce the number of candidate predictor parameters: choose predictors from existing knowledge before looking at the data, and avoid categorizing continuous predictors.");
      break;
    default:
      break;
  }
  if (common.cluster === "yes") {
    out.push("More clusters with fewer participants in each reduce the design effect and the total sample size.");
  }
  if (result.dropout >= 0.15) {
    const o = calculate({ ...state, common: { ...common, dropout: "10" } }, ctx);
    if (o.ok && o.totalRecruit < result.totalRecruit) {
      out.push(
        fromRecords
          ? `If the share with missing or unusable data could be cut from ${fmtPct(result.dropout)} to 10%, the number needed would fall to ${fmtInt(o.totalRecruit)}.`
          : `Cutting dropout from ${fmtPct(result.dropout)} to 10% would reduce the number to recruit to ${fmtInt(o.totalRecruit)}.`,
      );
    }
  }
  return out;
}

/**
 * Compare what the study needs with what can realistically be obtained.
 * `result` is the calculator's output for `state`.
 */
export function assessFeasibility(
  feasibility: FeasibilityState,
  state: CalcState,
  result: CalcSuccess,
  ctx: CalcContext = {},
): FeasibilityOutcome {
  const v = feasibility.values;
  const missing: string[] = [];
  const errors: string[] = [];
  const caseControl = state.method === "caseControl";
  const total = result.totalRecruit;

  let basis = caseControl ? "cases" : result.unit.split(",")[0];
  let required: number;
  let achievable: number;
  let perMonth: number | null = null;
  let perSiteMonth: number | null = null;
  let monthsNeeded: number | null = null;
  let sitesNeeded: number | null = null;
  let analysable: number;
  let workings: string;
  let months = NaN;
  let sites = NaN;

  const fromRecords = feasibility.mode === "records";
  if (fromRecords) {
    // The records on hand are set against the number needed, which already
    // carries the calculator's allowance for records that cannot be used.
    basis = caseControl ? "cases" : (ctx.unit ?? "records");
    const records = read(v, "records", `The number of ${basis} available`, missing, errors, 1, 1e9);
    if (missing.length || errors.length) return { ok: false, missing, errors };
    required = caseControl ? result.groups[0].recruit : total;
    achievable = Math.floor(records);
    const all = caseControl ? (achievable * total) / result.groups[0].recruit : achievable;
    analysable = all * (1 - result.dropout);
    const analysed = caseControl ? result.groups[0].analysed : result.totalAnalysed;
    workings =
      result.dropout > 0
        ? `The ${fmtInt(required)} needed are ${fmtInt(analysed)} for the analysis plus an allowance for ${fmtPct(result.dropout)} with missing or unusable data.`
        : `The ${fmtInt(required)} needed make no allowance for ${basis} with missing or unusable data.`;
  } else {
    sites = read(v, "sites", "The number of sites", missing, errors, 1, 10000);
    const eligible = read(v, "perSiteMonth", "The number eligible per site per month", missing, errors, 0.01, 1e6);
    const takePart = read(v, "takePart", "The percentage who will take part", missing, errors, 1, 100);
    months = read(v, "months", "The number of months", missing, errors, 0.1, 1200);
    if (missing.length || errors.length) return { ok: false, missing, errors };
    required = caseControl ? result.groups[0].recruit : total;
    perSiteMonth = (eligible * takePart) / 100;
    perMonth = sites * perSiteMonth;
    achievable = Math.floor(perMonth * months + 1e-9);
    monthsNeeded = required / perMonth;
    sitesNeeded = Math.ceil(required / (perSiteMonth * months) - 1e-9);
    const recruitedTotal = caseControl ? (achievable * total) / result.groups[0].recruit : achievable;
    analysable = recruitedTotal * (1 - result.dropout);
    workings = `${fmtInt(sites)} ${sites === 1 ? "site" : "sites"} × ${fmt(eligible, 1)} eligible ${basis === "cases" ? "cases" : "people"} per site per month × ${fmt(takePart, 1)}% taking part = about ${fmt(perMonth, 1)} ${basis} per month, or ${fmtInt(achievable)} in ${fmt(months, 1)} months.`;
  }

  const ratio = achievable / required;
  const verdict = verdictOf(ratio);
  const assessment = assessAt(state, Math.max(1, Math.floor(analysable)), ctx);
  const share = fmtPct(Math.min(ratio, 9.99), 0);

  const have = fromRecords
    ? `${fmtInt(achievable)} ${basis} available`
    : `about ${fmtInt(achievable)} ${basis} expected`;
  const headline =
    verdict === "comfortable"
      ? `Feasible: ${have}, ${fmtInt(required)} needed.`
      : verdict === "tight"
        ? `Just feasible: ${have} against ${fmtInt(required)} needed, ${
            fromRecords ? "with little to spare if more turn out to be unusable" : "with no margin for slower recruitment"
          }.`
        : verdict === "short"
          ? `Short of the target: ${have}, ${share} of the ${fmtInt(required)} needed.`
          : `Not feasible as planned: ${have}, only ${share} of the ${fmtInt(required)} needed.`;

  const consequences: string[] = [];
  const options: string[] = [];
  if (ratio < 1) {
    if (assessment) consequences.push(...assessment.lines);
    if (monthsNeeded !== null) {
      consequences.push(`At this rate, reaching ${fmtInt(required)} ${basis} would take about ${fmtInt(Math.ceil(monthsNeeded))} months rather than ${fmt(months, 1)}.`);
      options.push(`Recruit for about ${fmtInt(Math.ceil(monthsNeeded))} months, or use about ${fmtInt(sitesNeeded ?? 0)} sites recruiting at this rate to finish in ${fmt(months, 1)} months.`);
    } else {
      options.push("Add further years or further sources of data, if they record the same information in the same way.");
    }
    options.push(...designOptions(state, result, ctx, fromRecords));
    options.push("Broaden the eligibility criteria, if that can be done without changing the question.");
  } else {
    if (monthsNeeded !== null) {
      consequences.push(`At this rate the target would be reached in about ${fmtInt(Math.ceil(monthsNeeded))} of the ${fmt(months, 1)} months available.`);
    }
    if (verdict === "tight") {
      consequences.push(
        fromRecords
          ? `Check a sample of the ${basis} before relying on this: if more are unusable than allowed for, the study will fall short.`
          : "Recruitment is often slower than expected. Plan for a longer recruitment period or extra sites in case it is.",
      );
    }
  }

  if (result.clusters && !caseControl) {
    // A cluster design is limited by its clusters as much as by its participants.
    const perCluster = total / result.clusters;
    consequences.push(
      ratio < 1
        ? `The plan needs ${fmtInt(result.clusters)} clusters of about ${fmt(perCluster, 1)} ${basis === "records" ? "participants" : basis}; ${fmtInt(achievable)} would fill about ${fmtInt(Math.floor(achievable / perCluster))} of them.`
        : `The plan also needs ${fmtInt(result.clusters)} clusters, of about ${fmt(perCluster, 1)} ${basis === "records" ? "participants" : basis} each. Check that this many clusters will take part: more participants in each cannot fully make up for having fewer clusters.`,
    );
  }

  if (caseControl) {
    // The check above counts cases, which are usually the scarce group.
    consequences.push(
      `The study also needs ${fmtInt(result.groups[1].recruit)} controls, drawn from the same source population as the cases.`,
    );
  }

  let benchmark: string | null = null;
  if (!fromRecords && perSiteMonth !== null && !caseControl && ctx.trial !== false) {
    const b = RECRUITMENT_BENCHMARK;
    benchmark =
      perSiteMonth > b.upperQuartilePerSiteMonth
        ? `You are assuming ${fmt(perSiteMonth, 1)} recruits per site per month. In a review of ${b.trials} publicly funded UK trials the median was ${b.medianPerSiteMonth} per site per month, three-quarters recruited fewer than ${b.upperQuartilePerSiteMonth}, and only ${b.reachedTargetPct}% reached their final target (${b.citation}). Check this rate against your own site's records.`
        : `For comparison, a review of ${b.trials} publicly funded UK trials found a median of ${b.medianPerSiteMonth} recruits per site per month, and ${b.reachedTargetPct}% reached their final target (${b.citation}).`;
  }

  // Recruitment arithmetic leads up to the verdict; for records the verdict comes first.
  const summary =
    (fromRecords ? `${headline} ${workings}` : `${workings} ${headline}`) +
    (consequences.length ? ` ${consequences.join(" ")}` : "");

  return {
    ok: true,
    basis,
    required,
    perMonth,
    perSiteMonth,
    achievable,
    ratio,
    verdict,
    monthsNeeded,
    sitesNeeded,
    analysable: Math.floor(analysable),
    assessment,
    headline,
    workings,
    consequences,
    options,
    benchmark,
    summary,
  };
}

export interface Reach {
  ok: true;
  /** Participants expected in the time available, or records that can be used. */
  achievable: number;
  perMonth: number | null;
  workings: string;
}

/**
 * How many participants (or records) the study can expect, on its own — for
 * designs with no calculated target to compare it with, or before the
 * calculation is complete.
 */
export function estimateReach(
  feasibility: FeasibilityState,
  state: CalcState,
  ctx: CalcContext = {},
): Reach | FeasibilityIncomplete {
  const v = feasibility.values;
  const missing: string[] = [];
  const errors: string[] = [];
  const caseControl = state.method === "caseControl";
  const cases = caseControl || ctx.unit === "cases";
  if (feasibility.mode === "records") {
    const basis = caseControl ? "cases" : (ctx.unit ?? "records");
    const records = read(v, "records", `The number of ${basis} available`, missing, errors, 1, 1e9);
    // A calculation carries its own allowance for unusable records; without
    // one, the share that can be used is asked for here.
    const usable =
      state.method === "none" ? read(v, "usable", "The percentage with usable data", missing, errors, 1, 100) : 100;
    if (missing.length || errors.length) return { ok: false, missing, errors };
    const achievable = Math.floor((records * usable) / 100);
    return {
      ok: true,
      achievable,
      perMonth: null,
      workings:
        state.method === "none"
          ? `${fmtInt(records)} ${basis} available × ${fmt(usable, 1)}% with usable data = about ${fmtInt(achievable)}.`
          : `${fmtInt(records)} ${basis} available.`,
    };
  }
  const sites = read(v, "sites", "The number of sites", missing, errors, 1, 10000);
  const eligible = read(v, "perSiteMonth", "The number eligible per site per month", missing, errors, 0.01, 1e6);
  const takePart = read(v, "takePart", "The percentage who will take part", missing, errors, 1, 100);
  const months = read(v, "months", "The number of months", missing, errors, 0.1, 1200);
  if (missing.length || errors.length) return { ok: false, missing, errors };
  const perMonth = (sites * eligible * takePart) / 100;
  const achievable = Math.floor(perMonth * months + 1e-9);
  return {
    ok: true,
    achievable,
    perMonth,
    workings: `${fmtInt(sites)} ${sites === 1 ? "site" : "sites"} × ${fmt(eligible, 1)} eligible ${cases ? "cases" : "people"} per site per month × ${fmt(takePart, 1)}% taking part = about ${fmt(perMonth, 1)} ${cases ? "cases" : (ctx.unit ?? "participants")} per month, or ${fmtInt(achievable)} in ${fmt(months, 1)} months.`,
  };
}

/** The feasibility check as plain lines for the plan text sent to the AI. */
export function describeFeasibility(
  feasibility: FeasibilityState | null | undefined,
  state: CalcState,
  ctx: CalcContext = {},
): string[] {
  if (!feasibility) return [];
  const label = feasibility.mode === "records" ? "existing data" : "prospective recruitment";
  const result = calculate(state, ctx);
  if (!result.ok) {
    // No calculated target to compare with: report what the study can expect to reach.
    const reach = estimateReach(feasibility, state, ctx);
    return reach.ok ? [`Expected sample (${label}): ${reach.workings}`] : [];
  }
  const f = assessFeasibility(feasibility, state, result, ctx);
  if (!f.ok) return ["Feasibility check: not completed."];
  return [`Feasibility check (${label}): ${f.summary}`];
}
