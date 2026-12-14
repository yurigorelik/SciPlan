// What the AI is asked about an uploaded paper, word for word.
//
// Three requests are made of the same document (see paperImport.ts): one that
// frames its study, one that answers the wizard's questions for that study,
// and one that fills in the sample-size calculator. The system prompt they
// share is IMPORT_SYSTEM_PROMPT in anthropic.ts.

import { describeField } from "./aiAnswers";
import { DESIGNS } from "./designs";
import type { CalcQuestion, CalcRequest } from "./paperCalc";
import { type ImportQuestion, contextPlan } from "./paperImport";
import { buildPlanText } from "./planText";
import { methodSpec } from "./stats";
import { type PlanContext, type PlanData, STEPS, hasValue, planContext } from "./steps";

// ───────────────────────── the wizard's questions ─────────────────────────

const TEXT_SHAPE =
  "answer in free text: one short phrase or sentence, in the document's own terms and figures";
const PARAGRAPH_SHAPE =
  "answer in free text: as specific as the document allows, in at most about 120 words; put separate items (variables, time points, steps) on separate lines";
const LIST_SHAPE =
  "answer in free text: one item per line, each as the document states it (shorten long ones), at most 20 lines";

/** The shape of the answer, for questions where the usual one does not fit. */
const SHAPES: Record<string, string> = {
  "question.question":
    "answer in free text: a single sentence, phrased as a question, that the study in the document answers",
  "literature.links":
    "give the DOI (as https://doi.org/…) or the web address printed on this document, and nothing else. Leave this question out if the document shows neither; never reconstruct or guess one",
  "literature.evidence":
    "give the document's citation on the first line (authors, year, title, journal or registry, as far as the document shows them). Then summarize what a reviewer would check a new study's assumptions against: the design and setting; how many participants, or studies, it included; its main result — the primary outcome in each group, or the main estimate with its confidence interval; the variability or baseline risk it reports; how many were lost or left out; and its main limitations — with the document's own figures, in at most about 300 words",
  "literature.gap":
    'say in two or three sentences what the document leaves unanswered that a new study of the same kind could address: its stated limitations and its own suggestions for further research. This is a proposal for the student\'s study, so mark it basis="suggested"',
  "participants.inclusion": LIST_SHAPE,
  "participants.exclusion": LIST_SHAPE,
  "definitions.otherVariables": LIST_SHAPE,
};

type Note = string | ((c: PlanContext) => string | null);

const family = (c: PlanContext, ...families: string[]) => c.family !== null && families.includes(c.family);

/**
 * What a question means when it is answered from a document. Only where the
 * label and the options leave room for doubt — above all for the answers that
 * decide which questions follow and which sample-size calculation is used.
 *
 * The help shown to students under each question is not passed on: much of it
 * is advice on what to choose ("keep exclusions few"), which would bend an
 * account of what a paper did.
 */
