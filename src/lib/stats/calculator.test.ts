// End-to-end checks of the calculator: typed inputs in, group sizes out,
// compared with independent implementations (statsmodels / SciPy integer
// searches and textbook closed forms; regenerate with
// python scripts/stats_reference_calculator.py) and with familiar published values.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  type CalcState,
  COMMON_DEFAULTS,
  asCalcState,
  assessAt,
  calculate,
  defaultCalcState,
  describeCalculation,
  parseNumber,
  sampleWording,
} from "./calculator";
import { METHODS, type MethodId, type Values, exampleFor, visibleCalcFields } from "./methods";

interface RefCase {
  name: string;
  state: CalcState;
  analysed: number[] | null;
  recruit?: number[];
  source: string;
  events?: number;
  clusters?: number[];
  rule?: number;
  total?: number;
  needSe?: number;
  needSp?: number;
}

const cases = JSON.parse(
  readFileSync(new URL("./__fixtures__/calculator.json", import.meta.url), "utf8"),
) as RefCase[];

function run(c: RefCase) {
  const state: CalcState = { ...c.state, common: { ...COMMON_DEFAULTS, ...c.state.common } };
  const out = calculate(state);
  assert.ok(out.ok, `${c.name}: ${out.ok ? "" : JSON.stringify(out.errors)}`);
  return out;
}

test(`calculator matches independent references (${cases.length} designs)`, () => {
  for (const c of cases) {
    const out = run(c);
    if (c.analysed) {
      assert.deepEqual(out.groups.map((g) => g.analysed), c.analysed, `${c.name} — analysed (${c.source})`);
    }
    if (c.recruit) {
      assert.deepEqual(out.groups.map((g) => g.recruit), c.recruit, `${c.name} — recruit`);
    }
    if (c.total !== undefined) assert.equal(out.totalAnalysed, c.total, `${c.name} — total`);
    if (c.events !== undefined) assert.equal(out.events, c.events, `${c.name} — events`);
    if (c.clusters) assert.deepEqual(out.groups.map((g) => g.clusters), c.clusters, `${c.name} — clusters`);
    if (c.rule !== undefined) {
      const rule = out.derived.find((d) => d.label === "Decision rule");
      assert.ok(rule?.value.includes(` ${c.rule} of `), `${c.name} — rule: ${rule?.value}`);
    }
    if (c.needSe !== undefined) {
      assert.ok(out.statement.includes(`${c.needSe} participants with the target condition`), `${c.name}: ${out.statement}`);
      assert.ok(out.statement.includes(`${c.needSp} without it`), `${c.name}: ${out.statement}`);
    }
  }
});

test("every result is internally consistent", () => {
  for (const c of cases) {
    const out = run(c);
    assert.equal(out.totalAnalysed, out.groups.reduce((s, g) => s + g.analysed, 0), c.name);
    assert.ok(out.totalRecruit >= out.totalAnalysed, c.name);
    for (const g of out.groups) assert.ok(g.recruit >= g.analysed && Number.isInteger(g.recruit), c.name);
    assert.ok(out.statement.length > 60 && !/NaN|undefined|Infinity/.test(out.statement), `${c.name}: ${out.statement}`);
    if (out.achievedPower !== undefined) {
      const target = Number(c.state.common.power ?? COMMON_DEFAULTS.power) / 100;
      assert.ok(out.achievedPower >= target - 1e-9, `${c.name}: achieved ${out.achievedPower}`);
      assert.ok(out.achievedPower < target + 0.12, `${c.name}: far above target (${out.achievedPower})`);
    }
    if (out.sensitivity) {
      const current = out.sensitivity.rows.find((r) => r.current);
      assert.ok(current, c.name);
      assert.ok(current.cells.includes(out.totalRecruit), `${c.name}: sensitivity ${current.cells} vs ${out.totalRecruit}`);
    }
  }
});

