import { test } from "node:test";
import assert from "node:assert/strict";
import { DESIGNS } from "./designs";
import {
  type CalcQuestion,
  type CalcRequest,
  calcFitsPlan,
  calcRequest,
  currentCalcValue,
  readCalcAnswers,
  stillFromPaper,
} from "./paperCalc";
import { calcContextFor } from "./planCalc";
import { calculate } from "./stats";
import { STEPS, emptyPlan, type PlanData } from "./steps";

function study(answers: PlanData["answers"], extra: Partial<PlanData> = {}): PlanData {
  return { ...emptyPlan(), ...extra, answers };
}

const CAUSAL = "Causal / interventional (does X change Y?)";
const RCT = "Randomized controlled trial — parallel groups";

function trial(outcome = "Binary", direction = "Superiority (expect a difference)", unit = "Individual"): PlanData {
  return study({
    question: { questionType: CAUSAL, direction },
    design: { design: RCT, dataSource: "Collecting new primary data", allocationUnit: unit },
    definitions: { primaryOutcomeType: outcome, exposureType: "Binary (two levels)" },
  });
}

const given = (key: string, value: string, from: string | null = "sample-size calculation in Methods") =>
  `<answer key="calc.${key}"${from === null ? "" : ` from="${from}"`}>${value}</answer>`;

const keys = (request: CalcRequest) => request.questions.map((q) => q.key);

/** Read a reply into the calculator for a plan, and run the calculator on the result. */
function read(plan: PlanData, ...answers: string[]) {
  const request = calcRequest(plan)!;
  const calc = readCalcAnswers(plan, request, answers.join("\n"));
  const outcome = calc ? calculate(calc.state, calcContextFor(plan)) : null;
  return { request, calc, outcome, inputs: calc?.state.inputs[calc.state.method] ?? {} };
}

test("a trial with a yes/no outcome is asked for the inputs of a comparison of two proportions", () => {
  const request = calcRequest(trial())!;
  assert.equal(request.state.method, "twoProportions");
  assert.equal(request.state.hypothesis, "superiority");
  assert.deepEqual(request.names, { idx: "intervention", ref: "control" });
  assert.deepEqual(keys(request), [
    "pRef",
    "effectAs",
    "pIdx",
    "rr",
    "or",
    "continuity",
    "power",
    "alpha",
    "sides",
    "dropout",
    "ratio",
    "arms",
    "adjustArms",
  ]);
  const byKey = Object.fromEntries(request.questions.map((q) => [q.key, q]));
  // The group names are written into the wording.
  assert.equal(byKey.pRef.label, "Outcome in the control group");
  assert.equal(byKey.ratio.label, "Group sizes, intervention : control");
  // An input that exists for one form of the effect only says which.
  assert.deepEqual(byKey.pIdx.requires, { key: "effectAs", values: ["percent"] });
  assert.deepEqual(byKey.rr.requires, { key: "effectAs", values: ["rr"] });
  assert.equal(byKey.pRef.requires, undefined);
  assert.equal(byKey.power.def, "80");
  assert.equal(byKey.ratio.def, "1:1");
  assert.equal(byKey.pRef.scope, "input");
  assert.equal(byKey.dropout.scope, "setting");
});