const NOTES: Record<string, Note> = {
  "question.questionType":
    "go by the document's main objective. Causal: whether an intervention, treatment or policy changes an outcome — every trial, and observational studies that set out to estimate such an effect. Associational: whether a characteristic or risk factor goes together with an outcome. Descriptive: how common something is, or what it looks like. Predictive: a model or score that predicts an outcome for individual people. Diagnostic: how accurate a test is against a reference standard. Exploratory / qualitative: experiences, views and reasons, from interviews, focus groups or observation. Evidence synthesis: a review of published studies. Where the document has two aims — how common a condition is and which factors go with it, say — go by the one its sample size rests on or, failing that, the one it names first",
  "question.direction":
    "Superiority unless the document states a non-inferiority or an equivalence aim (it will name a margin). Exploratory only when no hypothesis about a difference or an association is tested",
  "question.outcome": (c) => (c.question === "diagnostic" ? null : "the primary outcome only"),
  "question.timeframe": "the period over which the primary outcome is measured",
  "design.design":
    "the design of the study as it was done or, for a protocol, as it is planned. A pilot / feasibility study is one whose own aims are about feasibility — recruitment, retention, acceptability, whether a larger study can be run; a small trial that tests whether its intervention works is a randomized controlled trial, even where it calls itself a pilot. A study that develops or validates a risk score or prediction model is a prediction model study, whatever its data come from. An analysis of a trial's data that compares something other than the randomized groups is a cohort study. A cohort is retrospective when the outcomes had already happened when the study was set up",
  "design.dataSource":
    "new primary data when the investigators collect the measurements themselves for this study; existing data when they use records, registries or data collected for another purpose",
  "design.timeStructure":
    "by how often the outcome is measured in each participant: once, at the same time as the exposure (cross-sectional); once, after a period of follow-up; or several times",
  "design.allocationUnit":
    "Cluster / group when whole groups — clinics, wards, schools, households, villages — are randomized, or are sampled as groups for a survey. Individual when each person is allocated or sampled in their own right, however many sites they come from. Not applicable when the study has no participants of its own to allocate or sample",
  "design.searchStrategy":
    "the databases, the dates covered, any language limits and the main search terms, as the document reports them",
  "design.constraints":
    "the limits the document says shaped its design and that would bind any study like it: a placebo would be unethical, the participants cannot be blinded, the outcome is rare. Not the circumstances of the original study alone — its funding, its timetable, what its data happened to hold. Leave this question out if the document names no such limit",
  "participants.setting": "every listed setting the participants were found in",
  "participants.inclusion": "every criterion the document gives",
  "participants.exclusion": "every criterion the document gives",
  "participants.recruitment": "where and how participants are found, screened and invited",
  "definitions.interventionDetails":
    "what is given, at what dose or intensity, how often, for how long, by whom and where — for each group",
  "definitions.harms":
    "which harms or adverse events are recorded, how they are defined, and how and when they are collected — the plan for recording them, not the events the document found",
  "definitions.exposureType":
    "by the groups or levels compared: two groups (treated and control, exposed and unexposed) is Binary; three or more groups is Categorical, the arms of a trial included; ordered levels of a characteristic (a disease stage, a grade, fifths of intake) is Ordinal; an amount measured on a scale (a dose, a concentration, years of exposure) is Continuous; a number of occurrences (previous admissions, pregnancies) is Count. Where several exposures or risk factors are studied, go by the main one: the one in the document's objective or in its sample-size calculation",
  "definitions.primaryOutcomeName": (c) =>
    family(c, "diagnostic", "prediction", "pilot")
      ? null
      : "one outcome only: the one the document names as primary or, if it names none, the one its sample size or main analysis rests on",
  "definitions.primaryOutcomeType":
    "by how the primary outcome is analyzed. A measurement or score compared as a mean is Continuous. Yes or no by a fixed time (died, cured, readmitted within 30 days) is Binary. The number of events per person or per person-time is Count / rate. The time until an event, analyzed with survival methods (Kaplan–Meier, Cox regression, a hazard ratio), is Time-to-event. Ordered categories analyzed as such are Ordinal, and categories with no order are Categorical",
  "definitions.confounders":
    "every listed factor the document adjusts for, stratifies by or matches on. None anticipated only if it does none of these",
  "definitions.otherVariables":
    "the secondary outcomes the document names, each with its type. Leave this question out if it names none",
  "sampleSize.effectBasis":
    "what the document says its sample-size assumptions were based on. Not applicable (no formal calculation) if it reports no calculation and a study of this kind does not use one",
  "sampleSize.targetN":
    "the sample size the document planned for: the total, the number in each group and any allowance for dropout. Only if it reports no planned size, give instead the number it included, and say that this is what the figure is. Never give both",
  "sampleSize.assumptions":
    "the assumptions of the document's own sample-size calculation, as it reports them: the effect or precision aimed for, the variability or baseline risk, the power and significance level, dropout, clustering — and where it says each figure came from. If the document reports no calculation, say in one line what did decide its size (every eligible record, saturation, a fixed period of recruitment), or leave this question out if it does not say",
  "analysis.primaryTest":
    "the method the document uses for the main analysis of its primary outcome; choose the closest option",
  "analysis.effectMeasure":
    "the measure in which the document reports its main result or, for a protocol, plans to report it",
  "analysis.subgroups":
    "the subgroup analyses the document specifies. Leave this question out if it has none",
  "analysis.software":
    "the software the document names for its statistical or qualitative analysis — not software it used only to collect data or to work out the sample size. Leave this question out if it names none",
  "analysis.analysisNotes": (c) =>
    c.question === "qualitative" || family(c, "qualitative")
      ? "what the document does to make its analysis trustworthy: more than one coder, checking with participants, an audit trail, reflexivity, how saturation is judged"
      : "the checks of assumptions and the sensitivity analyses the document describes. If it describes none, suggest the ones that fit its primary analysis",
};

