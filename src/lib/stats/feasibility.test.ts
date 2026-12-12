import assert from "node:assert/strict";
import { test } from "node:test";

import { type CalcContext, type CalcState, COMMON_DEFAULTS, calculate, defaultCalcState } from "./calculator";
import {
  type FeasibilityState,
  asFeasibilityState,
  assessFeasibility,
  defaultFeasibilityState,
  describeFeasibility,
  estimateReach,
} from "./feasibility";

const trial: CalcState = {
  method: "twoMeans",
  hypothesis: "superiority",
  common: { ...COMMON_DEFAULTS, power: "90", dropout: "15" },
  inputs: { twoMeans: { diff: "10", sd: "30" } },
};

function check(state: CalcState, f: FeasibilityState, ctx: CalcContext = {}) {
  const result = calculate(state, ctx);
  assert.ok(result.ok);
  return { result, out: assessFeasibility(f, state, result, ctx) };
}

test("recruitment arithmetic and the consequences of a shortfall", () => {
  // Needs 450 recruits. 2 sites × 12 eligible × 50% = 12 a month; 18 months = 216.
  const { out } = check(trial, { mode: "recruit", values: { sites: "2", perSiteMonth: "12", takePart: "50", months: "18" } });
  assert.ok(out.ok);
  assert.equal(out.required, 450);
  assert.equal(out.perMonth, 12);
  assert.equal(out.achievable, 216);
  assert.equal(out.verdict, "far");
  assert.equal(Math.ceil(out.monthsNeeded!), 38); // 450 / 12 = 37.5
  assert.equal(out.sitesNeeded, 5); // 450 / (6 × 18) = 4.2
  assert.equal(out.analysable, 183); // 216 × 0.85
  // 183 analysed gives about 61% power for d = 1/3.
  assert.ok(out.assessment && out.assessment.power! > 0.6 && out.assessment.power! < 0.63, String(out.assessment?.power));
  assert.match(out.headline, /Not feasible as planned: about 216 participants expected, only 48% of the 450 needed/);
  assert.ok(out.consequences.some((c) => /would take about 38 months rather than 18/.test(c)));
  assert.ok(out.options.some((o) => /about 5 sites/.test(o)));
  assert.ok(out.options.some((o) => /Cutting dropout from 15% to 10% would reduce the number to recruit to 426/.test(o)));
  // 191 per group / 0.90 = 213 per group, so 426 (dropout is applied per group).
  // 6 recruits per site per month is above the upper quartile of the benchmark.
  assert.match(out.benchmark!, /You are assuming 6 recruits per site per month/);
});

test("verdict thresholds", () => {
  const months = (m: string) => check(trial, { mode: "recruit", values: { sites: "2", perSiteMonth: "12", takePart: "50", months: m } }).out;
  const v = (m: string) => {
    const o = months(m);
    assert.ok(o.ok);
    return o.verdict;
  };
  assert.equal(v("45"), "comfortable"); // 540 of 450
  assert.equal(v("38"), "tight"); // 456
  assert.equal(v("30"), "short"); // 360 = 80%
  assert.equal(v("12"), "far"); // 144 = 32%
  const ok = months("45");
  assert.ok(ok.ok && ok.options.length === 0 && /Feasible/.test(ok.headline));
});

