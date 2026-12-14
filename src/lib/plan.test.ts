// The wizard's logic: which questions apply to which study, which sample-size
// calculation fits which design, and what the AI is told.

import assert from "node:assert/strict";
import { test } from "node:test";

import { DESIGNS, designInfo, designOptionGroups, withArticle } from "./designs";
import { protocolOutline, protocolSectionTitles, reviewChecklist } from "./designPrompts";
import {
  calcContextFor,
  feasibilityModeFor,
  initialCalcState,
  planCalcState,
  sampleSizeLines,
  suggestMethod,
} from "./planCalc";
import { applyClientSave } from "./planStore";
import { buildPlanText, planFingerprint, protocolFingerprint, textFingerprint } from "./planText";
import { COMMON_DEFAULTS, METHODS, calculate, methodSpec } from "./stats";
import {
  type PlanData,
  STEPS,
  allFields,
  asPlanData,
  emptyPlan,
  findField,
  planContext,
  planProgress,
  stepProgress,
  visibleFields,
} from "./steps";

const RCT = "Randomized controlled trial — parallel groups";
const OUTCOMES = ["Continuous", "Binary", "Categorical", "Ordinal", "Count / rate", "Time-to-event (survival)"];

function plan(answers: PlanData["answers"], extra: Partial<PlanData> = {}): PlanData {
  return { ...emptyPlan(), answers, ...extra };
}

function study(design: string, outcome?: string, more: PlanData["answers"] = {}): PlanData {
  return plan({
    ...more,
    design: { design, ...(more.design ?? {}) },
    definitions: { ...(outcome ? { primaryOutcomeType: outcome } : {}), ...(more.definitions ?? {}) },
  });
}

const keys = (data: PlanData, stepId: string) =>
  visibleFields(data, STEPS.find((s) => s.id === stepId)!).map((f) => f.key);

// ───────────────────────── wizard definition ─────────────────────────

test("answers stored by earlier versions are still valid options", () => {
  const opts = (stepId: string, key: string) => STEPS.find((s) => s.id === stepId)!.fields.find((f) => f.key === key)!.options!;
  const legacy: [string, string, string[]][] = [
    ["design", "design", [
      "Randomized controlled trial — parallel groups", "Randomized controlled trial — crossover", "Cluster randomized trial",
      "Cohort study — prospective", "Cohort study — retrospective", "Case-control study", "Cross-sectional study / survey",
      "Case series / case report", "Diagnostic accuracy study", "Systematic review / meta-analysis", "Qualitative study",
    ]],
    ["question", "questionType", [
      "Descriptive (what is happening?)", "Associational / correlational", "Causal / interventional (does X change Y?)",
      "Predictive / prognostic", "Diagnostic (test accuracy)",
    ]],
    ["question", "direction", [
      "Superiority (expect a difference)", "Non-inferiority (no worse than)", "Equivalence (about the same)", "Exploratory (no specific direction)",
    ]],
    ["design", "dataSource", ["Collecting new primary data", "Using existing / secondary data (registry, records)", "Both new and existing data"]],
    ["design", "blinding", ["Open-label (no blinding)", "Single-blind", "Double-blind", "Not applicable"]],
    ["definitions", "primaryOutcomeType", OUTCOMES],
    ["definitions", "exposureType", ["Binary (two levels)", "Categorical (>2 levels)", "Ordinal", "Continuous", "Count", "Not applicable"]],
    ["sampleSize", "effectBasis", [
      "Pilot / preliminary data", "Published literature", "Minimal clinically important difference (MCID)",
      "Conventional small/medium/large (Cohen)", "Expert opinion / best guess",
    ]],
    ["analysis", "primaryTest", [
      "Independent-samples t-test", "Paired t-test", "One-way ANOVA", "Repeated-measures ANOVA", "Mann–Whitney U / Wilcoxon",
      "Chi-square test", "Fisher's exact test", "Linear regression", "Logistic regression", "Poisson / negative binomial regression",
      "Cox proportional-hazards regression", "Kaplan–Meier / log-rank", "Mixed-effects model", "Correlation (Pearson / Spearman)",
    ]],
    ["analysis", "adjustment", [
      "Unadjusted (simple comparison)", "Multivariable regression adjustment", "Stratified analysis", "Propensity-score methods", "Matching", "Not applicable",
    ]],
    ["analysis", "missingData", ["Complete-case analysis", "Multiple imputation", "Mixed model (uses all available data)", "Last observation carried forward", "Not anticipated"]],
  ];
  for (const [stepId, key, values] of legacy) {
    for (const v of values) assert.ok(opts(stepId, key).includes(v), `${stepId}.${key}: ${v}`);
  }
});

