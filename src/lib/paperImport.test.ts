import { test } from "node:test";
import assert from "node:assert/strict";
import {
  type ImportedAnswers,
  type PaperImportResult,
  applyImportAnswers,
  applyOwnStudyDefaults,
  applyPaperImport,
  contextPlan,
  countImported,
  describeUnchecked,
  frameQuestions,
  importBase,
  looksLikePdf,
  openQuestions,
  paperQuestions,
  parseImportAnswers,
  parseTag,
  pruneImported,
  revertPaperImport,
  uncheckedFromPaper,
} from "./paperImport";
import { STEPS, asPlanData, emptyPlan, visibleFields, type PlanData } from "./steps";

const RCT = "Randomized controlled trial — parallel groups";
const CAUSAL = "Causal / interventional (does X change Y?)";

const answer = (key: string, text: string, basis = "paper") =>
  `<answer key="${key}" basis="${basis}">${text}</answer>`;

const FRAME_RCT = [
  answer("question.questionType", CAUSAL),
  answer("question.direction", "Superiority (expect a difference)"),
  answer("design.design", RCT),
  answer("design.dataSource", "Collecting new primary data"),
  answer("design.allocationUnit", "Individual"),
  answer("definitions.primaryOutcomeType", "Binary"),
  answer("definitions.exposureType", "Binary (two levels)"),
].join("\n");

/** An empty plan framed as a parallel-group trial, as the first request leaves it. */
function framedTrial(): { plan: PlanData; imported: ImportedAnswers } {
  const base = emptyPlan();
  const framed = applyImportAnswers(base, frameQuestions(base), FRAME_RCT, {});
  return pruneImported(framed.plan, framed.imported);
}

test("an empty plan is framed by the answers the other questions and the calculation depend on", () => {
  assert.deepEqual(
    frameQuestions(emptyPlan()).map((q) => q.id),
    [
      "question.questionType",
      "question.direction",
      "design.design",
      "design.dataSource",
      "design.allocationUnit",
      "definitions.primaryOutcomeType",
      "definitions.exposureType",
    ],
  );
});

test("questions already answered, removed or in a skipped section are not asked", () => {
  const plan: PlanData = {
    ...emptyPlan(),
    answers: { question: { questionType: CAUSAL } },
    removed: { design: ["dataSource"] },
    skippedSteps: ["definitions"],
  };
  assert.deepEqual(
    frameQuestions(plan).map((q) => q.id),
    ["question.direction", "design.design", "design.allocationUnit"],
  );
  const open = openQuestions(plan).map((q) => q.id);
  assert.ok(!open.includes("question.questionType"));
  assert.ok(!open.includes("design.dataSource"));
  assert.ok(!open.some((id) => id.startsWith("definitions.")));
  assert.ok(open.includes("analysis.primaryTest"));
});

test("what only the student can know about their own study is never asked of the document", () => {
  const plan = emptyPlan();
  const open = openQuestions(plan).map((q) => q.id);
  const asked = paperQuestions(plan).map((q) => q.id);
  for (const id of ["participants.ethics", "participants.registration", "literature.databases"]) {
    assert.ok(open.includes(id), `${id} is a question of the plan`);
    assert.ok(!asked.includes(id), `${id} is not put to the AI`);
  }
  assert.equal(asked.length, open.length - 3);
});

test("replacing starts from no answers and no calculation, but keeps the shape of the plan", () => {
  const plan: PlanData = {
    ...emptyPlan(),
    answers: { question: { population: "adults" } },
    skippedSteps: ["literature"],
    calc: { method: "twoMeans", hypothesis: "superiority", common: {}, inputs: {} },
    paperCalc: { method: "twoMeans", items: [] },
    feasibility: { mode: "recruit" } as PlanData["feasibility"],
  };
  assert.equal(importBase(plan, "blank"), plan);
  const base = importBase(plan, "replace");
  assert.deepEqual(base.answers, {});
  assert.deepEqual(base.skippedSteps, ["literature"]);
  assert.equal(base.calc, undefined);
  assert.equal(base.paperCalc, undefined);
  // What the student's own setting can deliver has nothing to do with the paper.
  assert.deepEqual(base.feasibility, plan.feasibility);
  // The plan that was passed in is not changed.
  assert.deepEqual(plan.answers, { question: { population: "adults" } });
  assert.ok(plan.calc);
});