test("what is asked follows the aim and the design", () => {
  const nonInferiority = calcRequest(trial("Binary", "Non-inferiority (no worse than)"))!;
  assert.equal(nonInferiority.state.hypothesis, "noninferiority");
  assert.ok(keys(nonInferiority).includes("margin"));
  // More than two groups only arises when looking for a difference.
  assert.ok(!keys(nonInferiority).includes("arms"));
  assert.match(nonInferiority.questions.find((q) => q.key === "sides")!.label, /How the significance level is stated/);

  const cluster = calcRequest(trial("Continuous", undefined, "Cluster / group"))!;
  assert.equal(cluster.state.method, "twoMeans");
  assert.equal(cluster.state.common.cluster, "yes");
  for (const key of ["clusterSize", "icc", "clusterCv"]) assert.ok(keys(cluster).includes(key), key);
  assert.ok(!keys(calcRequest(trial("Continuous"))!).includes("icc"));

  const survival = calcRequest(trial("Time-to-event (survival)"))!;
  assert.equal(survival.state.method, "timeToEvent");
  const accrual = survival.questions.find((q) => q.key === "accrual")!;
  assert.deepEqual(accrual.requires, { key: "eventInput", values: ["median"] });

  const survey = calcRequest(
    study({
      question: { questionType: "Descriptive (what is happening?)" },
      design: { design: "Cross-sectional study / survey", dataSource: "Using existing / secondary data (registry, records)" },
      definitions: { primaryOutcomeType: "Binary" },
    }),
  )!;
  assert.equal(survey.state.method, "estimateProportion");
  assert.ok(keys(survey).includes("conf"));
  assert.ok(!keys(survey).includes("power"));
  assert.equal(survey.questions.find((q) => q.key === "dropout")!.label, "Unusable or incomplete records");
});

test("nothing is asked when no calculation fits, the section is skipped, or the calculator is already in use", () => {
  const interviews = study({
    question: { questionType: "Exploratory / qualitative (how or why? experiences and views)" },
    design: { design: "Qualitative study" },
  });
  assert.equal(calcRequest(interviews), null);
  assert.equal(calcRequest({ ...trial(), skippedSteps: ["sampleSize"] }), null);
  const used: PlanData = {
    ...trial(),
    calc: { method: "twoProportions", hypothesis: "superiority", common: {}, inputs: { twoProportions: { pRef: "40" } } },
  };
  assert.equal(calcRequest(used), null);
  assert.ok(calcRequest(trial()));
});

test("no two inputs of any calculation share a key", () => {
  const questionTypes = STEPS[0].fields.find((f) => f.key === "questionType")!.options!;
  const directions = STEPS[0].fields.find((f) => f.key === "direction")!.options!;
  const outcomes = ["Continuous", "Binary", "Categorical", "Ordinal", "Count / rate", "Time-to-event (survival)"];
  const exposures = ["Binary (two levels)", "Categorical (>2 levels)", "Continuous"];
  const methods = new Set<string>();
  for (const design of DESIGNS) {
    for (const questionType of questionTypes) {
      for (const direction of directions) {
        for (const primaryOutcomeType of outcomes) {
          for (const exposureType of exposures) {
            for (const allocationUnit of ["Individual", "Cluster / group"]) {
              const request = calcRequest(
                study({
                  question: { questionType, direction },
                  design: { design: design.label, allocationUnit },
                  definitions: { primaryOutcomeType, exposureType },
                }),
              );
              if (!request) continue;
              methods.add(request.state.method);
              const ids = request.questions.map((q) => q.id);
              assert.equal(new Set(ids).size, ids.length, `${request.state.method}: ${ids.join(" ")}`);
              // Whatever an input depends on is itself one of the inputs, and a choice.
              for (const q of request.questions) {
                if (!q.requires) continue;
                const needs = q.requires;
                const chooser: CalcQuestion | undefined = request.questions.find((other) => other.key === needs.key);
                assert.equal(chooser?.type, "select", `${request.state.method}.${q.key}`);
                const offered = (chooser?.options ?? []).map((option) => option.value);
                for (const value of needs.values) assert.ok(offered.includes(value), `${q.key}: ${value}`);
              }
            }
          }
        }
      }
    }
  }
  // The sweep reached the calculations it is meant to cover.
  for (const method of ["twoMeans", "twoProportions", "timeToEvent", "pairedMeans", "anova", "caseControl", "diagnostic", "estimateMean", "predictionModel"]) {
    assert.ok(methods.has(method), method);
  }
});