test("familiar published values", () => {
  const n = (method: MethodId, inputs: Values, common: Values = {}) => {
    const out = calculate({ method, hypothesis: "superiority", common: { ...COMMON_DEFAULTS, ...common }, inputs: { [method]: inputs } });
    assert.ok(out.ok, JSON.stringify(out));
    return out;
  };
  // Cohen's "medium" effect, the textbook 64 per group (128 in total).
  assert.equal(n("twoMeans", { diff: "0.5", sd: "1" }).totalAnalysed, 128);
  // One-way ANOVA, 3 groups, f = 0.25: 159 in total (not the 129 of a naive z formula).
  assert.equal(n("anova", { effectInput: "f", groups: "3", f: "0.25" }).totalAnalysed, 159);
  // A'Hern single-stage design: 20% vs 40%, one-sided 5%, 80% power: 12 or more of 35.
  const ahern = n("oneProportion", { p0: "20", p1: "40" }, { sides: "1" });
  assert.equal(ahern.totalAnalysed, 35);
  assert.match(ahern.statement, /12 or more of the 35 participants/);
  // DAPA-HF: hazard ratio 0.80, 90% power, two-sided 5%: 844 events (845 rounding up).
  const dapa = n("timeToEvent", { hr: "0.8", eventInput: "percent", pEventRef: "15" }, { power: "90" });
  assert.equal(dapa.events, 845);
  // The sample is the smallest expected to deliver those 845 events, and says so.
  assert.equal(dapa.totalAnalysed, 6216);
  assert.equal(dapa.derived.find((d) => d.label === "Events expected at this sample size")?.value, "845");
  // Case-control wording counts cases and controls, not "groups".
  const cc = n("caseControl", { pRef: "20", or: "2" }, { ratioIdx: "1", ratioRef: "2" });
  assert.match(cc.statement, /This requires 126 cases and 252 controls \(378 participants in total\)\./);
  // pmsampsize documentation example: 662 participants.
  assert.equal(n("predictionModel", { prev: "17.4", params: "24", r2Input: "known", r2: "0.288" }).totalAnalysed, 662);
  // The survey classic: 50% ± 5 points at 95% confidence.
  assert.equal(n("estimateProportion", { p: "50", margin: "5" }).totalAnalysed, 385);
});

test("dropout is applied per group and totals add up", () => {
  const out = calculate({
    method: "twoMeans",
    hypothesis: "superiority",
    common: { ...COMMON_DEFAULTS, power: "90", dropout: "15" },
    inputs: { twoMeans: { diff: "10", sd: "30" } },
  });
  assert.ok(out.ok);
  assert.deepEqual(out.groups.map((g) => g.analysed), [191, 191]);
  assert.deepEqual(out.groups.map((g) => g.recruit), [225, 225]);
  assert.equal(out.totalRecruit, 450);
  assert.match(out.statement, /Allowing for 15% dropout or loss to follow-up, 450 participants will be recruited/);
});

test("missing inputs are reported as incomplete, bad inputs as errors", () => {
  const empty = calculate(defaultCalcState("twoMeans"));
  assert.ok(!empty.ok && empty.incomplete);
  assert.deepEqual(empty.errors.map((e) => e.field).sort(), ["diff", "sd"]);

  const bad = calculate({ ...defaultCalcState("twoProportions"), inputs: { twoProportions: { pRef: "30", pIdx: "130" } } });
  assert.ok(!bad.ok && !bad.incomplete);
  assert.match(bad.errors[0].message, /less than 100/);

  const same = calculate({ ...defaultCalcState("twoProportions"), inputs: { twoProportions: { pRef: "30", pIdx: "30" } } });
  assert.ok(!same.ok && /no difference to detect/.test(same.errors[0].message));

  const beyond = calculate({
    ...defaultCalcState("twoMeans"),
    hypothesis: "noninferiority",
    inputs: { twoMeans: { margin: "3", trueDiff: "-4", sd: "10" } },
  });
  assert.ok(!beyond.ok && /non-inferiority could not be shown/.test(beyond.errors[0].message));

  const none = calculate(defaultCalcState("none"));
  assert.ok(!none.ok && none.errors.length === 0);
});