test("answers are read with their basis, and an unmarked answer counts as suggested", () => {
  const parsed = parseImportAnswers(
    [
      answer("question.population", "Adults with COPD &amp; heart failure"),
      answer("question.timeframe", "12 months", "suggested"),
      '<answer key="question.outcome">Death</answer>',
      '<answer basis="paper" key="question.comparator">Usual care</answer>',
      answer("question.intervention", "Rehabilitation", "guess"),
    ].join("\n"),
  );
  assert.deepEqual(parsed["question.population"], { text: "Adults with COPD & heart failure", basis: "paper" });
  assert.equal(parsed["question.timeframe"].basis, "suggested");
  assert.equal(parsed["question.outcome"].basis, "suggested");
  assert.deepEqual(parsed["question.comparator"], { text: "Usual care", basis: "paper" });
  assert.equal(parsed["question.intervention"].basis, "suggested");
});

test("tags are read from the reply", () => {
  assert.equal(parseTag("<source>Smith et al., 2021</source>\n<title>A trial</title>", "title"), "A trial");
  assert.equal(parseTag("<title> Statins &amp; stroke </title>", "title"), "Statins & stroke");
  assert.equal(parseTag("nothing here", "unusable"), "");
});

test("an option the wizard does not offer is dropped, never stored", () => {
  const plan = emptyPlan();
  const frame = frameQuestions(plan);
  const reply = [
    answer("question.questionType", CAUSAL),
    answer("design.design", "A design nobody offers"),
    answer("definitions.primaryOutcomeType", "binary"),
  ].join("\n");
  const out = applyImportAnswers(plan, frame, reply, {});
  assert.equal(out.plan.answers.question.questionType, CAUSAL);
  assert.equal(out.plan.answers.design?.design, undefined);
  assert.equal(out.plan.answers.definitions.primaryOutcomeType, "Binary");
  assert.deepEqual(countImported(out.imported), { paper: 2, suggested: 0 });
  // The plan that was passed in is not changed.
  assert.deepEqual(plan.answers, {});
});

test("answers to questions that were not asked are ignored", () => {
  const plan = emptyPlan();
  const out = applyImportAnswers(plan, frameQuestions(plan), answer("question.population", "adults"), {});
  assert.deepEqual(out.imported, {});
  assert.deepEqual(out.plan.answers, {});
});

test("the absence of an answer, written out, is not an answer", () => {
  const { plan } = framedTrial();
  const questions = paperQuestions(plan);
  const reply = [
    answer("question.population", "Not reported."),
    answer("question.comparator", "N/A"),
    answer("question.timeframe", "—"),
    answer("participants.country", "not specified"),
    answer("question.outcome", "Not reported in the abstract, but the methods give 30-day mortality"),
  ].join("\n");
  const out = applyImportAnswers(plan, questions, reply, {});
  assert.deepEqual(Object.keys(out.imported), ["question"]);
  assert.deepEqual(Object.keys(out.imported.question), ["outcome"]);
});

test("the gap is always a suggestion, and links are kept only when the document prints them", () => {
  const { plan } = framedTrial();
  const questions = paperQuestions(plan);

  const stated = applyImportAnswers(
    plan,
    questions,
    [
      answer("literature.gap", "Longer follow-up is needed."),
      answer("literature.links", "doi:10.1136/bmj.n1234.\nAlso at https://example.org/trial/42), accessed 2021"),
    ].join("\n"),
    {},
  );
  assert.equal(stated.imported.literature.gap.basis, "suggested");
  assert.deepEqual(stated.imported.literature.links, {
    value: "https://doi.org/10.1136/bmj.n1234\nhttps://example.org/trial/42",
    basis: "paper",
  });

  // A link the AI proposes itself would be an invented reference.
  const guessed = applyImportAnswers(plan, questions, answer("literature.links", "https://doi.org/10.1/x", "suggested"), {});
  assert.equal(guessed.imported.literature, undefined);
  // And prose with no address in it is not a link.
  const prose = applyImportAnswers(plan, questions, answer("literature.links", "See the journal's website"), {});
  assert.equal(prose.imported.literature, undefined);
});

test("long answers are cut to what the wizard can sensibly hold", () => {
  const { plan } = framedTrial();
  const questions = paperQuestions(plan);
  const out = applyImportAnswers(
    plan,
    questions,
    [
      answer("question.population", "adults ".repeat(200)),
      answer("participants.inclusion", "criterion\n".repeat(600)),
      answer("literature.evidence", "finding. ".repeat(900)),
    ].join("\n"),
    {},
  );
  const length = (stepId: string, key: string) => String(out.plan.answers[stepId][key]).length;
  assert.ok(length("question", "population") <= 500);
  assert.ok(length("participants", "inclusion") <= 3000);
  assert.ok(length("literature", "evidence") <= 4000 && length("literature", "evidence") > 3000);
  assert.ok(String(out.plan.answers.question.population).endsWith("…"));
});