test("the numbers of a paper's sample-size paragraph set the calculator up", () => {
  const { calc, outcome, inputs } = read(
    trial(),
    given("pRef", "30", "sample-size calculation: 30% of controls expected to be readmitted"),
    given("pIdx", "20"),
    given("power", "90"),
    given("alpha", "0.05"),
    given("sides", "2"),
    given("dropout", "10", "sample-size calculation: 10% loss to follow-up allowed"),
    given("ratio", "1:1"),
  );
  assert.ok(calc);
  assert.equal(calc.state.method, "twoProportions");
  assert.deepEqual(inputs, { pRef: "30", pIdx: "20", effectAs: "percent" });
  assert.equal(calc.state.common.power, "90");
  assert.equal(calc.state.common.dropout, "10");
  assert.equal(calc.state.common.ratioIdx, "1");

  // The form of the effect follows from the number given; it is not listed as a find.
  assert.deepEqual(
    calc.items.map((i) => [i.key, i.scope, i.shown]),
    [
      ["pRef", "input", "30%"],
      ["pIdx", "input", "20%"],
      ["power", "setting", "90%"],
      ["alpha", "setting", "0.05"],
      ["sides", "setting", "two-sided"],
      ["dropout", "setting", "10%"],
      ["ratio", "setting", "1 : 1"],
    ],
  );
  assert.equal(calc.items[0].label, "Outcome in the control group");
  assert.equal(calc.items[0].from, "sample-size calculation: 30% of controls expected to be readmitted");

  // The sample size is the calculator's own: 30% v 20% at 90% power needs 392 a group.
  assert.ok(outcome?.ok);
  assert.equal(outcome.totalAnalysed, 784);
  assert.ok(outcome.totalRecruit > outcome.totalAnalysed);
});

test("a number without the place it was found is not used", () => {
  const { calc } = read(trial(), given("pRef", "30", null), given("pIdx", "20", ""), given("power", "90", "  "));
  assert.equal(calc, null);

  const partly = read(trial(), given("pRef", "30"), given("pIdx", "20", null));
  assert.deepEqual(partly.calc?.items.map((i) => i.key), ["pRef"]);
  assert.deepEqual(partly.inputs, { pRef: "30" });
});

test("the form of an input follows the number the document gives", () => {
  // A relative risk, with no word on the form.
  const rr = read(trial(), given("pRef", "30"), given("rr", "0.67"));
  assert.deepEqual(rr.inputs, { pRef: "30", rr: "0.67", effectAs: "rr" });
  assert.ok(rr.outcome?.ok);

  // The reply names one form but gives the number for another: the number wins.
  const mixed = read(trial(), given("pRef", "30"), given("effectAs", "or", null), given("pIdx", "20"));
  assert.deepEqual(mixed.inputs, { pRef: "30", pIdx: "20", effectAs: "percent" });

  // Numbers for two forms: the first is used, the other dropped.
  const both = read(trial(), given("pRef", "30"), given("pIdx", "20"), given("or", "0.58"));
  assert.deepEqual(both.inputs, { pRef: "30", pIdx: "20", effectAs: "percent" });
  assert.deepEqual(both.calc?.items.map((i) => i.key), ["pRef", "pIdx"]);

  // A form with no number to go with it changes nothing.
  const bare = read(trial(), given("pRef", "30"), given("effectAs", "rr", null));
  assert.deepEqual(bare.inputs, { pRef: "30" });
});

test("values are read the way the calculator reads what is typed, and no more loosely", () => {
  const { calc, inputs } = read(
    trial(),
    given("pRef", "30%"),
    given("pIdx", "20 to 25"),
    given("power", "0.9"),
    given("alpha", "5%"),
    given("sides", "two-sided"),
    given("dropout", "15 %"),
    given("ratio", "2 to 1"),
    given("continuity", "Yes (Fisher's exact / corrected chi-squared)"),
  );
  assert.ok(calc);
  assert.deepEqual(inputs, { pRef: "30", continuity: "yes" });
  assert.equal(calc.state.common.power, "90");
  assert.equal(calc.state.common.alpha, "0.05");
  assert.equal(calc.state.common.sides, "2");
  assert.equal(calc.state.common.dropout, "15");
  assert.equal(calc.state.common.ratioIdx, "2");
  assert.equal(calc.state.common.ratioRef, "1");
  assert.equal(calc.items.find((i) => i.key === "ratio")!.shown, "2 : 1");
});