test("every method's worked example computes, for every aim it offers", () => {
  for (const m of METHODS) {
    if (m.kind === "none") continue;
    for (const h of m.hypotheses) {
      const where = `${m.id}/${h}`;
      // "Show it is not worse" needs a margin, so it cannot borrow the example for a difference.
      if (h !== "superiority") assert.ok(m.examples?.[h], `${where}: no example of its own`);
      const example = exampleFor(m, h);
      const state: CalcState = {
        method: m.id,
        hypothesis: h,
        common: { ...COMMON_DEFAULTS, ...(example.common ?? {}) },
        inputs: { [m.id]: example.values },
      };
      const out = calculate(state);
      assert.ok(out.ok, `${where}: ${out.ok ? "" : JSON.stringify(out.errors)}`);
      assert.ok(out.totalRecruit > 0 && out.totalRecruit < 1e6, `${where}: ${out.totalRecruit}`);
      assert.ok(describeCalculation(state).length >= 3, where);
      assert.ok(example.note.length > 20, where);
      // The example fills boxes that are on screen for this aim, and nothing else.
      const shown = visibleCalcFields(m, example.values, h).map((f) => f.key);
      assert.ok(shown.length > 0, where);
      for (const key of Object.keys(example.values)) assert.ok(shown.includes(key), `${where}: "${key}" is not shown`);
    }
  }
});

test("studies of existing records speak of the number needed, not of recruitment", () => {
  const state: CalcState = {
    method: "twoProportions",
    hypothesis: "superiority",
    common: { ...COMMON_DEFAULTS, dropout: "10" },
    inputs: { twoProportions: { pRef: "10", effectAs: "percent", pIdx: "20" } },
  };
  const names = { idx: "exposed", ref: "unexposed" };
  const recruited = calculate(state, { names, trial: false });
  const records = calculate(state, { names, trial: false, existingData: true });
  assert.ok(recruited.ok && records.ok);
  // Only the wording differs.
  assert.deepEqual(records.groups, recruited.groups);
  assert.match(recruited.statement, /Allowing for 10% dropout or loss to follow-up, 444 participants will be recruited \(222 exposed, 222 unexposed\)\.$/);
  assert.match(records.statement, /Allowing for 10% with missing or unusable data, 444 participants will be needed \(222 exposed, 222 unexposed\)\.$/);
  assert.ok(!/recruit|dropout/i.test(records.statement));
  assert.equal(recruited.sensitivity!.caption, "Total to recruit if the assumptions change");
  assert.equal(records.sensitivity!.caption, "Total needed if the assumptions change");
  const lines = describeCalculation(state, { names, existingData: true }).join("\n");
  assert.match(lines, /Groups: Exposed — 199 analyzed, 222 needed; Unexposed — 199 analyzed, 222 needed\. Total needed: 444\./);
  assert.equal(sampleWording({}).each, "to recruit");
  assert.equal(sampleWording({ existingData: true }).each, "needed");

  // Surveys: people are approached; records are simply needed.
  const survey: CalcState = { ...defaultCalcState("estimateProportion"), inputs: { estimateProportion: { p: "50", margin: "5" } } };
  survey.common = { ...survey.common, dropout: "20" };
  const approached = calculate(survey);
  const fromRecords = calculate(survey, { existingData: true });
  assert.ok(approached.ok && fromRecords.ok);
  assert.match(approached.statement, /Allowing for 20% non-response or unusable data, 482 participants will be approached\.$/);
  assert.match(fromRecords.statement, /Allowing for 20% with missing or unusable data, 482 participants will be needed\.$/);
});

test("studies of groups or regions are counted in those units", () => {
  const regions = { existingData: true, unit: "groups or regions" };
  const corr: CalcState = { ...defaultCalcState("correlation"), inputs: { correlation: { r: "0.4" } } };
  const out = calculate(corr, regions);
  assert.ok(out.ok);
  assert.equal(out.unit, "groups or regions");
  assert.deepEqual(out.groups.map((g) => g.label), ["Groups or regions"]);
  assert.match(out.statement, /This requires 47 groups or regions\.$/);
  assert.match(describeCalculation(corr, regions).join("\n"), /Groups: Groups or regions — 47 analyzed, 47 needed\. Total needed: 47\./);
  // The numbers are those of the same calculation for people.
  const people = calculate(corr);
  assert.ok(people.ok && people.totalAnalysed === 47 && people.unit === "participants");
  assert.match(assessAt(corr, 30, regions)!.lines[0], /^With 30 groups or regions in the analysis/);

  const mean: CalcState = { ...defaultCalcState("estimateMean"), inputs: { estimateMean: { sd: "10", margin: "2" } } };
  const est = calculate(mean, regions);
  assert.ok(est.ok);
  assert.equal(est.unit, "groups or regions");
  assert.match(est.statement, /^A sample of 97 groups or regions allows a mean to be estimated/);
  assert.ok(!est.statement.includes("participants"));
  assert.match(assessAt(mean, 50, regions)!.lines[0], /^With 50 groups or regions the margin of error/);
  // Comparisons of two sets of regions are worded the same way.
  const two = calculate({ ...defaultCalcState("twoMeans"), inputs: { twoMeans: { diff: "5", sd: "10" } } }, regions);
  assert.ok(two.ok && /This requires 64 groups or regions in the intervention group and 64 in the control group/.test(two.statement));
});