test("approval and registration start at 'not yet', whatever the paper's own were", () => {
  const { plan } = framedTrial();
  const out = applyOwnStudyDefaults(plan, {});
  assert.equal(out.plan.answers.participants.ethics, "Not yet submitted");
  assert.equal(out.plan.answers.participants.registration, "Planned — not yet registered");
  assert.deepEqual(out.imported.participants.ethics, { value: "Not yet submitted", basis: "suggested" });
  assert.deepEqual(countImported(out.imported), { paper: 0, suggested: 2 });
  // Every preset is an option its question really offers.
  const step = STEPS.find((s) => s.id === "participants")!;
  for (const key of ["ethics", "registration"]) {
    const field = visibleFields(out.plan, step).find((f) => f.key === key)!;
    assert.ok(field.options!.includes(String(out.plan.answers.participants[key])));
  }
});

test("the presets leave alone what the student answered, removed or does not have", () => {
  const { plan } = framedTrial();
  const answered: PlanData = {
    ...plan,
    answers: { ...plan.answers, participants: { ethics: "Approved" } },
    removed: { participants: ["registration"] },
  };
  const out = applyOwnStudyDefaults(answered, {});
  assert.equal(out.plan, answered);
  assert.deepEqual(out.imported, {});

  // A review of published studies has no ethics question at all.
  const review: PlanData = {
    ...emptyPlan(),
    answers: { design: { design: "Systematic review / meta-analysis" } },
  };
  const forReview = applyOwnStudyDefaults(review, {});
  assert.equal(forReview.plan.answers.participants?.ethics, undefined);
  assert.equal(forReview.plan.answers.participants?.registration, "Planned — not yet registered");
});

test("the second request asks what applies to the framed study", () => {
  let plan = emptyPlan();
  let imported: ImportedAnswers = {};
  ({ plan, imported } = applyImportAnswers(
    plan,
    frameQuestions(plan),
    [
      answer("question.questionType", "Diagnostic (test accuracy)"),
      answer("design.design", "Diagnostic accuracy study"),
      answer("definitions.primaryOutcomeType", "Binary"),
      answer("definitions.exposureType", "Binary (two levels)"),
    ].join("\n"),
    imported,
  ));
  // A diagnostic study is not asked for an outcome or exposure type.
  ({ plan, imported } = pruneImported(plan, imported));
  assert.equal(plan.answers.definitions?.primaryOutcomeType, undefined);
  assert.equal(plan.answers.definitions?.exposureType, undefined);
  assert.equal(imported.definitions, undefined);
  assert.equal(plan.answers.design.design, "Diagnostic accuracy study");

  const ids = paperQuestions(plan).map((q) => q.id);
  assert.ok(!ids.includes("definitions.primaryOutcomeType"));
  assert.ok(ids.includes("definitions.referenceStandard"));
});

test("pruning never touches an answer the student gave", () => {
  const plan: PlanData = {
    ...emptyPlan(),
    answers: { design: { design: "Diagnostic accuracy study" }, definitions: { primaryOutcomeType: "Binary" } },
  };
  const out = pruneImported(plan, {});
  assert.equal(out.plan, plan);
});

test("a full import answers every question of a trial and leaves a consistent plan", () => {
  let { plan, imported } = framedTrial();
  const questions = paperQuestions(plan);
  // Answer every question with its first option, or with text.
  const reply = questions
    .map((q) => answer(q.id, q.field.options?.[0] ?? `Text for ${q.field.label}`, "suggested"))
    .join("\n");
  ({ plan, imported } = applyImportAnswers(plan, questions, reply, imported));
  ({ plan, imported } = pruneImported(plan, imported));
  ({ plan, imported } = applyOwnStudyDefaults(plan, imported));

  // All that is left is what the student did themselves: where they searched.
  // (The made-up text for the links holds no address, so that is dropped too.)
  assert.deepEqual(
    openQuestions(plan).map((q) => q.id),
    ["literature.databases", "literature.links"],
  );
  // Every imported answer belongs to a question the plan still asks.
  for (const [stepId, byKey] of Object.entries(imported)) {
    const step = STEPS.find((s) => s.id === stepId)!;
    const keys = visibleFields(plan, step).map((f) => f.key);
    for (const key of Object.keys(byKey)) assert.ok(keys.includes(key), `${stepId}.${key}`);
  }
  const counts = countImported(imported);
  assert.equal(counts.paper, 7);
  assert.ok(counts.suggested > 30);
});