test("the wizard definition is well formed", () => {
  assert.deepEqual(STEPS.map((s) => s.id), ["question", "literature", "design", "participants", "definitions", "sampleSize", "analysis"]);
  for (const step of STEPS) {
    const seen = new Set<string>();
    for (const f of step.fields) {
      assert.ok(!seen.has(f.key), `duplicate key ${step.id}.${f.key}`);
      seen.add(f.key);
      if (f.type === "select" || f.type === "multiselect") {
        assert.ok(f.options && f.options.length >= 2, `${step.id}.${f.key} needs options`);
        assert.equal(new Set(f.options).size, f.options.length, `${step.id}.${f.key} has duplicate options`);
      }
      if (f.optionGroups) {
        assert.deepEqual(f.optionGroups.flatMap((g) => g.options), f.options, `${step.id}.${f.key} groups`);
      }
    }
  }
  assert.equal(designOptionGroups().flatMap((g) => g.options).length, DESIGNS.length);
  assert.equal(new Set(DESIGNS.map((d) => d.label)).size, DESIGNS.length);
});

test("every design gets a usable set of questions in every step", () => {
  for (const d of DESIGNS) {
    const data = study(d.label, "Binary");
    for (const step of STEPS) {
      const fields = visibleFields(data, step);
      assert.ok(fields.length >= 1, `${d.label}: ${step.id} is empty`);
      for (const f of fields) {
        assert.ok(f.label.length > 2, `${d.label}: ${step.id}.${f.key}`);
        if (f.type === "select" || f.type === "multiselect") assert.ok(f.options!.length >= 2, `${d.label}: ${f.key}`);
        assert.equal(findField(data, step.id, f.key)?.label, f.label);
      }
    }
    // The design is always counted; the outcome type only where it is asked.
    const p = planProgress(data);
    assert.ok(p.total > 10 && p.filled >= 1 && p.filled <= 2, `${d.label}: ${JSON.stringify(p)}`);
  }
});

test("questions follow the study design", () => {
  const rct = study(RCT);
  assert.ok(["randomization", "concealment", "blinding", "comparatorType"].every((k) => keys(rct, "design").includes(k)));
  assert.ok(!keys(rct, "design").includes("controlSource"));
  assert.ok(keys(rct, "definitions").includes("harms") && keys(rct, "analysis").includes("analysisPopulation"));
  assert.equal(findField(rct, "definitions", "confounders")?.label, "Baseline factors to stratify randomization by or adjust for");

  const cc = study("Case-control study");
  assert.ok(["controlSource", "matching"].every((k) => keys(cc, "design").includes(k)));
  assert.ok(!keys(cc, "design").includes("randomization") && !keys(cc, "design").includes("blinding"));
  assert.ok(keys(cc, "participants").includes("controlDefinition"));
  assert.match(findField(cc, "participants", "inclusion")!.label, /Who counts as a case/);
  assert.ok(keys(cc, "definitions").includes("exposureMeasurement") && !keys(cc, "definitions").includes("harms"));

  const dx = study("Diagnostic accuracy study");
  assert.ok(["diagnosticSampling", "verification", "readerBlinding"].every((k) => keys(dx, "design").includes(k)));
  assert.ok(["referenceStandard", "threshold"].every((k) => keys(dx, "definitions").includes(k)));
  assert.equal(findField(dx, "definitions", "exposureName")?.label, "Index test");
  assert.ok(!keys(dx, "definitions").includes("primaryOutcomeType"));

  const review = study("Systematic review / meta-analysis");
  assert.ok(["reviewType", "searchStrategy", "screening", "riskOfBias"].every((k) => keys(review, "design").includes(k)));
  assert.ok(!keys(review, "participants").includes("setting") && !keys(review, "design").includes("dataSource"));
  assert.match(findField(review, "participants", "inclusion")!.label, /Which studies are eligible/);

  const qual = study("Qualitative study");
  assert.ok(["qualApproach", "qualData"].every((k) => keys(qual, "design").includes(k)));
  assert.deepEqual(keys(qual, "definitions"), ["topics"]);
  assert.ok(!keys(qual, "analysis").includes("effectMeasure"));

  const cluster = study("Cluster randomized trial");
  assert.ok(keys(cluster, "analysis").includes("clustering") && !keys(rct, "analysis").includes("clustering"));

  const pilot = study("Pilot / feasibility study");
  assert.ok(["pilotAims", "progression"].every((k) => keys(pilot, "design").includes(k)));
  assert.ok(findField(pilot, "design", "randomization")!.options!.includes("Not randomized (single group)"));
  assert.ok(!findField(rct, "design", "randomization")!.options!.includes("Not randomized (single group)"));
});

