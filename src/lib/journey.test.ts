// What the journey's sketches read out of a plan: only answers that are part
// of the plan, lists and references as the student typed them, the question
// as a sentence, and the same sample-size arithmetic the planner shows.

import assert from "node:assert/strict";
import { test } from "node:test";

import { DESIGNS } from "./designs";
import {
  SUGGESTED_DESIGNS,
  assembleQuestion,
  beforeBracket,
  clip,
  count,
  dotScale,
  firstLine,
  listItems,
  questionFrame,
  readPlan,
  references,
  sampleSummary,
  stageHeadline,
  suggestedDesigns,
  wordCount,
} from "./journey";
import { calcContextFor, planCalcState } from "./planCalc";
import { calculate } from "./stats";
import { type PlanData, STEPS, emptyPlan } from "./steps";

const RCT = "Randomized controlled trial — parallel groups";
const COHORT = "Cohort study — prospective";
const CAUSAL = "Causal / interventional (does X change Y?)";

function plan(answers: PlanData["answers"], extra: Partial<PlanData> = {}): PlanData {
  return { ...emptyPlan(), answers, ...extra };
}

const COMMON = {
  icc: "", arms: "2", conf: "95", alpha: "0.05", power: "80", sides: "2", cluster: "no", dropout: "10",
  ratioIdx: "1", ratioRef: "1", clusterCv: "0", adjustArms: "no", clusterSize: "",
};

// ───────────────────────── reading answers ─────────────────────────

test("a sketch reads the answers that are part of the plan", () => {
  const p = readPlan(
    plan({
      question: { questionType: CAUSAL, population: "  Adults with asthma  " },
      literature: { databases: ["PubMed / MEDLINE", "Embase"] },
      design: { design: RCT },
    }),
  );
  assert.equal(p.text("question", "population"), "Adults with asthma");
  assert.deepEqual(p.list("literature", "databases"), ["PubMed / MEDLINE", "Embase"]);
  assert.equal(p.text("literature", "databases"), "PubMed / MEDLINE, Embase");
  assert.equal(p.text("question", "outcome"), "");
  assert.deepEqual(p.list("question", "outcome"), []);
  assert.equal(p.asked("design", "randomization"), true);
  assert.equal(p.ctx.family, "parallel");
});

test("an answer left behind by an earlier design is not read", () => {
  // Randomization was answered while the plan was a trial; it is now a cohort study.
  const p = readPlan(plan({ design: { design: COHORT, randomization: "Simple randomization" } }));
  assert.equal(p.asked("design", "randomization"), false);
  assert.equal(p.text("design", "randomization"), "");
  assert.deepEqual(p.list("design", "randomization"), []);
});

test("a removed question and a skipped section read as empty", () => {
  const data = plan(
    {
      question: { questionType: CAUSAL, timeframe: "6 months", population: "Adults" },
      literature: { gap: "Nothing is known", databases: ["Embase"] },
    },
    { removed: { question: ["timeframe"] }, skippedSteps: ["literature"] },
  );
  const p = readPlan(data);
  assert.equal(p.asked("question", "timeframe"), false);
  assert.equal(p.text("question", "timeframe"), "");
  assert.equal(p.text("question", "population"), "Adults");
  assert.equal(p.asked("literature", "gap"), false);
  assert.equal(p.text("literature", "gap"), "");
  assert.deepEqual(p.list("literature", "databases"), []);
  assert.deepEqual(p.fields("literature"), []);
});

test("questions are named as they are worded for the study", () => {
  const diagnostic = readPlan(plan({ design: { design: "Diagnostic accuracy study" } }));
  assert.equal(diagnostic.label("definitions", "exposureName"), "Index test");
  assert.equal(diagnostic.label("definitions", "primaryOutcomeName"), "Target condition");
  const trial = readPlan(plan({ design: { design: RCT } }));
  assert.equal(trial.label("definitions", "exposureName"), "Intervention");
  assert.equal(trial.label("definitions", "noSuchQuestion"), "");
  assert.equal(trial.asked("noSuchSection", "anything"), false);
});

// ───────────────────────── text ─────────────────────────

