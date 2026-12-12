// Connects a plan to the sample-size calculator: which calculation fits the
// study design, what the groups are called, what to do for designs that are
// not sized by a formula, and what the AI is told about all of it.
//
// The methodological statements below that name a paper were checked against
// that paper's PubMed record.

import { withArticle } from "./designs";
import { type PlanContext, type PlanData, isFieldRemoved, isStepSkipped, planContext } from "./steps";
import {
  type CalcContext,
  type CalcState,
  type FeasibilityMode,
  type FeasibilityState,
  type Hypothesis,
  type MethodId,
  type Values,
  COMMON_DEFAULTS,
  asCalcState,
  asFeasibilityState,
  defaultFeasibilityState,
  describeCalculation,
  describeFeasibility,
  methodSpec,
} from "./stats";

export interface Source {
  label: string;
  doi: string;
}

/** What to do instead, for designs that are not sized by a formula. */
export interface Guidance {
  title: string;
  points: string[];
  sources: Source[];
}

export interface Suggestion {
  /** "none" when no calculation applies, or when more information is needed. */
  method: MethodId;
  hypothesis: Hypothesis;
  /** Study settings the design implies (clustering, number of groups). */
  common: Values;
  /** Why this method fits, in a sentence. */
  reason: string;
  /** Design-specific points to keep in mind when using the result. */
  notes: string[];
  sources: Source[];
  /** Set when the design is not sized by a calculation. */
  guidance: Guidance | null;
  /** Set when the plan does not yet say enough to suggest anything. */
  needs: string | null;
}

const SRC = {
  hussey: { label: "Hussey & Hughes, Contemp Clin Trials 2007", doi: "10.1016/j.cct.2006.05.007" },
  hemming: { label: "Hemming & Taljaard, J Clin Epidemiol 2016", doi: "10.1016/j.jclinepi.2015.08.015" },
  whitehead: { label: "Whitehead et al., Stat Methods Med Res 2016", doi: "10.1177/0962280215588241" },
  malterud: { label: "Malterud et al., Qual Health Res 2016", doi: "10.1177/1049732315617444" },
  hennink: { label: "Hennink & Kaiser, Soc Sci Med 2022", doi: "10.1016/j.socscimed.2021.114523" },
  musonda: { label: "Musonda et al., Stat Med 2006", doi: "10.1002/sim.2477" },
  walter: {
    label: "Walter, Eliasziw & Donner, Stat Med 1998",
    doi: "10.1002/(sici)1097-0258(19980115)17:1<101::aid-sim727>3.0.co;2-e",
  },
  bernal: { label: "Bernal, Cummins & Gasparrini, Int J Epidemiol 2017", doi: "10.1093/ije/dyw098" },
  zhang: { label: "Zhang, Wagner & Ross-Degnan, J Clin Epidemiol 2011", doi: "10.1016/j.jclinepi.2011.02.007" },
  riley: { label: "Riley et al., BMJ 2020", doi: "10.1136/bmj.m441" },
} satisfies Record<string, Source>;