/** Every question with wording of its own here, so that a test can check each still exists. */
export const ANNOTATED_QUESTIONS = [...new Set([...Object.keys(NOTES), ...Object.keys(SHAPES)])];

/** What each study design is, for the question that chooses between them. */
const DESIGN_GLOSSARY: Record<string, string> = Object.fromEntries(
  // The first sentence says what the design is; the rest is advice on when to use it.
  DESIGNS.map((d) => [d.label, d.about.split(/(?<=\.)\s/)[0]]),
);

function noteFor(q: ImportQuestion, ctx: PlanContext): string | undefined {
  const note = NOTES[q.id];
  return (typeof note === "function" ? note(ctx) : note) ?? undefined;
}

/**
 * A question's placeholder, where it is an example of an answer. The others
 * are prompts to the student ("Paste the abstracts…"), not shapes to follow.
 */
function exampleFor(q: ImportQuestion): string | null {
  const placeholder = q.field.placeholder ?? "";
  return /^e\.g\. /.test(placeholder) ? placeholder : null;
}

/** The questions as put to the AI, under the heading of their section. */
export function describeQuestions(questions: ImportQuestion[], plan: PlanData): string {
  const ctx = planContext(plan);
  const blocks: string[] = [];
  for (const step of STEPS) {
    const mine = questions.filter((q) => q.stepId === step.id);
    if (!mine.length) continue;
    blocks.push(
      `── Section: ${step.title} ──`,
      ...mine.map((q) =>
        describeField(q.field, {
          key: q.id,
          freeText: SHAPES[q.id] ?? (q.field.type === "textarea" ? PARAGRAPH_SHAPE : TEXT_SHAPE),
          note: noteFor(q, ctx),
          glossary: q.id === "design.design" ? DESIGN_GLOSSARY : undefined,
          example: exampleFor(q),
        }),
      ),
    );
  }
  return blocks.join("\n\n");
}

/** The most of the plan shown to the AI as context, in characters. */
const MAX_CONTEXT_CHARS = 40_000;

/** What the wizard holds so far, as text — or "" when nothing is answered yet. */
function planSoFar(plan: PlanData): string {
  const answered = Object.values(plan.answers).some((byKey) => Object.values(byKey).some(hasValue));
  if (!answered) return "";
  // Without the working title, which says nothing about the study.
  const text = buildPlanText(contextPlan(plan)).split("\n").slice(1).join("\n").trim();
  return text.length > MAX_CONTEXT_CHARS ? `${text.slice(0, MAX_CONTEXT_CHARS)}\n[…]` : text;
}

/**
 * What the first request settles in words of its own, besides its answers. The
 * later requests are made separately and side by side: told these, they all
 * describe the same outcome and the same comparison.
 */
export interface Settled {
  /** The study's primary outcome. */
  outcome: string;
  /** The two groups its main comparison is between, the one of interest first. */
  groups: string;
}

function settledLines(settled: Settled | undefined): string[] {
  const lines = [
    settled?.outcome ? `- the primary outcome: "${settled.outcome}"` : "",
    settled?.groups ? `- the groups compared: "${settled.groups}"` : "",
  ].filter(Boolean);
  return lines.length
    ? [
        "Settled when the document was first read, in the words of that reading. Keep to them wherever an answer or a number depends on which outcome, or which two groups, is meant:",
        ...lines,
        "",
      ]
    : [];
}