test("existing records are set against the number needed, allowance included", () => {
  const cohort: CalcContext = { names: { idx: "exposed", ref: "unexposed" }, trial: false, existingData: true };
  // 382 for the analysis; 450 once 15% with unusable data are allowed for.
  const { out, result } = check(trial, { mode: "records", values: { records: "500" } }, cohort);
  assert.ok(out.ok);
  assert.equal(out.required, result.totalRecruit);
  assert.equal(out.required, 450);
  assert.equal(out.achievable, 500);
  assert.equal(out.analysable, 425); // 500 × 0.85
  assert.equal(out.verdict, "tight");
  assert.equal(out.monthsNeeded, null);
  assert.equal(out.headline, "Just feasible: 500 records available against 450 needed, with little to spare if more turn out to be unusable.");
  assert.equal(out.workings, "The 450 needed are 382 for the analysis plus an allowance for 15% with missing or unusable data.");
  assert.ok(out.consequences.some((c) => /Check a sample of the records/.test(c)));
  // Nothing in a records-based check speaks of recruiting.
  assert.ok(!/recruit|dropout/i.test(out.summary), out.summary);
  // The allowance is the calculator's: a percentage left over in the form is not applied again.
  const again = check(trial, { mode: "records", values: { records: "500", usable: "50" } }, cohort).out;
  assert.ok(again.ok && again.achievable === 500);

  const short = check(trial, { mode: "records", values: { records: "360" } }, cohort).out;
  assert.ok(short.ok);
  assert.equal(short.verdict, "short"); // 80% of 450
  assert.equal(short.headline, "Short of the target: 360 records available, 80% of the 450 needed.");
  assert.match(short.consequences[0], /^With 306 participants in the analysis, the power to detect the planned effect would be 8\d%\./);
  assert.ok(short.options.some((o) => /Add further years or further sources of data/.test(o)));
  assert.ok(short.options.some((o) => /cut from 15% to 10%, the number needed would fall to 426/.test(o)));
  // A crossover is a way out for a trial, not for a study of existing records.
  assert.ok(!short.options.some((o) => /crossover|recruit/i.test(o)), short.options.join(" | "));
  const asTrial = check(trial, { mode: "recruit", values: { sites: "1", perSiteMonth: "10", takePart: "50", months: "12" } }).out;
  assert.ok(asTrial.ok && asTrial.options.some((o) => /crossover/.test(o)));

  // Without an allowance the check says so.
  const bare = check({ ...trial, common: { ...trial.common, dropout: "0" } }, { mode: "records", values: { records: "500" } }, cohort).out;
  assert.ok(bare.ok && bare.required === 382 && bare.verdict === "comfortable");
  assert.equal(bare.workings, "The 382 needed make no allowance for records with missing or unusable data.");
});

test("studies of groups or regions are checked in those units", () => {
  const regions: CalcContext = { existingData: true, unit: "groups or regions" };
  const eco: CalcState = { ...defaultCalcState("correlation"), inputs: { correlation: { r: "0.4" } } };
  const { out } = check(eco, { mode: "records", values: { records: "30" } }, regions);
  assert.ok(out.ok);
  assert.equal(out.basis, "groups or regions");
  assert.equal(out.required, 47);
  assert.equal(out.headline, "Not feasible as planned: 30 groups or regions available, only 64% of the 47 needed.");
  assert.match(out.consequences[0], /^With 30 groups or regions in the analysis/);
  assert.match(out.consequences[1], /smallest effect that sample could detect is a correlation of 0\.\d+/);
});

test("case-control studies are limited by cases", () => {
  const cc: CalcState = {
    method: "caseControl",
    hypothesis: "superiority",
    common: { ...COMMON_DEFAULTS, ratioIdx: "1", ratioRef: "2" },
    inputs: { caseControl: { pRef: "20", or: "2" } },
  };
  // 126 cases and 252 controls. 3 eligible cases a month × 80% for 24 months = 57 cases.
  const { out } = check(cc, { mode: "recruit", values: { sites: "1", perSiteMonth: "3", takePart: "80", months: "24" } });
  assert.ok(out.ok);
  assert.equal(out.basis, "cases");
  assert.equal(out.required, 126);
  assert.equal(out.achievable, 57);
  assert.equal(out.analysable, 171); // 57 cases + 114 controls
  assert.ok(out.options.some((o) => /more controls per case/.test(o) && /with 4 controls per case/.test(o)));
  assert.equal(out.benchmark, null);
  // Cases are counted, and the controls they need are not forgotten.
  assert.ok(out.consequences.includes("The study also needs 252 controls, drawn from the same source population as the cases."));

  const fromRegistry = check(cc, { mode: "records", values: { records: "200" } }, { existingData: true }).out;
  assert.ok(fromRegistry.ok);
  assert.equal(fromRegistry.basis, "cases");
  assert.equal(fromRegistry.required, 126);
  assert.equal(fromRegistry.analysable, 600); // 200 cases + 400 controls
  assert.equal(fromRegistry.headline, "Feasible: 200 cases available, 126 needed.");
  assert.ok(fromRegistry.consequences.some((c) => /also needs 252 controls/.test(c)));
});