const GUIDANCE = {
  qualitative: {
    title: "Qualitative studies are not sized by a power calculation",
    points: [
      "Plan the sample by how much information it needs to hold: a narrow aim, participants chosen because they know the topic well, an established theory, good-quality dialogue and an in-depth analysis of a few accounts all reduce the number needed (“information power”, Malterud et al.).",
      "A review of empirical studies found that saturation was reached within 9–17 interviews or 4–8 focus groups, mostly in studies with fairly similar participants and narrowly defined aims (Hennink & Kaiser).",
      "In the protocol, give a planned range, say how participants will be chosen, and say how you will judge that you have enough.",
    ],
    sources: [SRC.malterud, SRC.hennink],
  },
  review: {
    title: "A review includes every eligible study, so there is no sample size to calculate",
    points: [
      "What matters is that the search and the selection of studies are complete and reproducible: fix the eligibility criteria, the databases and the search terms before you start.",
      "Say in advance when a meta-analysis will and will not be done — for example, only when at least two studies report the same outcome in a comparable way.",
    ],
    sources: [],
  },
  timeSeries: {
    title: "An interrupted time series is sized by time points, not participants",
    points: [
      "Power depends on the number of time points before and after the change, how much the series varies and how strongly each point depends on the one before it, and the size of the change expected.",
      "Decide before looking at the data what kind of effect you expect — a step change, a change in slope, or both, and after what delay — and plan for seasonal patterns and for other things that changed at the same time (Bernal et al.).",
      "There is no simple formula. In simulations power rose with more time points and larger effects, fell as autocorrelation increased, and was best with equal numbers of points before and after the change; the authors recommend simulating your own scenario (Zhang et al.).",
    ],
    sources: [SRC.bernal, SRC.zhang],
  },
  selfControlled: {
    title: "A self-controlled study is sized by the number of events",
    points: [
      "Only people who had the event contribute, so the sample size is a number of cases. It depends on the relative incidence you want to detect and on how long the risk period is compared with the whole observation period.",
      "Published formulae for the self-controlled case series method give that number; allowing for the effect of age can change it substantially (Musonda et al.).",
      "State how many events the data source is expected to contain, and check that against the number required.",
    ],
    sources: [SRC.musonda],
  },
  reliability: {
    title: "A reliability study is sized on the precision of the agreement statistic",
    points: [
      "The number of people to measure depends on the reliability you expect, the lowest reliability you would accept, and how many raters or repeat measurements each person has (Walter, Eliasziw & Donner).",
      "More raters per person reduce the number of people needed, but with diminishing returns.",
      "Include people across the full range of the thing being measured — reliability estimated in a narrow range looks worse than it is.",
    ],
    sources: [SRC.walter],
  },
  caseSeries: {
    title: "A case series describes the cases available",
    points: [
      "No sample-size calculation applies, because no hypothesis is being tested.",
      "Say how cases will be found — ideally every consecutive case in a defined place and period — and how many you expect, so that readers can judge how complete the series is.",
    ],
    sources: [],
  },
  mixed: {
    title: "Justify each component of a mixed-methods study separately",
    points: [
      "For the quantitative component, choose the calculation that matches its design from the list above (for example, estimating a percentage for a survey).",
      "For the qualitative component, plan the sample by information power rather than by a formula (Malterud et al.); saturation is often reached within 9–17 interviews or 4–8 focus groups (Hennink & Kaiser).",
      "Say how the two samples relate: the same people, a subset chosen for a reason, or different people.",
    ],
    sources: [SRC.malterud, SRC.hennink],
  },
  validation: {
    title: "Validating an existing model needs a different calculation",
    points: [
      "The built-in calculation is for developing a new model and should not be used for a validation study.",
      "A validation sample must be large enough to estimate calibration and discrimination precisely, which depends on how common the outcome is and how the predicted risks are spread.",
    ],
    sources: [],
  },
  otherOutcomeModel: {
    title: "The built-in calculation covers yes/no outcomes",
    points: [
      "The same criteria exist for time-to-event and continuous outcomes (Riley et al.) and are implemented in the pmsampsize package for R and Stata.",
      "Whatever the outcome, limit the number of candidate predictor parameters to what the sample can support.",
    ],
    sources: [SRC.riley],
  },
} satisfies Record<string, Guidance>;

type Outcome = "continuous" | "binary" | "categorical" | "ordinal" | "count" | "time";
type Exposure = "binary" | "categorical" | "ordinal" | "continuous" | "count";

const OUTCOME_WORDS: Record<Outcome, string> = {
  continuous: "continuous",
  binary: "yes/no",
  categorical: "categorical",
  ordinal: "ordinal",
  count: "count",
  time: "time-to-event",
};

function outcomeOf(c: PlanContext): Outcome | null {
  const t = c.outcomeType;
  if (t.startsWith("Continuous")) return "continuous";
  if (t.startsWith("Binary")) return "binary";
  if (t.startsWith("Categorical")) return "categorical";
  if (t.startsWith("Ordinal")) return "ordinal";
  if (t.startsWith("Count")) return "count";
  if (t.startsWith("Time-to-event")) return "time";
  return null;
}