test("assessAt: power and detectable effect at a given sample size", () => {
  const state: CalcState = {
    method: "twoMeans",
    hypothesis: "superiority",
    common: { ...COMMON_DEFAULTS },
    inputs: { twoMeans: { diff: "5", sd: "10" } },
  };
  // At the planned size the power is the planned power and the detectable effect the planned effect.
  const planned = assessAt(state, 128);
  assert.ok(planned && Math.abs(planned.power! - 0.8015) < 0.001);
  assert.match(planned.detectable!, /difference in means of 4\.99 /); // 64 per group gives 80.15%
  // Half the sample: about 51% power; detectable difference about 7.1.
  const half = assessAt(state, 64);
  assert.ok(half && half.power! > 0.5 && half.power! < 0.52);
  assert.match(half.detectable!, /difference in means of 7\.1/);
  // Tiny samples cannot reach the planned power for any proportion difference.
  const props: CalcState = {
    method: "twoProportions",
    hypothesis: "superiority",
    common: { ...COMMON_DEFAULTS },
    inputs: { twoProportions: { pRef: "30", pIdx: "20" } },
  };
  const tiny = assessAt(props, 8);
  assert.ok(tiny && tiny.detectable === null);
  // Non-inferiority is shown rather than detected, and a smaller sample needs a wider margin.
  const ni: CalcState = {
    method: "twoProportions",
    hypothesis: "noninferiority",
    common: { ...COMMON_DEFAULTS },
    inputs: { twoProportions: { pRef: "80", pIdx: "80", margin: "10", outcomeIs: "good" } },
  };
  const fewer = assessAt(ni, 194)!;
  assert.match(fewer.lines[0], /^With 194 participants in the analysis, the power to show non-inferiority would be 4\d%\.$/);
  assert.match(fewer.lines[1], /^At 80% power, that sample would need a non-inferiority margin of 16\.\d percentage points or wider\.$/);
  // Estimation methods report the achievable precision.
  const survey: CalcState = { ...defaultCalcState("estimateProportion"), inputs: { estimateProportion: { p: "50", margin: "5" } } };
  assert.match(assessAt(survey, 100)!.lines[0], /±9\.8 percentage points/);
  // Prediction models report what the sample can support.
  const model: CalcState = { ...defaultCalcState("predictionModel"), inputs: { predictionModel: { prev: "17.4", params: "24", r2Input: "known", r2: "0.288" } } };
  const m = assessAt(model, 331)!;
  assert.match(m.lines[1], /at most 12 candidate predictor parameters/);
});

test("number parsing accepts the ways people type numbers", () => {
  assert.equal(parseNumber("12.5"), 12.5);
  assert.equal(parseNumber("12,5"), 12.5);
  assert.equal(parseNumber("1,250"), 1250);
  assert.equal(parseNumber("1,250,000"), 1250000);
  assert.equal(parseNumber(" 40 % "), 40);
  assert.equal(parseNumber(".5"), 0.5);
  assert.equal(parseNumber("-3"), -3);
  assert.ok(Number.isNaN(parseNumber("abc")));
  assert.ok(Number.isNaN(parseNumber("")));
  assert.ok(Number.isNaN(parseNumber("1.2.3")));
});

test("stored state is read back safely", () => {
  assert.equal(asCalcState(null), null);
  assert.equal(asCalcState({ foo: 1 }), null);
  const s = asCalcState({ method: "nonsense", hypothesis: "equivalence" });
  assert.ok(s && s.method === "none" && s.hypothesis === "superiority");
  const t = asCalcState({ method: "timeToEvent", hypothesis: "equivalence", common: { power: "90" } });
  assert.ok(t && t.hypothesis === "superiority" && t.common.power === "90" && t.common.alpha === "0.05");
});