test("a free-text list is read one item per line, without its bullets", () => {
  assert.deepEqual(listItems("- Age 18 or older\n• Asthma\n\n  3. Able to consent \n(4) On treatment\n* Starred"), [
    "Age 18 or older",
    "Asthma",
    "Able to consent",
    "On treatment",
    "Starred",
  ]);
  assert.deepEqual(listItems(""), []);
  assert.deepEqual(listItems("  \n \r\n"), []);
  // A number that is part of the item is kept.
  assert.deepEqual(listItems("18 years or older\n2 or more exacerbations"), ["18 years or older", "2 or more exacerbations"]);
});

test("long text is shortened at a word, and short text is left alone", () => {
  assert.equal(clip("Short enough", 40), "Short enough");
  assert.equal(clip("  Several   spaces\nand a line break ", 60), "Several spaces and a line break");
  const cut = clip("Adults aged 40 to 75 with type 2 diabetes starting a statin", 30);
  assert.ok(cut.length <= 30, cut);
  assert.ok(cut.endsWith("…"));
  assert.equal(cut, "Adults aged 40 to 75 with…");
  // No space to break at: cut where the room runs out.
  assert.equal(clip("Pneumonoultramicroscopicsilicovolcanoconiosis", 12), "Pneumonoult…");
  // Punctuation is not left hanging before the ellipsis.
  assert.equal(clip("First part, second part and a third", 13), "First part…");
});

test("small readings of text", () => {
  assert.equal(firstLine("\n  224 per group, 448 total \nEffect size 0.33\n"), "224 per group, 448 total");
  assert.equal(firstLine(""), "");
  assert.equal(wordCount("  one two\nthree  "), 3);
  assert.equal(wordCount("   "), 0);
  assert.equal(beforeBracket("Superiority (expect a difference)"), "Superiority");
  assert.equal(beforeBracket("Thematic analysis"), "Thematic analysis");
  assert.equal(count(1, "paper"), "1 paper");
  assert.equal(count(3, "paper"), "3 papers");
  assert.equal(count(0, "criterion", "criteria"), "0 criteria");
  assert.equal(count(1200, "word"), "1,200 words");
});

// ───────────────────────── key papers ─────────────────────────

test("key papers are read one per line, as the kind of reference each is", () => {
  const refs = references(
    [
      "Cochrane review https://doi.org/10.1002/14651858.CD000011.pub4.",
      "PMID: 28419284 pharmacist care",
      "https://pubmed.ncbi.nlm.nih.gov/29247501/",
      "Guideline https://www.nice.org.uk/guidance/ng28",
      "10.1136/bmj.n71",
      "Local audit 2025: one in three stops",
      "",
    ].join("\n"),
  );
  assert.equal(refs.length, 6);
  assert.deepEqual(refs[0], {
    kind: "doi",
    title: "Cochrane review",
    source: "doi:10.1002/14651858.CD000011.pub4",
    href: "https://doi.org/10.1002/14651858.CD000011.pub4",
  });
  assert.deepEqual(refs[1], {
    kind: "pubmed",
    title: "pharmacist care",
    source: "PubMed 28419284",
    href: "https://pubmed.ncbi.nlm.nih.gov/28419284/",
  });
  assert.deepEqual(refs[2], {
    kind: "pubmed",
    title: "",
    source: "PubMed 29247501",
    href: "https://pubmed.ncbi.nlm.nih.gov/29247501/",
  });
  assert.deepEqual(refs[3], {
    kind: "link",
    title: "Guideline",
    source: "nice.org.uk",
    href: "https://www.nice.org.uk/guidance/ng28",
  });
  assert.equal(refs[4].kind, "doi");
  assert.equal(refs[4].href, "https://doi.org/10.1136/bmj.n71");
  assert.deepEqual(refs[5], { kind: "note", title: "Local audit 2025: one in three stops", source: "" });
});