test("the plan shown to the AI has its long answers shortened, and nothing else changed", () => {
  const long = "Background. ".repeat(500);
  const plan: PlanData = {
    ...emptyPlan(),
    answers: {
      literature: { evidence: long, databases: ["PubMed / MEDLINE", "Embase"] },
      question: { population: "adults" },
    },
  };
  const shown = contextPlan(plan);
  assert.ok(String(shown.answers.literature.evidence).length <= 1200);
  assert.deepEqual(shown.answers.literature.databases, ["PubMed / MEDLINE", "Embase"]);
  assert.equal(shown.answers.question.population, "adults");
  assert.equal(plan.answers.literature.evidence, long);
});

/** What the server returns for a trial: a few answers and the calculator's numbers. */
function trialResult(): PaperImportResult {
  return {
    title: "Early mobilisation after hip fracture surgery",
    source: "Okafor et al., 2021, BMJ",
    answers: {
      question: {
        questionType: { value: CAUSAL, basis: "paper" },
        population: { value: "Adults aged 65 or over after hip fracture surgery", basis: "paper" },
        timeframe: { value: "30 days", basis: "suggested" },
      },
      design: {
        design: { value: RCT, basis: "paper" },
        randomization: { value: "Block randomization (permuted blocks)", basis: "paper" },
      },
      definitions: {
        primaryOutcomeType: { value: "Binary", basis: "paper" },
        exposureType: { value: "Binary (two levels)", basis: "paper" },
      },
    },
    paper: 6,
    suggested: 1,
    calc: {
      state: {
        method: "twoProportions",
        hypothesis: "superiority",
        common: { power: "90" },
        inputs: { twoProportions: { pRef: "30", pIdx: "20", effectAs: "percent" } },
      },
      items: [
        { key: "pRef", scope: "input", label: "Outcome in the control group", value: "30", shown: "30%", from: "Methods" },
        { key: "power", scope: "setting", label: "Power", value: "90", shown: "90%", from: "Methods" },
      ],
    },
    incomplete: false,
  };
}

test("an import fills an empty plan, titles it and sets the calculator up", () => {
  const now = emptyPlan();
  const applied = applyPaperImport(now, trialResult(), "blank", "okafor.pdf");
  assert.equal(applied.plan.title, "Early mobilisation after hip fracture surgery");
  assert.equal(applied.plan.paperSource, "Okafor et al., 2021, BMJ");
  assert.equal(applied.plan.answers.question.population, "Adults aged 65 or over after hip fracture surgery");
  assert.equal(applied.plan.answers.design.randomization, "Block randomization (permuted blocks)");
  assert.deepEqual(applied.plan.paperMarks, applied.marks);
  assert.equal(applied.marks["question:timeframe"], "suggested");
  assert.equal(applied.marks["design:design"], "paper");
  // With them go the two answers no paper can give, at "not yet".
  assert.equal(applied.plan.answers.participants.ethics, "Not yet submitted");
  assert.equal(applied.plan.answers.participants.registration, "Planned — not yet registered");
  assert.equal(applied.marks["participants:ethics"], "suggested");
  // Those two are counted apart from the answers suggested where the paper is silent.
  assert.deepEqual([applied.paper, applied.suggested], [6, 1]);
  assert.deepEqual(applied.ownStudy, ["ethics", "registration"]);

  assert.equal(applied.plan.calc?.method, "twoProportions");
  assert.equal(applied.plan.calc?.common.power, "90");
  assert.equal(applied.plan.paperCalc?.items.length, 2);
  // The numbers keep the name of the paper they were found in.
  assert.equal(applied.plan.paperCalc?.source, "Okafor et al., 2021, BMJ");
  assert.equal(applied.calcItems, 2);
  // The plan that was passed in is not changed.
  assert.deepEqual(now, emptyPlan());

  // With no citation read from the document, the file's name stands in for it.
  const unnamed = applyPaperImport(now, { ...trialResult(), source: "", title: "" }, "blank", "okafor.pdf");
  assert.equal(unnamed.plan.paperSource, "okafor.pdf");
  assert.equal(unnamed.plan.title, emptyPlan().title);
});