test("a value the calculator rejects is left out, and the rest are kept", () => {
  const { request, calc, inputs } = read(
    trial(),
    given("pRef", "130"),
    given("pIdx", "20"),
    given("power", "30"),
    given("alpha", "0.8"),
    given("dropout", "95"),
    given("ratio", "0:1"),
    given("arms", "2.5"),
  );
  assert.ok(calc);
  assert.deepEqual(inputs, { pIdx: "20", effectAs: "percent" });
  assert.deepEqual(calc.items.map((i) => i.key), ["pIdx"]);
  // What was rejected is back at the calculator's own starting value.
  for (const key of ["power", "alpha", "dropout", "ratioIdx", "ratioRef", "arms"]) {
    assert.equal(calc.state.common[key], request.state.common[key], key);
  }

  // Two percentages that leave nothing to detect: the calculator objects to the second.
  const same = read(trial(), given("pRef", "30"), given("pIdx", "30"));
  assert.deepEqual(same.inputs, { pRef: "30" });
});

test("only the inputs that were asked for can be set", () => {
  const { calc, request } = read(
    trial(),
    given("pRef", "30"),
    given("n", "500"),
    given("method", "twoMeans"),
    given("cluster", "yes"),
    given("icc", "0.05"),
    given("hypothesis", "equivalence"),
    '<answer key="pIdx" from="Methods">20</answer>',
  );
  assert.ok(calc);
  assert.deepEqual(calc.items.map((i) => i.key), ["pRef"]);
  assert.equal(calc.state.method, request.state.method);
  assert.equal(calc.state.hypothesis, "superiority");
  assert.equal(calc.state.common.cluster, request.state.common.cluster);
  assert.equal(calc.state.common.icc, request.state.common.icc);
});

test("sharing the significance level between comparisons needs more than two groups", () => {
  const two = read(trial(), given("pRef", "30"), given("adjustArms", "yes"));
  assert.equal(two.calc!.state.common.adjustArms, "no");
  assert.deepEqual(two.calc!.items.map((i) => i.key), ["pRef"]);

  const three = read(trial(), given("pRef", "30"), given("arms", "3"), given("adjustArms", "yes"));
  assert.equal(three.calc!.state.common.arms, "3");
  assert.equal(three.calc!.state.common.adjustArms, "yes");
  assert.deepEqual(three.calc!.items.map((i) => i.key), ["pRef", "arms", "adjustArms"]);
});

test("other calculations are filled in the same way", () => {
  const means = read(trial("Continuous"), given("diff", "5 mmHg"), given("sd", "12"), given("power", "80"));
  assert.deepEqual(means.inputs, { diff: "5", sd: "12" });
  assert.ok(means.outcome?.ok);

  const cluster = read(
    trial("Continuous", undefined, "Cluster / group"),
    given("diff", "5"),
    given("sd", "12"),
    given("clusterSize", "20"),
    given("icc", "0.05", "ICC assumed in the sample-size calculation"),
  );
  assert.equal(cluster.calc!.state.common.icc, "0.05");
  assert.ok(cluster.outcome?.ok);
  assert.ok(cluster.outcome.clusters! > 0);
  // An intracluster correlation above 1 is not one.
  const badIcc = read(trial("Continuous", undefined, "Cluster / group"), given("diff", "5"), given("icc", "5"));
  assert.deepEqual(badIcc.calc!.items.map((i) => i.key), ["diff"]);

  const survival = read(
    trial("Time-to-event (survival)"),
    given("hr", "0.75"),
    given("medianRef", "12"),
    given("accrual", "24"),
    given("followUp", "12"),
  );
  assert.equal(survival.inputs.eventInput, "median");
  assert.ok(survival.outcome?.ok);
  assert.ok(survival.outcome.events! > 0);

  const groups = read(
    study({
      question: { questionType: CAUSAL, direction: "Superiority (expect a difference)" },
      design: { design: "Non-randomized controlled study (with a comparison group)" },
      definitions: { primaryOutcomeType: "Continuous", exposureType: "Categorical (>2 levels)" },
    }),
    given("means", "50; 55; 60"),
    given("sd", "10"),
  );
  assert.equal(groups.calc!.state.method, "anova");
  assert.deepEqual(groups.inputs, { means: "50, 55, 60", sd: "10", effectInput: "means" });
  assert.ok(groups.outcome?.ok);
});