test("only web addresses become links", () => {
  for (const line of ["javascript:alert(1)", "data:text/html,<b>x</b>", "file:///etc/passwd", "ftp://example.org/a.pdf"]) {
    const [ref] = references(line);
    assert.equal(ref.kind, "note", line);
    assert.equal(ref.href, undefined, line);
  }
  for (const ref of references("see https://example.org/a b\nPMID 12345678\n10.1000/xyz123")) {
    assert.match(ref.href ?? "", /^https:\/\//);
  }
  assert.deepEqual(references(""), []);
});

// ───────────────────────── the question ─────────────────────────

test("the building blocks read as a sentence for the kind of question", () => {
  const causal = questionFrame(readPlan(plan({ question: { questionType: CAUSAL, population: "Adults" } })));
  assert.deepEqual(
    causal.map((s) => [s.key, s.lead]),
    [
      ["population", "In"],
      ["intervention", "does"],
      ["comparator", "compared with"],
      ["outcome", "change"],
      ["timeframe", ""],
    ],
  );
  assert.equal(causal[0].value, "Adults");
  assert.deepEqual(causal.map((s) => s.letter), ["P", "I", "C", "O", "T"]);

  const diagnostic = questionFrame(readPlan(plan({ question: { questionType: "Diagnostic (test accuracy)" } })));
  assert.deepEqual(
    diagnostic.filter((s) => s.key !== "timeframe").map((s) => s.lead),
    ["In", "how accurately does", "judged against", "detect"],
  );
  assert.equal(diagnostic.find((s) => s.key === "intervention")!.name, "Index test");

  // Before the kind is chosen the blocks are listed, but not yet joined.
  const plain = questionFrame(readPlan(plan({})));
  assert.ok(plain.length >= 4);
  assert.ok(plain.every((s) => s.lead === ""));

  // Every block names a question that exists, for every kind of question.
  const kinds = STEPS.find((s) => s.id === "question")!.fields.find((f) => f.key === "questionType")!.options!;
  for (const kind of kinds) {
    const p = readPlan(plan({ question: { questionType: kind } }));
    assert.ok(p.ctx.question, kind);
    const frame = questionFrame(p);
    assert.ok(frame.length >= 2, kind);
    for (const slot of frame) {
      assert.ok(p.asked("question", slot.key), `${kind}: ${slot.key}`);
      assert.ok(slot.name, `${kind}: ${slot.key} has a name`);
      assert.match(slot.letter, /^[A-Z]$/, `${kind}: ${slot.key}`);
    }
  }
});

test("a removed block is left out of the frame", () => {
  const p = readPlan(plan({ question: { questionType: CAUSAL } }, { removed: { question: ["comparator"] } }));
  assert.deepEqual(
    questionFrame(p).map((s) => s.key),
    ["population", "intervention", "outcome", "timeframe"],
  );
});

test("the blocks are joined into one sentence once they are all in place", () => {
  const answers = {
    questionType: CAUSAL,
    population: "adults with asthma",
    intervention: "a written action plan",
    comparator: "usual care.",
    outcome: "emergency visits?",
  };
  const built = assembleQuestion(readPlan(plan({ question: answers })));
  assert.ok(built);
  assert.equal(
    built.text,
    "In adults with asthma, does a written action plan, compared with usual care, change emergency visits?",
  );
  assert.deepEqual(built.parts[0], { sep: "", lead: "In", value: "adults with asthma" });
  assert.deepEqual(built.parts[3], { sep: ", ", lead: "change", value: "emergency visits" });
  assert.equal(built.parts.map((p) => `${p.sep}${p.lead} ${p.value}`).join("") + "?", built.text);
  assert.equal(built.time, "");

  const timed = assembleQuestion(readPlan(plan({ question: { ...answers, timeframe: "12 months." } })));
  assert.equal(timed!.time, "12 months");
  assert.ok(timed!.text.endsWith("change emergency visits (time frame: 12 months)?"));

  // Not before the kind of question is known, and not with a block missing.
  assert.equal(assembleQuestion(readPlan(plan({ question: { ...answers, questionType: "" } }))), null);
  assert.equal(assembleQuestion(readPlan(plan({ question: { ...answers, comparator: "" } }))), null);
  // With the comparator removed from the plan, the sentence does without it.
  const without = assembleQuestion(
    readPlan(plan({ question: { ...answers, comparator: "" } }, { removed: { question: ["comparator"] } })),
  );
  assert.equal(without!.text, "In adults with asthma, does a written action plan change emergency visits?");
  // Without the population, the sentence still opens with a capital.
  const headless = assembleQuestion(readPlan(plan({ question: answers }, { removed: { question: ["population"] } })));
  assert.equal(headless!.text, "Does a written action plan, compared with usual care, change emergency visits?");
});

test("the sentence is punctuated for each kind of question", () => {
  const blocks = { population: "P", intervention: "I", comparator: "C", outcome: "O" };
  const sentence = (questionType: string) => assembleQuestion(readPlan(plan({ question: { questionType, ...blocks } })))!.text;
  assert.equal(sentence("Descriptive (what is happening?)"), "In P, what is O?");
  assert.equal(sentence("Associational / correlational"), "In P, is I, compared with C, associated with O?");
  assert.equal(sentence(CAUSAL), "In P, does I, compared with C, change O?");
  assert.equal(sentence("Predictive / prognostic"), "In P, how well do I predict O?");
  assert.equal(sentence("Diagnostic (test accuracy)"), "In P, how accurately does I, judged against C, detect O?");
  assert.equal(
    sentence("Exploratory / qualitative (how or why? experiences and views)"),
    "Among P, what can be learned about I?",
  );
  assert.equal(
    sentence("Evidence synthesis (what does existing research show?)"),
    "In P, what does existing research show about I, compared with C, for O?",
  );
});

// ───────────────────────── designs that fit ─────────────────────────

test("every suggested design is one the student can choose", () => {
  const labels = new Set(DESIGNS.map((d) => d.label));
  for (const [kind, list] of Object.entries(SUGGESTED_DESIGNS)) {
    assert.ok(list.length > 0, kind);
    assert.equal(new Set(list).size, list.length, `${kind}: no design twice`);
    for (const label of list) assert.ok(labels.has(label), `${kind}: ${label}`);
  }
  const causal = suggestedDesigns("causal");
  assert.equal(causal[0].label, RCT);
  assert.ok(causal.every((d) => d.about.length > 0 && d.about.endsWith(".")));
  assert.deepEqual(suggestedDesigns(null), []);
});

// ───────────────────────── sample size ─────────────────────────

test("the strip shows the planner's own arithmetic", () => {
  const data = plan(
    { design: { design: RCT }, definitions: { exposureType: "Binary (two levels)", primaryOutcomeType: "Continuous" } },
    {
      calc: {
        method: "twoMeans",
        hypothesis: "superiority",
        common: { ...COMMON, power: "90", dropout: "15" },
        inputs: { twoMeans: { diff: "10", sd: "30" } },
      } as PlanData["calc"],
      feasibility: {
        mode: "recruit",
        values: { sites: "3", months: "12", usable: "100", records: "", takePart: "50", perSiteMonth: "25" },
      } as PlanData["feasibility"],
    },
  );
  const s = sampleSummary(data);
  const direct = calculate(planCalcState(data), calcContextFor(data));
  assert.ok(s.outcome?.ok && direct.ok);
  assert.equal(s.untouched, false);
  assert.equal(s.method?.id, "twoMeans");
  assert.equal(s.outcome.totalRecruit, direct.totalRecruit);
  assert.equal(s.outcome.totalRecruit, 450);
  assert.ok(s.feasibility?.ok);
  assert.equal(s.feasibility.required, 450);
  assert.equal(s.feasibility.achievable, 450);
  assert.equal(s.reach, null);
});

test("before the calculator is used, the strip says so", () => {
  const s = sampleSummary(
    plan({ design: { design: RCT }, definitions: { exposureType: "Binary (two levels)", primaryOutcomeType: "Continuous" } }),
  );
  assert.equal(s.untouched, true);
  assert.equal(s.method?.id, "twoMeans");
  // Nothing has been entered, so there is no number to show.
  assert.equal(s.outcome?.ok, false);
  assert.equal(s.feasibility, null);
});

test("a design that is not sized by a calculation has none", () => {
  const s = sampleSummary(plan({ design: { design: "Qualitative study" } }));
  assert.equal(s.method, null);
  assert.equal(s.outcome, null);
  assert.equal(s.feasibility, null);
  assert.ok(s.suggestion.guidance);
});

test("the sample is drawn with a round number of people to a dot", () => {
  assert.deepEqual(dotScale(0), { per: 1, dots: 0 });
  assert.deepEqual(dotScale(-5), { per: 1, dots: 0 });
  assert.deepEqual(dotScale(96, 96), { per: 1, dots: 96 });
  assert.deepEqual(dotScale(450, 96), { per: 5, dots: 90 });
  assert.deepEqual(dotScale(3315, 96), { per: 50, dots: 66 });
  assert.equal(dotScale(1, 96).dots, 1);
  for (const total of [1, 7, 97, 120, 121, 999, 12345, 480000, 9.9e6, 5e8]) {
    for (const max of [24, 96, 120]) {
      const { per, dots } = dotScale(total, max);
      assert.ok(dots >= 1 && dots <= max, `${total} with at most ${max}: ${dots} dots`);
      assert.ok(per >= 1);
      // The picture is within one dot of the true number.
      assert.ok(Math.abs(dots * per - total) <= per, `${total}: ${dots} × ${per}`);
    }
  }
});

// ───────────────────────── one line per section ─────────────────────────

test("each section is summed up in one line", () => {
  const data = plan({
    question: {
      questionType: CAUSAL,
      population: "adults with asthma",
      intervention: "a written action plan",
      comparator: "usual care",
      outcome: "emergency visits",
    },
    literature: {
      databases: ["PubMed / MEDLINE", "Embase"],
      links: "https://doi.org/10.1136/bmj.n71",
      evidence: "three words here",
      gap: "No trial in adults.",
    },
    design: { design: RCT, comparatorType: "Usual care / standard of care", blinding: "Double-blind" },
    participants: {
      setting: ["Primary care / general practice"],
      sampling: "All consecutive eligible people",
      inclusion: "Adults\nAsthma",
      exclusion: "COPD",
    },
    definitions: { exposureName: "Action plan", primaryOutcomeName: "Emergency visits", primaryOutcomeType: "Count / rate" },
    sampleSize: { targetN: "200 in total\nBased on a rate ratio of 0.7" },
    analysis: { primaryTest: "Poisson / negative binomial regression", effectMeasure: "Rate ratio" },
  });
  const p = readPlan(data);
  assert.equal(
    stageHeadline(p, "question"),
    "In adults with asthma, does a written action plan, compared with usual care, change emergency visits?",
  );
  assert.equal(stageHeadline(p, "literature"), "2 sources searched · 1 key paper · 3 words of evidence pasted · gap stated");
  assert.equal(
    stageHeadline(p, "design"),
    `${RCT} · comparison: usual care / standard of care · Double-blind`,
  );
  assert.equal(
    stageHeadline(p, "participants"),
    "Primary care / general practice · All consecutive eligible people · 2 inclusion criteria · 1 exclusion criterion",
  );
  assert.equal(stageHeadline(p, "definitions"), "Action plan → Emergency visits (count / rate)");
  // Only the first line of a longer justification.
  assert.equal(stageHeadline(p, "sampleSize"), "200 in total");
  assert.equal(stageHeadline(p, "analysis"), "Poisson / negative binomial regression · Rate ratio");
  assert.equal(stageHeadline(p, "noSuchSection"), "");

  // The student's own sentence comes before the assembled one.
  const own = readPlan({ ...data, answers: { ...data.answers, question: { ...data.answers.question, question: "Does a plan help?" } } });
  assert.equal(stageHeadline(own, "question"), "Does a plan help?");
});

test("a section with nothing in it has no line, and a skipped one is not read", () => {
  const empty = readPlan(plan({}));
  for (const step of STEPS) assert.equal(stageHeadline(empty, step.id), "", step.id);

  const skipped = readPlan(
    plan({ sampleSize: { targetN: "200 in total" }, analysis: { primaryTest: "Chi-square test" } }, { skippedSteps: ["sampleSize", "analysis"] }),
  );
  assert.equal(stageHeadline(skipped, "sampleSize"), "");
  assert.equal(stageHeadline(skipped, "analysis"), "");
});

test("without a target of the student's own, the calculated number is the headline", () => {
  const data = plan(
    { design: { design: RCT }, definitions: { exposureType: "Binary (two levels)", primaryOutcomeType: "Continuous" } },
    {
      calc: {
        method: "twoMeans",
        hypothesis: "superiority",
        common: { ...COMMON, power: "90", dropout: "15" },
        inputs: { twoMeans: { diff: "10", sd: "30" } },
      } as PlanData["calc"],
    },
  );
  assert.equal(stageHeadline(readPlan(data), "sampleSize"), "450 participants from the calculation");
  // Not from the calculator's starting values, which the student has not looked at.
  const untouched = plan({ design: { design: RCT }, definitions: { primaryOutcomeType: "Continuous" } });
  assert.equal(stageHeadline(readPlan(untouched), "sampleSize"), "");
});