test("approval and registration are the student's own, whatever a reading says and whatever the study", () => {
  // Nothing sent as the paper's approval or registration reaches the plan.
  const claimed = trialResult();
  claimed.answers.participants = {
    ethics: { value: "Approved", basis: "paper" },
    registration: { value: "ClinicalTrials.gov", basis: "paper" },
    setting: { value: "Hospital — inpatient", basis: "paper" },
  };
  const applied = applyPaperImport(emptyPlan(), claimed, "blank", "okafor.pdf");
  assert.equal(applied.plan.answers.participants.ethics, "Not yet submitted");
  assert.equal(applied.plan.answers.participants.registration, "Planned — not yet registered");
  assert.equal(applied.marks["participants:ethics"], "suggested");
  assert.equal(applied.marks["participants:registration"], "suggested");

  // What the student has said about their own study stands, and is not reported as set.
  const mine: PlanData = { ...emptyPlan(), answers: { participants: { ethics: "Approved" } } };
  const kept = applyPaperImport(mine, trialResult(), "blank", "okafor.pdf");
  assert.equal(kept.plan.answers.participants.ethics, "Approved");
  assert.equal(kept.marks["participants:ethics"], undefined);
  assert.deepEqual(kept.ownStudy, ["registration"]);

  // Registration is put in where it is the rule — a trial, a review — and left to the student elsewhere.
  const cohort: PlanData = { ...emptyPlan(), answers: { design: { design: "Cohort study — prospective" } } };
  const observed = applyPaperImport(cohort, trialResult(), "blank", "okafor.pdf");
  assert.equal(observed.plan.answers.participants.ethics, "Not yet submitted");
  assert.equal(observed.plan.answers.participants.registration, undefined);
  assert.deepEqual(observed.ownStudy, ["ethics"]);

  const review: PlanData = { ...emptyPlan(), answers: { design: { design: "Systematic review / meta-analysis" } } };
  const reviewed = applyPaperImport(review, trialResult(), "blank", "okafor.pdf");
  assert.equal(reviewed.plan.answers.participants?.ethics, undefined);
  assert.equal(reviewed.plan.answers.participants?.registration, "Planned — not yet registered");
  assert.deepEqual(reviewed.ownStudy, ["registration"]);

  // A reading that leaves nothing in the plan sets nothing either.
  const empty = emptyPlan();
  const nothing = applyPaperImport(empty, { ...trialResult(), answers: {} }, "blank", "okafor.pdf");
  assert.equal(nothing.plan, empty);
  assert.deepEqual(nothing.ownStudy, []);
});

test("filling the blanks keeps everything the student has, including work done while the paper was read", () => {
  const now: PlanData = {
    title: "My hip fracture study",
    answers: {
      question: { population: "My own population" },
      // Chosen while the paper was being read: the paper's trial questions no longer apply.
      design: { design: "Cohort study — prospective" },
    },
    paperMarks: { "question:outcome": "paper" },
    calc: { method: "twoMeans", hypothesis: "superiority", common: {}, inputs: { twoMeans: { sd: "4" } } },
  };
  const applied = applyPaperImport(now, trialResult(), "blank", "okafor.pdf");
  assert.equal(applied.plan.title, "My hip fracture study");
  assert.equal(applied.plan.answers.question.population, "My own population");
  assert.equal(applied.plan.answers.design.design, "Cohort study — prospective");
  // A cohort study is not asked how it randomizes.
  assert.equal(applied.plan.answers.design.randomization, undefined);
  assert.equal(applied.marks["design:randomization"], undefined);
  assert.equal(applied.marks["question:population"], undefined);
  assert.equal(applied.plan.answers.question.timeframe, "30 days");
  // Marks from an earlier paper stay, and the calculator is theirs.
  assert.equal(applied.plan.paperMarks?.["question:outcome"], "paper");
  assert.deepEqual(applied.plan.calc, now.calc);
  assert.equal(applied.plan.paperCalc, undefined);
  assert.equal(applied.calcItems, 0);
  assert.deepEqual([applied.paper, applied.suggested], [3, 1]);
  assert.deepEqual(applied.ownStudy, ["ethics"]);
});

test("a reading none of which fits the plan as it is now leaves the plan exactly as it was", () => {
  // Everything the paper answers was answered while it was read, and the calculator is in use.
  const result = trialResult();
  const answers: PlanData["answers"] = {};
  for (const [stepId, byKey] of Object.entries(result.answers)) {
    answers[stepId] = Object.fromEntries(Object.entries(byKey).map(([key, a]) => [key, `${a.value}`]));
  }
  answers.question.population = "My own population";
  const now: PlanData = {
    title: emptyPlan().title,
    answers,
    calc: { method: "twoMeans", hypothesis: "superiority", common: {}, inputs: { twoMeans: { sd: "4" } } },
  };
  const applied = applyPaperImport(now, result, "blank", "okafor.pdf");
  assert.equal(applied.plan, now);
  assert.deepEqual(applied.marks, {});
  assert.deepEqual([applied.paper, applied.suggested, applied.calcItems], [0, 0, 0]);
  // Not even retitled, or credited to the paper.
  assert.equal(applied.plan.title, emptyPlan().title);
  assert.equal(applied.plan.paperSource, undefined);

  // The numbers alone are enough to count as something put in.
  const calcOnly = applyPaperImport({ ...now, calc: undefined }, result, "blank", "okafor.pdf");
  assert.notEqual(calcOnly.plan, now);
  assert.deepEqual(calcOnly.marks, {});
  assert.equal(calcOnly.calcItems, 2);
});