test("the numbers stay marked as the paper's until the student changes them", () => {
  const plan = trial();
  const { calc } = read(plan, given("pRef", "30"), given("pIdx", "20"), given("ratio", "2:1"));
  assert.ok(calc);
  const note = { method: calc.state.method, items: calc.items };
  assert.deepEqual(stillFromPaper(calc.state, note).map((i) => i.key), ["pRef", "pIdx", "ratio"]);
  assert.equal(currentCalcValue(calc.state, { key: "ratio", scope: "setting" }), "2:1");
  assert.equal(currentCalcValue(calc.state, { key: "pRef", scope: "input" }), "30");

  const edited = {
    ...calc.state,
    common: { ...calc.state.common, ratioRef: "3" },
    inputs: { twoProportions: { ...calc.state.inputs.twoProportions, pIdx: " 22 " } },
  };
  assert.deepEqual(stillFromPaper(edited, note).map((i) => i.key), ["pRef"]);
  // A different calculation holds none of them.
  assert.deepEqual(stillFromPaper({ ...calc.state, method: "twoMeans" }, note), []);
  assert.deepEqual(stillFromPaper(null, note), []);
  assert.deepEqual(stillFromPaper(calc.state, undefined), []);
  // A note damaged in storage is not trusted.
  assert.deepEqual(stillFromPaper(calc.state, { method: calc.state.method, items: null as never }), []);
});

test("a calculation fits a plan only while the plan still calls for it", () => {
  const plan = trial();
  const { calc } = read(plan, given("pRef", "30"));
  assert.ok(calc);
  assert.equal(calcFitsPlan(plan, calc.state), true);
  assert.equal(calcFitsPlan(trial("Continuous"), calc.state), false);
  assert.equal(calcFitsPlan(trial("Binary", "Equivalence (about the same)"), calc.state), false);
  // A trial that allocates whole groups needs the calculation that allows for clustering, and the other way round.
  const clusters = trial("Binary", "Superiority (expect a difference)", "Cluster / group");
  assert.equal(calcFitsPlan(clusters, calc.state), false);
  const clustered = read(clusters, given("pRef", "30"), given("icc", "0.05"));
  assert.equal(clustered.calc!.state.common.cluster, "yes");
  assert.equal(calcFitsPlan(clusters, clustered.calc!.state), true);
  assert.equal(calcFitsPlan(plan, clustered.calc!.state), false);
  // Nor does any calculation fit a plan whose sample-size section is skipped.
  assert.equal(calcFitsPlan({ ...plan, skippedSteps: ["sampleSize"] }, calc.state), false);

  // A prediction study that only validates an existing model has no calculation.
  const develop = study({
    question: { questionType: "Predictive / prognostic" },
    design: { design: "Prediction model study (prognostic or diagnostic)" },
    definitions: { primaryOutcomeType: "Binary" },
  });
  const model = read(develop, given("prev", "12", "observed: 12% of the cohort had the outcome"), given("params", "10"));
  assert.equal(model.calc!.state.method, "predictionModel");
  const validate = study({
    ...develop.answers,
    design: { ...develop.answers.design, predictionAim: "Externally validate an existing model" },
  });
  assert.equal(calcFitsPlan(develop, model.calc!.state), true);
  assert.equal(calcFitsPlan(validate, model.calc!.state), false);
});
