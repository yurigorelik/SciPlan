import { test } from "node:test";
import assert from "node:assert/strict";
import {
  type ImportedAnswers,
  applyImportAnswers,
  countImported,
  describeQuestions,
  frameQuestions,
  importBase,
  looksLikePdf,
  openQuestions,
  parseImportAnswers,
  parseTag,
  pruneImported,
} from "./paperImport";
import { STEPS, emptyPlan, visibleFields, type PlanData } from "./steps";

const RCT = "Randomized controlled trial — parallel groups";
const CAUSAL = "Causal / interventional (does X change Y?)";

const answer = (key: string, text: string, basis = "paper") =>
  `<answer key="${key}" basis="${basis}">${text}</answer>`;

test("an empty plan is framed by the five answers the other questions depend on", () => {
  assert.deepEqual(
    frameQuestions(emptyPlan()).map((q) => q.id),
    [
      "question.questionType",
      "design.design",
      "design.dataSource",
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
  assert.deepEqual(frameQuestions(plan).map((q) => q.id), ["design.design"]);
  const open = openQuestions(plan).map((q) => q.id);
  assert.ok(!open.includes("question.questionType"));
  assert.ok(!open.includes("design.dataSource"));
  assert.ok(!open.some((id) => id.startsWith("definitions.")));
  assert.ok(open.includes("analysis.primaryAnalysis") || open.some((id) => id.startsWith("analysis.")));
});

test("replacing starts from no answers but keeps the shape of the plan", () => {
  const plan: PlanData = {
    ...emptyPlan(),
    answers: { question: { population: "adults" } },
    skippedSteps: ["literature"],
  };
  assert.equal(importBase(plan, "blank"), plan);
  const base = importBase(plan, "replace");
  assert.deepEqual(base.answers, {});
  assert.deepEqual(base.skippedSteps, ["literature"]);
  assert.deepEqual(plan.answers, { question: { population: "adults" } });
});

test("answers are read with their basis, and an unmarked answer counts as suggested", () => {
  const parsed = parseImportAnswers(
    [
      answer("question.population", "Adults with COPD &amp; heart failure"),
      answer("question.timeframe", "12 months", "suggested"),
      '<answer key="question.outcome">Death</answer>',
      '<answer basis="paper" key="question.comparator">Usual care</answer>',
    ].join("\n"),
  );
  assert.deepEqual(parsed["question.population"], { text: "Adults with COPD & heart failure", basis: "paper" });
  assert.equal(parsed["question.timeframe"].basis, "suggested");
  assert.equal(parsed["question.outcome"].basis, "suggested");
  assert.deepEqual(parsed["question.comparator"], { text: "Usual care", basis: "paper" });
});

test("tags are read from the reply", () => {
  assert.equal(parseTag("<source>Smith et al., 2021</source>\n<title>A trial</title>", "title"), "A trial");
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
});

test("the second pass asks what applies to the framed study, under its wording", () => {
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

  const text = describeQuestions(openQuestions(plan));
  assert.match(text, /Index test/);
  assert.match(text, /Reference standard/);
  assert.match(text, /── Section: Statistical methods ──/);
  assert.doesNotMatch(text, /key: definitions\.primaryOutcomeType/);
});

test("pruning never touches an answer the student gave", () => {
  const plan: PlanData = {
    ...emptyPlan(),
    answers: { design: { design: "Diagnostic accuracy study" }, definitions: { primaryOutcomeType: "Binary" } },
  };
  const out = pruneImported(plan, {});
  assert.equal(out.plan, plan);
});

test("a full import fills every question of a trial and leaves a consistent plan", () => {
  let plan = emptyPlan();
  let imported: ImportedAnswers = {};
  ({ plan, imported } = applyImportAnswers(
    plan,
    frameQuestions(plan),
    [
      answer("question.questionType", CAUSAL),
      answer("design.design", RCT),
      answer("design.dataSource", "Collecting new primary data"),
      answer("definitions.primaryOutcomeType", "Binary"),
      answer("definitions.exposureType", "Binary (two levels)"),
    ].join("\n"),
    imported,
  ));
  ({ plan, imported } = pruneImported(plan, imported));
  const open = openQuestions(plan);
  // Answer every question with its first option, or with text.
  const reply = open
    .map((q) => answer(q.id, q.field.options?.[0] ?? `Text for ${q.field.label}`, "suggested"))
    .join("\n");
  ({ plan, imported } = applyImportAnswers(plan, open, reply, imported));
  ({ plan, imported } = pruneImported(plan, imported));

  assert.equal(openQuestions(plan).length, 0);
  // Every imported answer belongs to a question the plan still asks.
  for (const [stepId, byKey] of Object.entries(imported)) {
    const step = STEPS.find((s) => s.id === stepId)!;
    const keys = visibleFields(plan, step).map((f) => f.key);
    for (const key of Object.keys(byKey)) assert.ok(keys.includes(key), `${stepId}.${key}`);
  }
  const counts = countImported(imported);
  assert.equal(counts.paper, 5);
  assert.ok(counts.suggested > 30);
});

test("a PDF is recognized by its header", () => {
  assert.equal(looksLikePdf(new TextEncoder().encode("%PDF-1.7\n…")), true);
  assert.equal(looksLikePdf(new TextEncoder().encode("\n\n%PDF-1.4")), true);
  assert.equal(looksLikePdf(new TextEncoder().encode("PK\u0003\u0004 a docx")), false);
  assert.equal(looksLikePdf(new Uint8Array()), false);
});