test("cluster designs are limited by their clusters", () => {
  const cluster: CalcState = {
    method: "twoProportions",
    hypothesis: "superiority",
    common: { ...COMMON_DEFAULTS, dropout: "10", cluster: "yes", clusterSize: "20", icc: "0.05" },
    inputs: { twoProportions: { pRef: "30", effectAs: "percent", pIdx: "20" } },
  };
  // 58 clusters of 20 in the analysis; 1,290 to recruit.
  const few = check(cluster, { mode: "recruit", values: { sites: "12", perSiteMonth: "4", takePart: "50", months: "12" } });
  assert.ok(few.out.ok);
  assert.equal(few.result.clusters, 58);
  assert.equal(few.out.required, 1290);
  assert.equal(few.out.achievable, 288);
  assert.ok(
    few.out.consequences.includes("The plan needs 58 clusters of about 22.2 participants; 288 would fill about 12 of them."),
    few.out.consequences.join(" | "),
  );
  assert.ok(few.out.options.some((o) => /More clusters with fewer participants in each/.test(o)));
  const enough = check(cluster, { mode: "recruit", values: { sites: "60", perSiteMonth: "4", takePart: "50", months: "12" } }).out;
  assert.ok(enough.ok && enough.verdict !== "far" && enough.verdict !== "short");
  assert.ok(enough.consequences.some((c) => /^The plan also needs 58 clusters, of about 22\.2 participants each\./.test(c)));
});

test("what a study can expect when there is no calculated target", () => {
  const none = defaultCalcState("none");
  const records = estimateReach({ mode: "records", values: { records: "200", usable: "80" } }, none);
  assert.ok(records.ok);
  assert.equal(records.achievable, 160);
  assert.equal(records.workings, "200 records available × 80% with usable data = about 160.");
  // A calculation brings its own allowance for unusable records, so none is taken here.
  const pending = estimateReach({ mode: "records", values: { records: "200", usable: "80" } }, defaultCalcState("twoMeans"));
  assert.ok(pending.ok && pending.achievable === 200 && pending.workings === "200 records available.");
  const regions = estimateReach({ mode: "records", values: { records: "40" } }, none, { unit: "groups or regions" });
  assert.ok(regions.ok && regions.workings === "40 groups or regions available × 100% with usable data = about 40.");
  const recruit = estimateReach({ mode: "recruit", values: { sites: "1", perSiteMonth: "6", takePart: "50", months: "6" } }, none);
  assert.ok(recruit.ok && recruit.achievable === 18 && recruit.perMonth === 3);
  const empty = estimateReach(defaultFeasibilityState("records"), none);
  assert.ok(!empty.ok && empty.missing.join() === "records");
  // Studies that count cases say so.
  const cases = estimateReach({ mode: "recruit", values: { sites: "2", perSiteMonth: "5", takePart: "80", months: "12" } }, none, { unit: "cases" });
  assert.ok(cases.ok);
  assert.equal(cases.workings, "2 sites × 5 eligible cases per site per month × 80% taking part = about 8 cases per month, or 96 in 12 months.");
});

test("incomplete and invalid inputs", () => {
  const { out } = check(trial, defaultFeasibilityState());
  assert.ok(!out.ok);
  assert.deepEqual(out.missing.sort(), ["months", "perSiteMonth", "takePart"]);
  const bad = check(trial, { mode: "recruit", values: { sites: "2", perSiteMonth: "12", takePart: "150", months: "18" } }).out;
  assert.ok(!bad.ok && bad.errors.length === 1);
  assert.equal(asFeasibilityState(null), null);
  assert.equal(asFeasibilityState({ mode: "weird" })?.mode, "recruit");
});

test("plan text", () => {
  const lines = describeFeasibility({ mode: "recruit", values: { sites: "2", perSiteMonth: "12", takePart: "50", months: "18" } }, trial);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^Feasibility check \(prospective recruitment\): 2 sites × 12 eligible people per site per month × 50% taking part = about 12 participants per month, or 216 in 18 months\./);
  assert.deepEqual(describeFeasibility(null, trial), []);
});