/** The first request: identify the document and frame its study. */
export function framePrompt(plan: PlanData, frame: ImportQuestion[]): string {
  const soFar = planSoFar(plan);
  return [
    "Start by identifying the document and framing its study.",
    "",
    "First output these tags:",
    "<source>a short citation of the document: first author et al., year, title, journal or registry. Give only the parts the document itself shows, and leave out the rest</source>",
    "<title>a working title of at most 12 words for a new study of the same kind, naming the population, the intervention or exposure, and the outcome</title>",
    "<outcome>the study's primary outcome, in a few words: the one the document names as primary or, if it names none, the one its sample size or main analysis rests on. Leave this tag out for a study that has no such outcome, as a qualitative study has none</outcome>",
    '<groups>the two groups the study\'s main comparison is between, in a few words each, as "A versus B": first the group given the intervention, or with the exposure, or (in a case-control study) with the condition; then the control or reference group. Where the study has more than two groups, name the two that its sample-size calculation compares or, if it reports no calculation, the two its main result compares, and add the others in brackets: "A versus B (also C)". Leave this tag out if the study compares no groups</groups>',
    "The other requests made about this document are told the outcome and the groups you name here, so that every answer and every number describes the same comparison.",
    "",
    "If the document gives no account of a study or a review that a new one could be modelled on — it is an invoice, a lecture, an editorial or commentary, a blank or illegible scan — output only <unusable>one sentence saying what the document is</unusable> and stop. A thesis, a report, a registry entry or a conference abstract that describes a study is usable.",
    ...(soFar
      ? [
          "",
          "The student has already answered part of the wizard. Your answers must agree with theirs:",
          "",
          soFar,
        ]
      : []),
    ...(frame.length
      ? [
          "",
          "Then answer the questions below. They decide which other questions the wizard goes on to ask, and which sample-size calculation it uses, so take particular care over them. A question that does not apply to this kind of study may be left out.",
          "",
          describeQuestions(frame, plan),
        ]
      : []),
  ].join("\n");
}

/** The second request: every question that applies to the study as framed. */
export function answersPrompt(plan: PlanData, questions: ImportQuestion[], settled?: Settled): string {
  const soFar = planSoFar(plan);
  return [
    ...(soFar ? ["The wizard so far, which your answers must agree with:", "", soFar, ""] : []),
    ...settledLines(settled),
    "Now answer every one of the questions below for the study in the document.",
    "",
    describeQuestions(questions, plan),
  ].join("\n");
}

// ───────────────────────── the sample-size calculator ─────────────────────────

function valueForm(q: CalcQuestion): string {
  switch (q.type) {
    case "percent":
      return `a percentage from 0 to 100${q.unit && q.unit !== "%" ? `, in ${q.unit}` : ""}, written with its % sign: 30%. Where the document gives a proportion, convert it: 0.30 is 30%`;
    case "select":
      return `one of: ${(q.options ?? []).map((o) => `${o.value} (${o.label})`).join("; ")} — give only what comes before the bracket`;
    case "list":
      return "numbers separated by commas, one for each group";
    case "ratio":
      return "two numbers separated by a colon";
    default:
      return `a number${q.unit ? `, in ${q.unit}` : ""}`;
  }
}

/**
 * What an input needs said about it when a document fills it in. The
 * calculator's own help is written for a researcher who knows which way round
 * their numbers are.
 */
const CALC_NOTES: Record<string, string> = {
  outcomeIs:
    "by the event the percentages you give are of: a rate of success, cure or response is desirable; a rate of failure, death, relapse or complication is undesirable. Give the percentages and this choice for one and the same event — the one the document's calculation is stated in",
};