test("a pilot study is randomized when the plan says how, and only then", () => {
  const PILOT = "Pilot / feasibility study";
  const pilot = (randomization?: string) =>
    study(PILOT, "Binary", randomization === undefined ? {} : { design: { randomization } });
  const randomizedPilot = pilot("Block randomization (permuted blocks)");
  const singleGroup = pilot("Not randomized (single group)");
  const undecided = pilot("Not yet decided");
  const unanswered = pilot();

  assert.equal(planContext(randomizedPilot).randomized, true);
  assert.equal(planContext(pilot("Minimization")).randomized, true);
  assert.equal(planContext(singleGroup).randomized, false);
  assert.equal(planContext(undecided).randomized, null);
  assert.equal(planContext(unanswered).randomized, null);
  // An answer the student has taken out of the plan says nothing.
  assert.equal(planContext({ ...randomizedPilot, removed: { design: ["randomization"] } }).randomized, null);

  // A randomized pilot is asked how its allocation is concealed, and its
  // baseline factors and adjustment are worded for randomization.
  assert.ok(keys(randomizedPilot, "design").includes("concealment"));
  assert.equal(
    findField(randomizedPilot, "definitions", "confounders")!.label,
    "Baseline factors to stratify randomization by or adjust for",
  );
  assert.equal(findField(randomizedPilot, "analysis", "adjustment")!.label, "Covariate adjustment");
  for (const other of [singleGroup, undecided, unanswered]) {
    assert.ok(keys(other, "design").includes("randomization"));
    assert.ok(!keys(other, "design").includes("concealment"));
    assert.equal(findField(other, "definitions", "confounders")!.label, "Main confounders to account for");
    assert.equal(findField(other, "analysis", "adjustment")!.label, "Confounder handling");
  }

  // The AI is told what the plan says, and not more.
  const designLine = (data: PlanData) => buildPlanText(data).split("\n").find((l) => l.startsWith("Study design:"));
  assert.equal(designLine(randomizedPilot), `Study design: ${PILOT} (randomized).`);
  assert.equal(designLine(singleGroup), `Study design: ${PILOT} (non-randomized intervention study).`);
  for (const open of [undecided, unanswered]) {
    assert.equal(
      designLine(open),
      `Study design: ${PILOT} (intervention study; whether participants will be randomized is not decided yet).`,
    );
  }

  // Other designs are randomized or not by design, whatever the answer says.
  assert.equal(planContext(study(RCT, "Binary", { design: { randomization: "Not yet decided" } })).randomized, true);
  const nonRandomized = study("Non-randomized controlled study (with a comparison group)", "Binary");
  assert.equal(planContext(nonRandomized).randomized, false);
  assert.equal(designLine(nonRandomized), "Study design: Non-randomized controlled study (with a comparison group) (non-randomized intervention study).");
  assert.equal(designLine(study("Cohort study — prospective", "Binary")), "Study design: Cohort study — prospective (no intervention assigned by the investigators).");
  assert.equal(planContext(emptyPlan()).randomized, null);
  assert.ok(!keys(emptyPlan(), "design").includes("concealment"));
});

test("questions follow the type of research question", () => {
  const q = (questionType: string) => plan({ question: { questionType } });
  const labels = (data: PlanData) => Object.fromEntries(visibleFields(data, STEPS[0]).map((f) => [f.key, f.label]));

  const dx = labels(q("Diagnostic (test accuracy)"));
  assert.match(dx.intervention, /Index test/);
  assert.match(dx.comparator, /Reference standard/);
  assert.match(dx.outcome, /Target condition/);
  assert.ok(!("direction" in dx));

  const descriptive = labels(q("Descriptive (what is happening?)"));
  assert.ok(!("intervention" in descriptive) && !("comparator" in descriptive) && "outcome" in descriptive);

  const qualitative = labels(q("Exploratory / qualitative (how or why? experiences and views)"));
  assert.match(qualitative.intervention, /Phenomenon/);
  assert.ok(!("outcome" in qualitative) && !("comparator" in qualitative));

  const causal = labels(q("Causal / interventional (does X change Y?)"));
  assert.ok("direction" in causal && "comparator" in causal);
  // A plan that has not chosen a question type sees the general wording.
  assert.equal(labels(plan({})).intervention, "Intervention / exposure (I)");
});

test("the design help explains the chosen design or suggests one", () => {
  const hint = findField(plan({ question: { questionType: "Diagnostic (test accuracy)" } }), "design", "design")!.help!;
  assert.match(hint, /diagnostic accuracy study/);
  const chosen = findField(study("Case-control study"), "design", "design")!.help!;
  assert.match(chosen, /Efficient for rare outcomes/);
  assert.match(chosen, /STROBE/);
});

test("removed questions and skipped sections do not steer the plan", () => {
  const removed = study(RCT, "Binary", {});
  removed.removed = { design: ["design"] };
  assert.equal(planContext(removed).design, null);
  const skipped = study(RCT, "Binary");
  skipped.skippedSteps = ["design"];
  assert.equal(planContext(skipped).family, null);
  // Hidden questions do not count towards progress.
  const s = STEPS.find((x) => x.id === "design")!;
  assert.ok(stepProgress(study(RCT), s).total < allFields(study(RCT), s).length + 1);
  assert.equal(asPlanData(null).title, "Untitled research plan");
  assert.deepEqual(asPlanData({ answers: null }).answers, {});
});

// ───────────────────────── sample-size suggestions ─────────────────────────