test("a second paper is named beside the first while answers from the first are still to check", () => {
  const first = applyPaperImport(emptyPlan(), trialResult(), "blank", "okafor.pdf").plan;
  const second = (): PaperImportResult => ({
    ...trialResult(),
    source: "Lindqvist et al., 2023, Trials",
    answers: { analysis: { software: { value: "R", basis: "paper" } } },
  });

  // Okafor's answers are not yet checked: both papers are named.
  const both = applyPaperImport(first, second(), "blank", "lindqvist.pdf");
  assert.equal(both.plan.paperSource, "Okafor et al., 2021, BMJ; Lindqvist et al., 2023, Trials");
  assert.equal(both.plan.answers.analysis.software, "R");
  // The calculator, set up from the first, keeps the first one's name.
  assert.equal(both.plan.paperCalc?.source, "Okafor et al., 2021, BMJ");

  // Reading one of them again names it once.
  const again = applyPaperImport(both.plan, { ...second(), answers: { analysis: { missing: { value: "Multiple imputation", basis: "paper" } } } }, "blank", "x.pdf");
  assert.equal(again.plan.paperSource, "Okafor et al., 2021, BMJ; Lindqvist et al., 2023, Trials");

  // Once everything from the first has been checked, only the second is named.
  const checked: PlanData = { ...first, paperMarks: {} };
  delete checked.paperCalc;
  assert.equal(applyPaperImport(checked, second(), "blank", "lindqvist.pdf").plan.paperSource, "Lindqvist et al., 2023, Trials");
  // Replacing leaves nothing of the first.
  assert.equal(applyPaperImport(first, second(), "replace", "lindqvist.pdf").plan.paperSource, "Lindqvist et al., 2023, Trials");
  // Two names too long to keep together: the new one is kept.
  const long = applyPaperImport({ ...first, paperSource: "A".repeat(590) }, second(), "blank", "lindqvist.pdf");
  assert.equal(long.plan.paperSource, "Lindqvist et al., 2023, Trials");
});

test("replacing swaps the answers and the calculation for the paper's", () => {
  const now: PlanData = {
    title: "My hip fracture study",
    answers: { question: { population: "My own population", comparator: "Bed rest" } },
    paperMarks: { "question:comparator": "paper" },
    skippedSteps: ["analysis"],
    calc: { method: "twoMeans", hypothesis: "superiority", common: {}, inputs: { twoMeans: { sd: "4" } } },
  };
  const applied = applyPaperImport(now, trialResult(), "replace", "okafor.pdf");
  assert.equal(applied.plan.title, "Early mobilisation after hip fracture surgery");
  assert.equal(applied.plan.answers.question.population, "Adults aged 65 or over after hip fracture surgery");
  assert.equal(applied.plan.answers.question.comparator, undefined);
  assert.deepEqual(applied.plan.paperMarks, applied.marks);
  assert.deepEqual(applied.plan.skippedSteps, ["analysis"]);
  assert.equal(applied.plan.calc?.method, "twoProportions");
});

test("the calculator is left alone when its numbers were read for a different calculation", () => {
  // The student changed the outcome while the paper was being read.
  const now: PlanData = { ...emptyPlan(), answers: { definitions: { primaryOutcomeType: "Continuous" } } };
  const applied = applyPaperImport(now, trialResult(), "blank", "okafor.pdf");
  assert.equal(applied.plan.answers.definitions.primaryOutcomeType, "Continuous");
  assert.equal(applied.plan.calc, undefined);
  assert.equal(applied.plan.paperCalc, undefined);
  assert.equal(applied.calcItems, 0);

  // Nor is anything stored that is not a list of plain numbers.
  const odd = trialResult();
  odd.calc!.items = [{ key: "pRef", value: 30 }, null, "x"] as never;
  const cleaned = applyPaperImport(emptyPlan(), odd, "blank", "okafor.pdf");
  assert.equal(cleaned.plan.calc, undefined);
  assert.equal(cleaned.calcItems, 0);
});