function exposureOf(c: PlanContext): Exposure | null {
  const t = c.exposureType;
  if (t.startsWith("Binary")) return "binary";
  if (t.startsWith("Categorical")) return "categorical";
  if (t.startsWith("Ordinal")) return "ordinal";
  if (t.startsWith("Continuous")) return "continuous";
  if (t.startsWith("Count")) return "count";
  return null;
}

/** One answer that is part of the plan (not removed, not in a skipped section). */
function answer(data: PlanData, stepId: string, key: string): string {
  if (isStepSkipped(data, stepId) || isFieldRemoved(data, stepId, key)) return "";
  const v = data.answers?.[stepId]?.[key];
  return typeof v === "string" ? v.trim() : "";
}

const a = withArticle;

function capital(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The two-group comparison that matches an outcome type. */
function twoGroup(outcome: Outcome): MethodId {
  switch (outcome) {
    case "continuous":
    case "ordinal":
      return "twoMeans";
    case "binary":
    case "categorical":
      return "twoProportions";
    case "count":
      return "twoRates";
    case "time":
      return "timeToEvent";
  }
}

const NEED_OUTCOME =
  "Choose the type of the primary outcome in “Variables & definitions” and SciPlan will suggest the calculation that fits.";

/**
 * The sample-size calculation that fits the study described by the plan.
 * Always returns something to show: a method, a reason no calculation applies,
 * or what is still needed before a suggestion can be made.
 */
export function suggestMethod(data: PlanData): Suggestion {
  const c = planContext(data);
  const outcome = outcomeOf(c);
  const exposure = exposureOf(c);
  const direction = answer(data, "question", "direction");
  const wants: Hypothesis = direction.startsWith("Non-inferiority")
    ? "noninferiority"
    : direction.startsWith("Equivalence")
      ? "equivalence"
      : "superiority";
  const notes: string[] = [];
  const sources: Source[] = [];
  const common: Values = {};
  const noun = c.design?.noun ?? "study";
  const clusterSampled = answer(data, "design", "allocationUnit").startsWith("Cluster");

  const use = (method: MethodId, reason: string): Suggestion => {
    const spec = methodSpec(method);
    let hypothesis: Hypothesis = "superiority";
    if (wants !== "superiority") {
      if (spec.hypotheses.includes(wants)) {
        hypothesis = wants;
      } else if (spec.kind === "compare") {
        notes.push(
          `The plan asks for ${wants === "noninferiority" ? "non-inferiority" : "equivalence"}, which this calculation does not cover. It is available for comparisons of two means and two percentages${wants === "noninferiority" ? ", and for time-to-event outcomes" : ""}.`,
        );
      }
    }
    return { method, hypothesis, common, reason, notes, sources, guidance: null, needs: null };
  };
  const none = (guidance: Guidance): Suggestion => ({
    method: "none",
    hypothesis: "superiority",
    common: {},
    reason: guidance.title,
    notes: [],
    sources: guidance.sources,
    guidance,
    needs: null,
  });
  const need = (needs: string): Suggestion => ({
    method: "none",
    hypothesis: "superiority",
    common: {},
    reason: needs,
    notes: [],
    sources: [],
    guidance: null,
    needs,
  });
  const unsupported = (what: string): Suggestion =>
    none({
      title: `No built-in calculation for ${a(what)} outcome in ${a(noun)}`,
      points: [
        "This combination is usually sized by simulation or with specialist software. Ask a statistician before fixing the number.",
        "You can still choose any calculation from the list above as a rough guide, and say in the protocol that it is an approximation.",
      ],
      sources: [],
    });

  const outcomeNotes = (o: Outcome) => {
    if (o === "ordinal") {
      notes.push(
        "An ordinal outcome is usually analyzed with a rank test or ordinal regression. A common approach is to size the study as for a comparison of means, as here, and add about 15%.",
      );
    }
    if (o === "categorical") {
      notes.push(
        "For an outcome with several categories, base the calculation on the comparison that matters most: one category against all the others.",
      );
    }
  };
  const ratioNote = () =>
    notes.push(
      "The groups are not allocated by you: their relative size is whatever it is in the population. Set the group ratio to match — for example 1:3 if a quarter of people are exposed.",
    );
  const estimate = (reason: string): Suggestion => {
    if (clusterSampled) {
      notes.push(
        "Cluster sampling makes estimates less precise. Enter a design effect above 1, taken from a previous survey that sampled in a similar way.",
      );
    }
    return use(outcome === "continuous" || outcome === "ordinal" ? "estimateMean" : "estimateProportion", reason);
  };
  const prediction = (): Suggestion => {
    if (answer(data, "design", "predictionAim").startsWith("Externally validate")) return none(GUIDANCE.validation);
    if (outcome && outcome !== "binary" && outcome !== "categorical") return none(GUIDANCE.otherOutcomeModel);
    sources.push(SRC.riley);
    notes.push(
      "Count every parameter the model could end up with: each category beyond the first, each non-linear term and each interaction counts as one, whether or not it survives variable selection.",
    );
    return use("predictionModel", "A prediction model is sized so that it does not overfit: by the number of candidate predictors and how common the outcome is.");
  };
  const compare = (reason: string): Suggestion => {
    if (!outcome) return need(NEED_OUTCOME);
    outcomeNotes(outcome);
    if (exposure === "continuous" && outcome === "continuous") {
      return use("correlation", "Both the exposure and the outcome are continuous, so the study is sized to detect a correlation between them.");
    }
    // In a trial with several arms, each intervention is usually compared with
    // the control; elsewhere a single overall test across the groups is the norm.
    if (exposure === "categorical" && outcome === "continuous" && !c.design?.randomized) {
      notes.push(
        "This sizes one overall test of whether the groups differ at all. If what matters is each group against a reference group, choose “Two groups — a measured outcome (means)” and set the number of groups under “Study settings”.",
      );
      return use("anova", "A continuous outcome compared across more than two groups.");
    }
    const method = twoGroup(outcome);
    if (exposure === "categorical" && methodSpec(method).arms) {
      common.arms = "3";
      notes.push(
        `Three groups are assumed because the intervention or exposure has more than two levels: each ${c.design?.names.idx ?? "intervention"} group is compared with the ${c.design?.names.ref ?? "control"} group. Change the number of groups under “Study settings”.${
          outcome === "continuous"
            ? " For a single overall test of any difference between the groups, choose “Three or more groups — a measured outcome” instead."
            : ""
        }`,
      );
    }
    return use(method, reason);
  };

  if (!c.design) {
    if (c.question === "qualitative") return none(GUIDANCE.qualitative);
    if (c.question === "synthesis") return none(GUIDANCE.review);
    if (c.question === "diagnostic") {
      return use("diagnostic", "A diagnostic accuracy question is sized on how precisely sensitivity and specificity are estimated.");
    }
    if (c.question === "prediction") return prediction();
    if (!outcome) {
      return need(
        "Choose a study design (“Study design”) and the type of the primary outcome (“Variables & definitions”), and SciPlan will suggest the calculation that fits.",
      );
    }
    if (c.question === "descriptive") {
      return estimate("A descriptive question is sized on how precisely the quantity is estimated.");
    }
    return compare(
      `Based on ${a(OUTCOME_WORDS[outcome])} primary outcome compared between two groups. Choose a study design for a more specific suggestion.`,
    );
  }

  switch (c.family) {
    case "parallel": {
      if (c.design.label.startsWith("Factorial")) {
        notes.push(
          "A factorial trial is usually sized for each main comparison separately, as a two-group trial, on the assumption that the interventions do not interact. Detecting an interaction of the same size needs about four times as many participants.",
        );
      }
      if (!c.design.randomized) {
        notes.push(
          "Without randomization the groups will differ at the start. Adjusting for those differences costs precision, so treat the calculated number as a minimum.",
        );
      }
      const s = compare(
        outcome ? `${capital(a(noun))} comparing ${a(OUTCOME_WORDS[outcome])} outcome between groups.` : "",
      );
      if (clusterSampled && methodSpec(s.method).cluster) {
        common.cluster = "yes";
        notes.push("Whole groups are allocated, so the calculation allows for clustering: enter the cluster size and the intracluster correlation.");
      }
      return s;
    }
    case "cluster":
    case "steppedWedge": {
      if (!outcome) return need(NEED_OUTCOME);
      outcomeNotes(outcome);
      const method = twoGroup(outcome);
      if (methodSpec(method).cluster) {
        common.cluster = "yes";
        notes.push(
          "Enter the average cluster size and the intracluster correlation (ICC). Take the ICC from a published study of a similar outcome in similar clusters; even small values matter when clusters are large.",
        );
      } else {
        notes.push(
          "Clustering is not built into this calculation. Multiply the result by the design effect: 1 + (average cluster size − 1) × ICC.",
        );
      }
      if (c.family === "steppedWedge") {
        notes.push(
          "This is the calculation for a parallel cluster trial. A stepped-wedge trial needs its own calculation, which depends on the number of steps (Hussey & Hughes). It tends to be the more efficient design when the ICC is large and the less efficient one when the ICC is small (Hemming & Taljaard). Use the figure here as a starting point and have a statistician confirm it.",
        );
        sources.push(SRC.hussey, SRC.hemming);
      }
      return use(
        method,
        `${capital(a(noun))}: the number needed if individuals were randomized is inflated by the design effect for clustering.`,
      );
    }
    case "crossover":
    case "beforeAfter": {
      if (!outcome) return need(NEED_OUTCOME);
      if (outcome === "count" || outcome === "time") return unsupported(OUTCOME_WORDS[outcome]);
      outcomeNotes(outcome);
      notes.push(
        c.family === "crossover"
          ? "Each participant is measured under every treatment, so far fewer are needed than in a parallel-group trial — provided the condition is stable and the washout is long enough for the first treatment's effect to disappear."
          : "A change from before to after can have causes other than the intervention: time, other changes, or regression to the mean. This sizes the study to detect a change, not to show what caused it.",
      );
      return use(
        outcome === "binary" || outcome === "categorical" ? "pairedProportions" : "pairedMeans",
        `In ${a(noun)} each participant is compared with themselves, so the calculation is for paired measurements.`,
      );
    }
    case "singleArm": {
      if (!outcome) return need(NEED_OUTCOME);
      if (outcome === "count" || outcome === "time") return unsupported(OUTCOME_WORDS[outcome]);
      if (outcome === "binary" || outcome === "categorical") {
        notes.push(
          "This is an exact single-stage design: it gives the number of responses needed to conclude that the treatment deserves further study. Two-stage designs, which can stop early when the treatment is clearly ineffective, are not calculated here.",
        );
        return use("oneProportion", "A single-arm trial compares the response rate with a fixed benchmark.");
      }
      return use("oneMean", "A single-arm trial compares the mean with a fixed benchmark.");
    }
    case "cohort": {
      if (c.question === "prediction") return prediction();
      if (c.question === "descriptive") {
        return estimate("A descriptive cohort is sized on how precisely the incidence or mean is estimated.");
      }
      if (c.existingData) {
        notes.push(
          "With existing data the number of records is fixed. Use the feasibility check below to see what the available records can detect.",
        );
      }
      if (outcome && !(exposure === "continuous" && outcome === "continuous")) ratioNote();
      return compare(
        outcome ? `${capital(a(noun))} comparing ${a(OUTCOME_WORDS[outcome])} outcome between exposed and unexposed people.` : "",
      );
    }
    case "caseControl": {
      notes.push(
        "When cases are scarce, using more controls per case increases power. Beyond about four controls per case the gain is small.",
      );
      if (answer(data, "design", "matching").startsWith("Individual matching")) {
        notes.push(
          "For individually matched sets the exact calculation needs the correlation in exposure between a case and their matched controls, which is rarely known in advance. The unmatched calculation here is the usual planning approximation; the analysis must still be a matched one.",
        );
      }
      return use(
        "caseControl",
        "A case-control study is sized to detect a difference in how common the exposure is among cases and controls.",
      );
    }
    case "crossSectional": {
      const describing = c.question === "descriptive" || (c.question === null && exposure === null);
      if (describing) {
        return estimate("A survey is sized on how precisely the percentage or mean is estimated.");
      }
      if (outcome && !(exposure === "continuous" && outcome === "continuous")) ratioNote();
      return compare(
        outcome ? `${capital(a(noun))} comparing ${a(OUTCOME_WORDS[outcome])} outcome between groups defined by the exposure.` : "",
      );
    }
    case "diagnostic":
      notes.push(
        "The calculation needs the expected prevalence of the target condition among the people tested: the rarer the condition, the more people must be tested to find enough with it.",
      );
      return use(
        "diagnostic",
        "A diagnostic accuracy study is sized on how precisely sensitivity and specificity are estimated.",
      );
    case "prediction":
      return prediction();
    case "ecological":
      notes.push(
        "The units are the groups or regions, not people: the result is the number of groups or regions needed. An association seen across groups need not hold for the individuals in them (the ecological fallacy).",
      );
      return use("correlation", "An ecological study relates an exposure to an outcome across groups or regions.");
    case "pilot":
      notes.push(
        "A pilot is not sized to test whether the intervention works. If it is also meant to supply the standard deviation for the main trial, Whitehead et al. recommend 75, 25, 15 or 10 participants per arm when the main trial's standardized effect is expected to be very small (0.1 or less), small (0.2), medium (0.5) or large (0.8), for a main trial with 90% power.",
      );
      sources.push(SRC.whitehead);
      return use(
        "estimateProportion",
        "A pilot study is sized to estimate a feasibility measure — such as the recruitment or retention rate — with useful precision.",
      );
    case "timeSeries":
      return none(GUIDANCE.timeSeries);
    case "selfControlled":
      return none(GUIDANCE.selfControlled);
    case "reliability":
      return none(GUIDANCE.reliability);
    case "review":
      return none(GUIDANCE.review);
    case "qualitative":
      return none(GUIDANCE.qualitative);
    case "caseSeries":
      return none(GUIDANCE.caseSeries);
    case "mixed":
      return none(GUIDANCE.mixed);
    default:
      return need(NEED_OUTCOME);
  }
}

// ───────────────────── calculator state for a plan ─────────────────────

/** Answers of the earlier, dropdown-only sample-size step. */
const LEGACY_FIELDS: { key: string; label: string }[] = [
  { key: "analysisGoal", label: "What the sample size is powered for" },
  { key: "alpha", label: "Significance level (alpha)" },
  { key: "power", label: "Power (1 − beta)" },
  { key: "tail", label: "Test sidedness" },
  { key: "allocationRatio", label: "Allocation ratio (groups)" },
  { key: "dropout", label: "Expected dropout / non-response" },
];

const LEGACY_GOALS: Record<string, { method: MethodId; hypothesis?: Hypothesis }> = {
  "Compare two means": { method: "twoMeans" },
  "Compare two proportions": { method: "twoProportions" },
  "Paired / within-subject comparison": { method: "pairedMeans" },
  "One mean vs a reference": { method: "oneMean" },
  "One proportion vs a reference": { method: "oneProportion" },
  Correlation: { method: "correlation" },
  "ANOVA (more than two groups)": { method: "anova" },
  "Regression model": { method: "regression" },
  "Survival / time-to-event": { method: "timeToEvent" },
  "Estimate a mean (precision)": { method: "estimateMean" },
  "Estimate a proportion (precision)": { method: "estimateProportion" },
  "Non-inferiority / equivalence": { method: "twoMeans", hypothesis: "noninferiority" },
};

function legacyAnswer(data: PlanData, key: string): string {
  const v = data.answers?.sampleSize?.[key];
  return typeof v === "string" ? v.trim() : "";
}

/** Study settings chosen in the earlier version of the step, in calculator form. */
function legacyCommon(data: PlanData): Values {
  const out: Values = {};
  const alpha = legacyAnswer(data, "alpha");
  if (/^0\.\d+$/.test(alpha)) out.alpha = alpha;
  const power = Number(legacyAnswer(data, "power"));
  if (power >= 0.5 && power < 1) out.power = String(Math.round(power * 100));
  const tail = legacyAnswer(data, "tail");
  if (tail.startsWith("One")) out.sides = "1";
  if (tail.startsWith("Two")) out.sides = "2";
  const ratio = /^(\d+):(\d+)$/.exec(legacyAnswer(data, "allocationRatio"));
  if (ratio) {
    out.ratioIdx = ratio[1];
    out.ratioRef = ratio[2];
  }
  const dropout = /(\d+)%/.exec(legacyAnswer(data, "dropout"));
  if (dropout) out.dropout = dropout[1];
  return out;
}

/** The calculator's starting point for a plan that has not used it yet. */
export function initialCalcState(data: PlanData): CalcState {
  const suggestion = suggestMethod(data);
  const legacy = LEGACY_GOALS[legacyAnswer(data, "analysisGoal")];
  const method = legacy?.method ?? suggestion.method;
  const spec = methodSpec(method);
  const wanted = legacy ? (legacy.hypothesis ?? suggestion.hypothesis) : suggestion.hypothesis;
  return {
    method,
    hypothesis: spec.hypotheses.includes(wanted) ? wanted : "superiority",
    common: {
      ...COMMON_DEFAULTS,
      ...(method === suggestion.method ? suggestion.common : {}),
      ...legacyCommon(data),
    },
    inputs: {},
  };
}

/** The calculator state stored with the plan, or its starting point. */
export function planCalcState(data: PlanData): CalcState {
  return asCalcState(data.calc) ?? initialCalcState(data);
}

/** Group names and other design facts the calculator's wording depends on. */
export function calcContextFor(data: PlanData): CalcContext {
  const c = planContext(data);
  const ctx: CalcContext = {};
  if (c.design) {
    ctx.names = c.design.names;
    ctx.trial = c.design.interventional;
  } else if (c.question === "association") {
    ctx.names = { idx: "exposed", ref: "unexposed" };
    ctx.trial = false;
  }
  if (usesExistingData(c)) ctx.existingData = true;
  // An ecological study counts regions or groups, not people; a self-controlled
  // study counts the people who had the event.
  if (c.family === "ecological") ctx.unit = "groups or regions";
  if (c.family === "selfControlled") ctx.unit = "cases";
  return ctx;
}

/**
 * The sample comes from records, published figures or a cohort that already
 * exists, rather than from recruitment.
 */
function usesExistingData(c: PlanContext): boolean {
  return c.existingData || c.family === "ecological" || !!c.design?.label.startsWith("Nested case-control");
}

/** Whether feasibility is a matter of recruiting people or of counting records. */
export function feasibilityModeFor(data: PlanData): FeasibilityMode {
  return usesExistingData(planContext(data)) ? "records" : "recruit";
}

/** The feasibility inputs stored with the plan, or empty ones for its design. */
export function planFeasibilityState(data: PlanData): FeasibilityState {
  return asFeasibilityState(data.feasibility) ?? defaultFeasibilityState(feasibilityModeFor(data));
}

/**
 * The sample-size calculation and feasibility check as plain lines for the
 * plan text sent to the AI.
 */
export function sampleSizeLines(data: PlanData): string[] {
  if (isStepSkipped(data, "sampleSize")) return [];
  const ctx = calcContextFor(data);
  const state = asCalcState(data.calc);
  if (state) {
    return [
      ...describeCalculation(state, ctx),
      ...describeFeasibility(asFeasibilityState(data.feasibility), state, ctx),
    ];
  }
  // Plans made before the calculator was part of the plan: pass on what they recorded.
  const legacy = LEGACY_FIELDS.map((f) => {
    const v = legacyAnswer(data, f.key);
    return v ? `${f.label}: ${v}` : null;
  }).filter((l): l is string => l !== null);
  if (legacy.length) return legacy;

  const suggestion = suggestMethod(data);
  if (suggestion.guidance) return [`Sample-size calculation: none. ${suggestion.guidance.title}.`];
  if (suggestion.method !== "none") {
    return [
      `Sample-size calculation: none recorded. The calculation that fits this design is: ${methodSpec(suggestion.method).label.toLowerCase()}.`,
    ];
  }
  return [];
}