test("every design and outcome type leads somewhere sensible", () => {
  for (const d of DESIGNS) {
    for (const outcome of [undefined, ...OUTCOMES]) {
      const data = study(d.label, outcome);
      const s = suggestMethod(data);
      const where = `${d.label} / ${outcome ?? "no outcome"}`;
      assert.ok(s.reason.length > 20, where);
      const spec = methodSpec(s.method);
      assert.ok(spec.hypotheses.includes(s.hypothesis), where);
      if (s.method === "none") {
        assert.ok(s.guidance || s.needs, `${where}: neither guidance nor a request for more information`);
        if (s.guidance) assert.ok(s.guidance.points.length >= 2 && s.guidance.title.length > 20, where);
      } else {
        assert.equal(s.guidance, null, where);
        // The suggestion is a state the calculator accepts.
        const state = initialCalcState(data);
        assert.equal(state.method, s.method, where);
        const out = calculate(state, calcContextFor(data));
        assert.ok(!out.ok && out.incomplete, `${where}: an empty calculation should only be incomplete`);
      }
      for (const src of s.sources) assert.match(src.doi, /^10\.\d{4,}\//, where);
    }
  }
});

test("the suggested calculation matches the design and outcome", () => {
  const expectations: [string, string | undefined, PlanData["answers"], string][] = [
    [RCT, "Continuous", {}, "twoMeans"],
    [RCT, "Binary", {}, "twoProportions"],
    [RCT, "Time-to-event (survival)", {}, "timeToEvent"],
    [RCT, "Count / rate", {}, "twoRates"],
    [RCT, "Ordinal", {}, "twoMeans"],
    ["Factorial randomized trial", "Binary", {}, "twoProportions"],
    ["Non-randomized controlled study (with a comparison group)", "Continuous", {}, "twoMeans"],
    ["Randomized controlled trial — crossover", "Continuous", {}, "pairedMeans"],
    ["Randomized controlled trial — crossover", "Binary", {}, "pairedProportions"],
    ["Before–after study (same group, no separate control)", "Continuous", {}, "pairedMeans"],
    ["Cluster randomized trial", "Binary", {}, "twoProportions"],
    ["Stepped-wedge cluster randomized trial", "Continuous", {}, "twoMeans"],
    ["Single-arm trial (one group, e.g. phase II)", "Binary", {}, "oneProportion"],
    ["Single-arm trial (one group, e.g. phase II)", "Continuous", {}, "oneMean"],
    ["Cohort study — prospective", "Binary", {}, "twoProportions"],
    ["Cohort study — prospective", "Time-to-event (survival)", {}, "timeToEvent"],
    ["Cohort study — retrospective", "Binary", { question: { questionType: "Predictive / prognostic" } }, "predictionModel"],
    ["Cohort study — prospective", "Binary", { question: { questionType: "Descriptive (what is happening?)" } }, "estimateProportion"],
    ["Cohort study — prospective", "Continuous", { definitions: { exposureType: "Continuous" } }, "correlation"],
    ["Cohort study — prospective", "Continuous", { definitions: { exposureType: "Categorical (>2 levels)" } }, "anova"],
    // A trial with several arms compares each with the control rather than testing them all at once.
    [RCT, "Continuous", { definitions: { exposureType: "Categorical (>2 levels)" } }, "twoMeans"],
    ["Non-randomized controlled study (with a comparison group)", "Continuous", { definitions: { exposureType: "Categorical (>2 levels)" } }, "anova"],
    ["Case-control study", undefined, {}, "caseControl"],
    ["Nested case-control or case-cohort study", "Binary", {}, "caseControl"],
    ["Cross-sectional study / survey", "Binary", {}, "estimateProportion"],
    ["Cross-sectional study / survey", "Continuous", { question: { questionType: "Descriptive (what is happening?)" } }, "estimateMean"],
    ["Cross-sectional study / survey", "Binary", { question: { questionType: "Associational / correlational" }, definitions: { exposureType: "Binary (two levels)" } }, "twoProportions"],
    ["Diagnostic accuracy study", undefined, {}, "diagnostic"],
    ["Prediction model study (prognostic or diagnostic)", "Binary", {}, "predictionModel"],
    ["Prediction model study (prognostic or diagnostic)", "Time-to-event (survival)", {}, "none"],
    ["Ecological study (groups or regions, not individuals)", "Continuous", {}, "correlation"],
    ["Pilot / feasibility study", "Binary", {}, "estimateProportion"],
    ["Interrupted time series", "Count / rate", {}, "none"],
    ["Self-controlled study (case-crossover, self-controlled case series)", "Binary", {}, "none"],
    ["Reliability / agreement study", "Continuous", {}, "none"],
    ["Systematic review / meta-analysis", "Binary", {}, "none"],
    ["Qualitative study", undefined, {}, "none"],
    ["Case series / case report", "Binary", {}, "none"],
    ["Mixed-methods study", "Binary", {}, "none"],
  ];
  for (const [design, outcome, more, method] of expectations) {
    assert.ok(designInfo(design), design);
    assert.equal(suggestMethod(study(design, outcome, more)).method, method, `${design} / ${outcome}`);
  }
});

test("suggestions carry the settings and cautions the design implies", () => {
  const cluster = suggestMethod(study("Cluster randomized trial", "Binary"));
  assert.equal(cluster.common.cluster, "yes");
  const wedge = suggestMethod(study("Stepped-wedge cluster randomized trial", "Binary"));
  assert.equal(wedge.common.cluster, "yes");
  assert.ok(wedge.notes.some((n) => /stepped-wedge trial needs its own calculation/.test(n)));
  assert.deepEqual(wedge.sources.map((s) => s.doi), ["10.1016/j.cct.2006.05.007", "10.1016/j.jclinepi.2015.08.015"]);
  // Clustering is not built into the rate calculation, and the suggestion says so.
  const clusterRates = suggestMethod(study("Cluster randomized trial", "Count / rate"));
  assert.equal(clusterRates.common.cluster, undefined);
  assert.ok(clusterRates.notes.some((n) => /Multiply the result by the design effect/.test(n)));

  const ni = suggestMethod(study(RCT, "Continuous", { question: { direction: "Non-inferiority (no worse than)" } }));
  assert.equal(ni.hypothesis, "noninferiority");
  const eqTime = suggestMethod(study(RCT, "Time-to-event (survival)", { question: { direction: "Equivalence (about the same)" } }));
  assert.equal(eqTime.hypothesis, "superiority");
  assert.ok(eqTime.notes.some((n) => /asks for equivalence/.test(n)));

  const threeArms = suggestMethod(study(RCT, "Binary", { definitions: { exposureType: "Categorical (>2 levels)" } }));
  assert.equal(threeArms.common.arms, "3");
  const threeArmMeans = suggestMethod(study(RCT, "Continuous", { definitions: { exposureType: "Categorical (>2 levels)" } }));
  assert.equal(threeArmMeans.common.arms, "3");
  assert.ok(threeArmMeans.notes.some((n) => /each intervention group is compared with the control group/.test(n) && /single overall test/.test(n)));
  const threeLevels = suggestMethod(study("Cohort study — prospective", "Continuous", { definitions: { exposureType: "Categorical (>2 levels)" } }));
  assert.equal(threeLevels.common.arms, undefined);
  assert.ok(threeLevels.notes.some((n) => /one overall test of whether the groups differ/.test(n)));
  // Three arms and 5% across both comparisons: 2 × 64 becomes 3 × 64 only if nothing is adjusted.
  const sized = calculate(
    { ...initialCalcState(study(RCT, "Continuous", { definitions: { exposureType: "Categorical (>2 levels)" } })), inputs: { twoMeans: { diff: "5", sd: "10" } } },
    calcContextFor(study(RCT)),
  );
  assert.ok(sized.ok);
  assert.equal(sized.groups.length, 3);

  const pilot = suggestMethod(study("Pilot / feasibility study", "Binary"));
  assert.ok(pilot.notes.some((n) => /75, 25, 15 or 10 participants per arm/.test(n)));
  const qual = suggestMethod(study("Qualitative study"));
  assert.ok(qual.guidance!.points.some((p) => /9–17 interviews or 4–8 focus groups/.test(p)));
  assert.equal(qual.guidance!.sources.length, 2);
  const matched = suggestMethod(study("Case-control study", undefined, { design: { matching: "Individual matching — 1 control per case" } }));
  assert.ok(matched.notes.some((n) => /matched/.test(n)));

  // Without a design or an outcome type there is nothing to suggest yet.
  const nothing = suggestMethod(plan({}));
  assert.ok(nothing.method === "none" && nothing.needs && !nothing.guidance);
  const needsOutcome = suggestMethod(study(RCT));
  assert.match(needsOutcome.needs!, /type of the primary outcome/);
  // A question type alone is enough for some suggestions.
  assert.equal(suggestMethod(plan({ question: { questionType: "Diagnostic (test accuracy)" } })).method, "diagnostic");
  assert.equal(suggestMethod(plan({ definitions: { primaryOutcomeType: "Binary" } })).method, "twoProportions");
});

test("group names and feasibility mode follow the design", () => {
  assert.deepEqual(calcContextFor(study(RCT)).names, { idx: "intervention", ref: "control" });
  assert.equal(calcContextFor(study(RCT)).trial, true);
  const cohort = calcContextFor(study("Cohort study — prospective"));
  assert.deepEqual(cohort.names, { idx: "exposed", ref: "unexposed" });
  assert.equal(cohort.trial, false);
  assert.deepEqual(calcContextFor(plan({})), {});

  assert.equal(feasibilityModeFor(study(RCT)), "recruit");
  assert.equal(feasibilityModeFor(study("Cohort study — retrospective")), "records");
  assert.equal(
    feasibilityModeFor(study("Case-control study", undefined, { design: { dataSource: "Using existing / secondary data (registry, records)" } })),
    "records",
  );

  // Records and regions are not recruited.
  assert.equal(cohort.existingData, undefined);
  assert.equal(calcContextFor(study("Cohort study — retrospective")).existingData, true);
  const eco = study("Ecological study (groups or regions, not individuals)", "Continuous");
  assert.deepEqual(
    { unit: calcContextFor(eco).unit, existing: calcContextFor(eco).existingData, mode: feasibilityModeFor(eco) },
    { unit: "groups or regions", existing: true, mode: "records" },
  );
  assert.ok(suggestMethod(eco).notes.some((n) => /ecological fallacy/.test(n)));
  // A nested study draws on a cohort that already exists; a self-controlled one counts cases.
  const nested = study("Nested case-control or case-cohort study", "Binary");
  assert.equal(feasibilityModeFor(nested), "records");
  assert.equal(calcContextFor(nested).existingData, true);
  assert.equal(feasibilityModeFor(study("Case-control study")), "recruit");
  const selfControlled = study("Self-controlled study (case-crossover, self-controlled case series)", "Binary");
  assert.equal(calcContextFor(selfControlled).unit, "cases");
  assert.equal(feasibilityModeFor(selfControlled), "recruit");

  // The names reach the calculator's wording.
  const data = study("Cohort study — prospective", "Binary");
  const out = calculate(
    { ...initialCalcState(data), inputs: { twoProportions: { pRef: "10", effectAs: "percent", pIdx: "20" } } },
    calcContextFor(data),
  );
  assert.ok(out.ok);
  assert.deepEqual(out.groups.map((g) => g.label), ["Exposed", "Unexposed"]);
  assert.match(out.statement, /exposed group/);
});

test("settings chosen in the earlier version of the step are carried over", () => {
  const legacy = study(RCT, "Continuous", {
    sampleSize: {
      analysisGoal: "Compare two proportions",
      alpha: "0.01",
      power: "0.90",
      tail: "One-sided",
      allocationRatio: "2:1",
      dropout: "15%",
    },
  });
  const state = planCalcState(legacy);
  assert.equal(state.method, "twoProportions");
  assert.deepEqual(
    { alpha: state.common.alpha, power: state.common.power, sides: state.common.sides, a: state.common.ratioIdx, b: state.common.ratioRef, dropout: state.common.dropout },
    { alpha: "0.01", power: "90", sides: "1", a: "2", b: "1", dropout: "15" },
  );
  // What they recorded still reaches the AI until they use the new calculator.
  const lines = sampleSizeLines(legacy);
  assert.ok(lines.includes("What the sample size is powered for: Compare two proportions"));
  assert.ok(lines.includes("Expected dropout / non-response: 15%"));
  // A stored calculation takes over from the old answers.
  const used = { ...legacy, calc: { ...state, inputs: { twoProportions: { pRef: "30", effectAs: "percent", pIdx: "15" } } } };
  assert.match(sampleSizeLines(used).join("\n"), /Calculated sample size: /);
  assert.equal(planCalcState(used).inputs.twoProportions?.pRef, "30");
  // "Not applicable" and unknown values are ignored.
  const na = planCalcState(study(RCT, "Binary", { sampleSize: { allocationRatio: "Not applicable", dropout: "More than 30%" } }));
  assert.equal(na.common.ratioIdx, COMMON_DEFAULTS.ratioIdx);
  assert.equal(na.common.dropout, "30");
});

// ───────────────────────── what the AI is told ─────────────────────────

function completedTrial(): PlanData {
  const data = study(RCT, "Continuous", {
    question: { questionType: "Causal / interventional (does X change Y?)", population: "Adults with knee osteoarthritis", comparator: "Usual care" },
    design: { randomization: "Stratified block randomization", controlSource: "Hospital or clinic controls" },
    participants: { inclusion: "Age 45 or older\nKnee pain for 3 months or more", sampling: "All consecutive eligible people" },
    sampleSize: { effectBasis: "Minimal clinically important difference (MCID)" },
  });
  data.title = "Exercise for knee osteoarthritis";
  data.calc = {
    method: "twoMeans",
    hypothesis: "superiority",
    common: { ...COMMON_DEFAULTS, power: "90", dropout: "15" },
    inputs: { twoMeans: { diff: "10", sd: "30" } },
  };
  data.feasibility = { mode: "recruit", values: { sites: "2", perSiteMonth: "12", takePart: "50", months: "18" } };
  return data;
}

test("the plan text carries the design, the calculation and the feasibility check", () => {
  const text = buildPlanText(completedTrial());
  assert.match(text, /^Working title: Exercise for knee osteoarthritis/);
  assert.match(text, /Study design: Randomized controlled trial — parallel groups \(randomized\)\./);
  assert.match(text, /Reporting guideline for this design: SPIRIT 2025/);
  assert.match(text, /Participants & setting:\n {2}- Inclusion criteria \(one per line\): Age 45 or older/);
  assert.match(text, /Sample size & feasibility:/);
  assert.match(text, /Sample-size method: /);
  assert.match(text, /Groups: Intervention — 191 analyzed, 225 to recruit; Control — 191 analyzed, 225 to recruit\. Total to recruit: 450\./);
  assert.match(text, /Feasibility check \(prospective recruitment\): 2 sites × 12 eligible people per site per month × 50% taking part/);
  assert.match(text, /Not feasible as planned/);
  // An answer to a question that does not apply to a trial is left out.
  assert.ok(!text.includes("Hospital or clinic controls"));
  assert.ok(!/undefined|NaN|\[object/.test(text));
});

test("a study of existing records is described without recruitment", () => {
  const data = study("Cohort study — retrospective", "Binary");
  data.calc = {
    ...initialCalcState(data),
    common: { ...COMMON_DEFAULTS, dropout: "10" },
    inputs: { twoProportions: { pRef: "10", effectAs: "percent", pIdx: "20" } },
  };
  data.feasibility = { mode: "records", values: { records: "1200" } };
  const text = buildPlanText(data);
  assert.match(text, /Allowing for 10% with missing or unusable data, 444 participants will be needed \(222 exposed, 222 unexposed\)\./);
  assert.match(text, /Groups: Exposed — 199 analyzed, 222 needed; Unexposed — 199 analyzed, 222 needed\. Total needed: 444\./);
  assert.match(text, /Feasibility check \(existing data\): Feasible: 1,200 records available, 444 needed\. The 444 needed are 398 for the analysis plus an allowance for 10% with missing or unusable data\./);
  const sampleLines = text.split("\n").filter((l) => /Calculated sample size|Groups:|Feasibility check/.test(l));
  assert.equal(sampleLines.length, 3);
  for (const l of sampleLines) assert.ok(!/recruit|dropout/i.test(l), l);

  // An ecological study counts its regions.
  const eco = study("Ecological study (groups or regions, not individuals)", "Continuous");
  eco.calc = { ...initialCalcState(eco), inputs: { correlation: { r: "0.4" } } };
  eco.feasibility = { mode: "records", values: { records: "30" } };
  const ecoText = buildPlanText(eco);
  assert.match(ecoText, /This requires 47 groups or regions\./);
  assert.match(ecoText, /Feasibility check \(existing data\): Not feasible as planned: 30 groups or regions available, only 64% of the 47 needed\./);
  assert.ok(!/participants/.test(ecoText.split("\n").filter((l) => /Calculated sample size|Groups:|Feasibility check/.test(l)).join("\n")));
});

test("suggestions read as sentences", () => {
  assert.match(
    suggestMethod(study("Before–after study (same group, no separate control)", "Continuous")).reason,
    /^In an uncontrolled before–after study /,
  );
  assert.match(
    suggestMethod(study("Before–after study (same group, no separate control)", "Count / rate")).reason,
    /^No built-in calculation for a count outcome in an uncontrolled before–after study$/,
  );
  for (const d of DESIGNS) {
    for (const outcome of [undefined, ...OUTCOMES]) {
      const s = suggestMethod(study(d.label, outcome));
      const texts = [s.reason, ...s.notes, ...(s.guidance ? [s.guidance.title, ...s.guidance.points] : [])];
      for (const t of texts) {
        const where = `${d.label} / ${outcome ?? "no outcome"}: ${t}`;
        assert.ok(!/\ba (?:[aei]|o(?!ne\b|nce\b)|un(?!i))/i.test(t), where);
        assert.ok(!/\ban [bcdfgjklmnpqrstvwxyz]/i.test(t), where);
        assert.ok(!/undefined|NaN|\s{2,}/.test(t), where);
      }
    }
  }
});

test("removed questions are named as deliberate, inapplicable ones are not mentioned", () => {
  const data = completedTrial();
  data.removed = { design: ["blinding", "controlSource"], analysis: ["software"] };
  data.skippedSteps = ["literature"];
  const text = buildPlanText(data);
  assert.match(text, /deliberately removed/);
  assert.match(text, /"Blinding" \(Study design\)/);
  assert.match(text, /"Analysis software" \(Statistical methods\)/);
  assert.match(text, /the whole "Literature search" section/);
  assert.ok(!text.includes("Where the controls come from"));
  // A skipped sample-size section sends no calculation.
  data.skippedSteps = ["sampleSize"];
  assert.ok(!buildPlanText(data).includes("Sample-size method"));
});

test("plans without a calculation still tell the AI what applies", () => {
  const qual = buildPlanText(study("Qualitative study"));
  assert.match(qual, /Sample-size calculation: none\. Qualitative studies are not sized by a power calculation\./);
  const rct = buildPlanText(study(RCT, "Binary"));
  assert.match(rct, /Sample-size calculation: none recorded\. The calculation that fits this design is: /);
  // An untouched plan says nothing about sample size at all.
  assert.ok(!buildPlanText(emptyPlan()).includes("Sample"));
  // A design without a target still reports what recruitment can deliver.
  const reach = study("Qualitative study");
  reach.calc = { method: "none", hypothesis: "superiority", common: { ...COMMON_DEFAULTS }, inputs: {} };
  reach.feasibility = { mode: "recruit", values: { sites: "1", perSiteMonth: "6", takePart: "50", months: "6" } };
  assert.match(buildPlanText(reach), /Expected sample \(prospective recruitment\): 1 site × 6 eligible people per site per month × 50% taking part = about 3 participants per month, or 18 in 6 months\./);
});

test("each design gets a protocol outline and a review checklist that fit it", () => {
  for (const d of DESIGNS) {
    const data = study(d.label, "Binary");
    const titles = protocolSectionTitles(data);
    assert.ok(titles.length >= 12, d.label);
    titles.forEach((t, i) => assert.ok(t.startsWith(`${i + 1}. `), `${d.label}: ${t}`));
    assert.equal(titles[0], "1. Protocol summary");
    assert.match(titles[titles.length - 1], /Outstanding items before submission/);
    const outline = protocolOutline(data);
    assert.ok(outline.includes(`This is ${withArticle(d.noun)}.`), d.label);
    assert.ok(!/This is a [aeiou]/.test(outline), d.label);
    assert.ok(outline.includes(d.guideline), d.label);
    for (const t of titles) assert.ok(outline.includes(`## ${t}\n`), `${d.label}: ${t}`);
    const checks = reviewChecklist(data);
    assert.ok(checks.split("\n- ").length >= 4, d.label);
    assert.ok(checks.includes(d.guideline), d.label);
  }
  const titlesOf = (design: string) => protocolSectionTitles(study(design)).join(" | ");
  assert.match(titlesOf(RCT), /Randomization, allocation concealment and blinding/);
  assert.match(titlesOf("Case-control study"), /Bias/);
  assert.match(titlesOf("Diagnostic accuracy study"), /Test methods/);
  assert.match(titlesOf("Prediction model study (prognostic or diagnostic)"), /Predictors/);
  assert.match(titlesOf("Systematic review / meta-analysis"), /Search strategy/);
  assert.match(titlesOf("Qualitative study"), /Research team and reflexivity/);
  assert.match(titlesOf("Mixed-methods study"), /Integration/);
  assert.match(reviewChecklist(study("Cluster randomized trial")), /Is clustering allowed for in both the sample size/);
  assert.match(reviewChecklist(study("Case-control study")), /controls come from the population that produced the cases/);
  // No design chosen: a general outline, and the reviewer is told to pick a design.
  assert.match(protocolOutline(emptyPlan()), /No study design was chosen/);
  assert.match(reviewChecklist(emptyPlan()), /Say which design best fits the question/);
});

test("fingerprints tell when the plan has moved on since it was reviewed", () => {
  assert.equal(textFingerprint(""), "811c9dc5");
  assert.equal(textFingerprint("a"), "e40c292c");
  assert.equal(textFingerprint("foobar"), "bf9cf968");

  const data = completedTrial();
  const print = planFingerprint(data);
  assert.match(print, /^[0-9a-f]{8}$/);
  // What the AI attached to the plan, and what the plan is called, do not count.
  assert.equal(
    planFingerprint({ ...data, title: "Another title", summary: "A review", finalizeStatus: "done", reviewOf: "x", protocol: "P" }),
    print,
  );
  // Nor does a trip through the database, which does not keep the order of keys.
  const reordered = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(reordered)
      : value && typeof value === "object"
        ? Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reordered(v)]))
        : value;
  const stored = applyClientSave({ ...emptyPlan(), summary: "Earlier review" }, reordered(JSON.parse(JSON.stringify(data))));
  assert.equal(stored.summary, "Earlier review");
  assert.equal(planFingerprint(stored), print);

  // Anything the AI is shown does count: an answer, the calculation, the
  // feasibility check, a question taken out or a section skipped.
  const changes: ((d: PlanData) => void)[] = [
    (d) => { d.answers.question.population = "Adults aged 60 or older"; },
    (d) => { d.calc = { ...d.calc!, common: { ...d.calc!.common, power: "80" } }; },
    (d) => { d.feasibility = { mode: "recruit", values: { ...d.feasibility!.values, months: "24" } }; },
    (d) => { d.removed = { design: ["blinding"] }; },
    (d) => { d.skippedSteps = ["literature"]; },
  ];
  const seen = new Set([print]);
  for (const change of changes) {
    const edited = structuredClone(data);
    change(edited);
    const next = planFingerprint(edited);
    assert.ok(!seen.has(next), next);
    seen.add(next);
  }
  // Putting the answer back restores the fingerprint.
  const back = structuredClone(data);
  back.answers.question.population = "Adults aged 60 or older";
  back.answers.question.population = data.answers.question.population;
  assert.equal(planFingerprint(back), print);

  // A protocol is written from the plan and its review, so it follows both.
  const protocol = protocolFingerprint(data, "Review A");
  assert.equal(protocolFingerprint({ ...data, title: "Another title" }, "Review A"), protocol);
  assert.notEqual(protocolFingerprint(data, "Review B"), protocol);
  const edited = structuredClone(data);
  changes[0](edited);
  assert.notEqual(protocolFingerprint(edited, "Review A"), protocol);
});

test("every calculation has a place in the suggestions", () => {
  const reachable = new Set<string>();
  for (const d of DESIGNS) {
    for (const outcome of [undefined, ...OUTCOMES]) {
      for (const questionType of [undefined, "Descriptive (what is happening?)", "Associational / correlational", "Predictive / prognostic"]) {
        for (const exposureType of [undefined, "Binary (two levels)", "Categorical (>2 levels)", "Continuous"]) {
          reachable.add(
            suggestMethod(
              study(d.label, outcome, {
                ...(questionType ? { question: { questionType } } : {}),
                ...(exposureType ? { definitions: { exposureType } } : {}),
              }),
            ).method,
          );
        }
      }
    }
  }
  // Regression and the plain "estimate a mean" style methods remain available from the picker;
  // everything else should be suggested for at least one design.
  const neverSuggested = METHODS.map((m) => m.id).filter((id) => !reachable.has(id));
  assert.deepEqual(neverSuggested.sort(), ["regression"]);
});