test("undoing an import puts back what it changed, and keeps what the student changed since", () => {
  const before: PlanData = {
    title: "My hip fracture study",
    answers: { question: { population: "My own population", comparator: "Bed rest" } },
    paperMarks: { "question:comparator": "paper" },
    calc: { method: "twoMeans", hypothesis: "superiority", common: {}, inputs: { twoMeans: { sd: "4" } } },
  };
  const after = applyPaperImport(before, trialResult(), "replace", "okafor.pdf").plan;

  // Straight away, everything goes back.
  const undone = revertPaperImport(after, before, after);
  assert.deepEqual(undone.plan.answers.question, before.answers.question);
  assert.deepEqual(undone.plan.answers.design, {});
  assert.equal(undone.plan.title, "My hip fracture study");
  assert.equal(undone.plan.paperSource, undefined);
  assert.deepEqual(undone.plan.paperMarks, before.paperMarks);
  assert.deepEqual(undone.plan.calc, before.calc);
  assert.equal(undone.plan.paperCalc, undefined);
  assert.ok(undone.reverted.includes("question:population"));
  assert.ok(undone.reverted.includes("question:comparator"));
  assert.ok(undone.reverted.includes("design:design"));

  // After some work on the imported plan, that work survives the undo.
  const now: PlanData = {
    ...after,
    title: "Early mobilisation in my hospital",
    answers: {
      ...after.answers,
      question: { ...after.answers.question, timeframe: "90 days", outcome: "Walking unaided" },
    },
    paperMarks: { ...after.paperMarks },
    calc: { ...after.calc!, inputs: { twoProportions: { pRef: "35", pIdx: "20", effectAs: "percent" } } },
  };
  delete now.paperMarks!["question:timeframe"];
  const later = revertPaperImport(now, before, after);
  assert.equal(later.plan.title, "Early mobilisation in my hospital");
  // Changed since the import, and answered since it: both stay.
  assert.equal(later.plan.answers.question.timeframe, "90 days");
  assert.equal(later.plan.answers.question.outcome, "Walking unaided");
  assert.ok(!later.reverted.includes("question:timeframe"));
  // Still as the paper gave it: back to what it was.
  assert.equal(later.plan.answers.question.population, "My own population");
  assert.equal(later.plan.answers.question.comparator, "Bed rest");
  assert.equal(later.plan.answers.design.design, undefined);
  assert.deepEqual(later.plan.paperMarks, { "question:comparator": "paper" });
  // The calculator has been worked on, so it is left as it is.
  assert.deepEqual(later.plan.calc, now.calc);
  assert.deepEqual(later.plan.paperCalc, now.paperCalc);

  // A plan that has been saved comes back from the database with its keys in
  // another order. That is not work on the calculator: it still goes back.
  const reordered = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(reordered)
      : value && typeof value === "object"
        ? Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reordered(v)]))
        : value;
  const saved = reordered(JSON.parse(JSON.stringify(after))) as PlanData;
  assert.notEqual(JSON.stringify(saved.calc), JSON.stringify(after.calc));
  const undoneAfterSave = revertPaperImport(saved, before, after);
  assert.deepEqual(undoneAfterSave.plan.calc, before.calc);
  assert.equal(undoneAfterSave.plan.paperCalc, undefined);
  assert.deepEqual(undoneAfterSave.plan.answers.question, before.answers.question);
});

test("undoing takes the mark off an answer the paper happened to give in the same words", () => {
  // The student had already chosen the design the paper turns out to have.
  const before: PlanData = { ...emptyPlan(), answers: { design: { design: RCT } } };
  const after = applyPaperImport(before, trialResult(), "replace", "okafor.pdf").plan;
  assert.equal(after.answers.design.design, RCT);
  assert.equal(after.paperMarks?.["design:design"], "paper");

  const undone = revertPaperImport(after, before, after);
  assert.equal(undone.plan.answers.design.design, RCT);
  assert.deepEqual(undone.plan.paperMarks, {});
  assert.ok(undone.reverted.includes("design:design"));

  // Checked since the import: there is no mark left to take off, and nothing to restore.
  const checked: PlanData = { ...after, paperMarks: { ...after.paperMarks } };
  delete checked.paperMarks!["design:design"];
  const later = revertPaperImport(checked, before, after);
  assert.equal(later.plan.answers.design.design, RCT);
  assert.ok(!later.reverted.includes("design:design"));
  assert.deepEqual(later.plan.paperMarks, {});
});