function describeCalcQuestion(q: CalcQuestion): string {
  const lines = [`key: ${q.id}`, `input: ${q.label}`, `value: ${valueForm(q)}`, `meaning: ${q.help}`];
  if (CALC_NOTES[q.key]) lines.push(`note: ${CALC_NOTES[q.key]}`);
  if (q.requires) {
    lines.push(`applies: only when calc.${q.requires.key} is ${q.requires.values.join(" or ")}`);
  }
  if (q.def) lines.push(`if left out, the calculator uses: ${q.def}`);
  return lines.join("\n");
}

const AIMS = {
  superiority: "a difference between the groups (superiority)",
  noninferiority: "that one group is not unacceptably worse than the other (non-inferiority)",
  equivalence: "that the two groups differ by less than a set margin (equivalence)",
};

/** The third request: the inputs of the sample-size calculation that fits the study. */
export function calcPrompt(plan: PlanData, request: CalcRequest, settled?: Settled): string {
  const spec = methodSpec(request.state.method);
  const soFar = planSoFar(plan);
  const mentions = (q: CalcQuestion, name: string) => q.label.toLowerCase().includes(name.toLowerCase());
  const grouped = request.questions.some((q) => mentions(q, request.names.idx) || mentions(q, request.names.ref));
  return [
    ...(soFar ? ["The wizard so far:", "", soFar, ""] : []),
    ...settledLines(settled),
    `This request is about SciPlan's sample-size calculator, not the wizard's questions. For this study it uses the calculation "${spec.label}". ${spec.blurb}`,
    ...(spec.kind === "compare" ? [`What the study sets out to show: ${AIMS[request.state.hypothesis]}.`] : []),
    ...(grouped
      ? [
          `The calculator calls the two groups compared "${request.names.idx}" and "${request.names.ref}"${
            settled?.groups
              ? `: of the two groups named above, the first is "${request.names.idx}" and the second is "${request.names.ref}". Give the numbers for those two groups; if the document's calculation is for another pair, give its numbers and say in "from" which groups they are for.`
              : `. If the document compares more than two groups, keep to one pair — the one its sample-size calculation compares or, failing that, the one its main result rests on — and say in "from" which two groups a number is for.`
          }`,
        ]
      : []),
    "",
    "Fill in the calculator's inputs from the document, so that the student starts from the numbers behind the document's study and changes the ones that will differ in their own.",
    "",
    "Where a number may come from, in order of preference:",
    "1. The assumptions of the document's own sample-size calculation.",
    "2. Where it states none for an input: for the effect to detect, a difference the document calls clinically important; for the rest, what it reports having found — the outcome in its control or comparison group, the standard deviation of the outcome, a correlation.",
    '3. Failing both, for the effect to detect: the effect the study found. That is a weaker basis than an effect chosen in advance, so say in "from" that it is what the study observed.',
    "",
    "Rules:",
    "- Use only numbers that are in the document. Never supply a typical or conventional value. Never work a number out, except to put what the document gives into the form an input takes: a percentage from a count and its total, a ratio from the two group sizes, the difference between two means it reports.",
    '- Where the document gives a standard deviation for each group and none for the groups together, give the larger and say so in "from".',
    '- If a figure is plainly misprinted — a proportion of 0.2 printed as "0.2%" where the rest of the document shows that 20% is meant — give what is meant and say in "from" what the document prints.',
    "- If the document gives no number for an input, leave that input out; the student will supply it. An empty input is better than a guessed one.",
    "- Do not give the sample size itself. The calculator works it out.",
    "",
    "Output one block for each input you can fill, and nothing else:",
    '<answer key="calc.KEY" from="where the number is in the document, and what it is there">VALUE</answer>',
    "- VALUE is the bare value in the form the input asks for: no units and no words. Only a percentage keeps its sign (30%), so that it cannot be taken for a proportion.",
    '- "from" is a few plain words, without quotation marks or angle brackets — for example: sample-size calculation in Methods, assumed event rate in the control group. Say so when a number is a result the study observed rather than an assumption it planned with.',
    "",
    'The inputs. Their meanings are worded for the student who will use the calculator: where one says "you", read the study in the document.',
    "",
    request.questions.map(describeCalcQuestion).join("\n\n"),
  ].join("\n");
}