test("what is still to check counts only answers that are part of the plan now", () => {
  const { plan } = framedTrial();
  const marked: PlanData = {
    ...plan,
    answers: {
      ...plan.answers,
      question: { ...plan.answers.question, population: "adults", outcome: "" },
      analysis: { primaryTest: "Chi-square test" },
      literature: { gap: "Longer follow-up" },
    },
    skippedSteps: ["literature"],
    removed: { analysis: ["software"] },
    paperMarks: {
      "question:questionType": "paper",
      "question:population": "paper",
      // Marked, but emptied since: nothing to check.
      "question:outcome": "paper",
      // In a section the student skipped.
      "literature:gap": "suggested",
      "analysis:primaryTest": "suggested",
      // Removed from the plan.
      "analysis:software": "paper",
      // Not a question of a parallel-group trial.
      "definitions:referenceStandard": "paper",
    },
  };
  assert.deepEqual(uncheckedFromPaper(marked), {
    total: 3,
    answers: 3,
    tokens: ["question:questionType", "question:population", "analysis:primaryTest"],
    calc: false,
    byStep: { question: 2, analysis: 1 },
    firstStep: "question",
  });
  assert.deepEqual(describeUnchecked(uncheckedFromPaper(marked)), { what: "3 answers", plural: true });

  // The calculator's numbers are one more thing to check, in their section…
  const withCalc: PlanData = {
    ...marked,
    calc: { method: "twoProportions", hypothesis: "superiority", common: {}, inputs: { twoProportions: { pRef: "30" } } },
    paperCalc: {
      method: "twoProportions",
      items: [{ key: "pRef", scope: "input", label: "Outcome", value: "30", shown: "30%", from: "Methods" }],
    },
  };
  assert.deepEqual(uncheckedFromPaper(withCalc).byStep, { question: 2, sampleSize: 1, analysis: 1 });
  assert.equal(uncheckedFromPaper(withCalc).total, 4);
  assert.equal(uncheckedFromPaper(withCalc).answers, 3);
  assert.deepEqual(describeUnchecked(uncheckedFromPaper(withCalc)), {
    what: "3 answers and the sample-size numbers",
    plural: true,
  });
  const calcOnly = uncheckedFromPaper({ ...withCalc, paperMarks: {} });
  assert.deepEqual([calcOnly.total, calcOnly.answers, calcOnly.firstStep], [1, 0, "sampleSize"]);
  assert.deepEqual(describeUnchecked(calcOnly), { what: "the sample-size numbers", plural: true });
  assert.deepEqual(describeUnchecked(uncheckedFromPaper({ ...marked, paperMarks: { "question:population": "paper" } })), {
    what: "1 answer",
    plural: false,
  });
  // …until the student has replaced them with their own.
  const replaced: PlanData = {
    ...withCalc,
    calc: { ...withCalc.calc!, inputs: { twoProportions: { pRef: "35" } } },
  };
  assert.equal(uncheckedFromPaper(replaced).byStep.sampleSize, undefined);
  assert.deepEqual(uncheckedFromPaper(emptyPlan()), {
    total: 0,
    answers: 0,
    tokens: [],
    calc: false,
    byStep: {},
    firstStep: null,
  });
});

test("what reading a paper left in a plan is checked when the plan is read back", () => {
  // Shown as text all through the wizard: anything else stored under these names is dropped.
  const stored = asPlanData({
    title: "A plan",
    answers: {},
    paperSource: { title: "not a citation" },
    paperMarks: { "question:population": "paper", "question:outcome": "approved", "design:design": { basis: "paper" } },
    paperCalc: {
      method: "twoProportions",
      items: [{ key: "pRef", value: "30", label: 5, from: ["Methods"] }, null, "x", { key: "pIdx" }],
      source: 12,
    },
  });
  assert.equal(stored.paperSource, undefined);
  assert.deepEqual(stored.paperMarks, { "question:population": "paper" });
  assert.deepEqual(stored.paperCalc, {
    method: "twoProportions",
    items: [{ key: "pRef", scope: "input", label: "", value: "30", shown: "", from: "" }],
  });
  assert.doesNotThrow(() => uncheckedFromPaper(stored));

  assert.equal(asPlanData({ answers: {}, paperSource: "x".repeat(5000) }).paperSource!.length, 600);
  assert.deepEqual(asPlanData({ answers: {}, paperMarks: ["paper"] }).paperMarks, {});
  // A note without a calculation, or without a number, is no note.
  assert.equal(asPlanData({ answers: {}, paperCalc: { method: "twoProportions", items: [] } }).paperCalc, undefined);
  assert.equal(asPlanData({ answers: {}, paperCalc: "twoProportions" }).paperCalc, undefined);
  // A plan without any of them is read as it was.
  assert.deepEqual(asPlanData({ title: "Plain", answers: { question: { population: "Adults" } } }), {
    title: "Plain",
    answers: { question: { population: "Adults" } },
  });
});

test("a PDF is recognized by its header", () => {
  assert.equal(looksLikePdf(new TextEncoder().encode("%PDF-1.7\n…")), true);
  assert.equal(looksLikePdf(new TextEncoder().encode("\n\n%PDF-1.4")), true);
  assert.equal(looksLikePdf(new TextEncoder().encode("PK\u0003\u0004 a docx")), false);
  assert.equal(looksLikePdf(new Uint8Array()), false);
});
