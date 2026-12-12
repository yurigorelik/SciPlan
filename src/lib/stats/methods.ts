// The catalog of sample-size methods: what each one is for, and the inputs
// it needs, written for researchers rather than statisticians. The numbers are
// computed in calculator.ts; this file is only the vocabulary.

export type MethodId =
  | "twoMeans"
  | "twoProportions"
  | "timeToEvent"
  | "twoRates"
  | "anova"
  | "caseControl"
  | "pairedMeans"
  | "pairedProportions"
  | "oneMean"
  | "oneProportion"
  | "correlation"
  | "regression"
  | "predictionModel"
  | "estimateProportion"
  | "estimateMean"
  | "diagnostic"
  | "none";

export type Hypothesis = "superiority" | "noninferiority" | "equivalence";

/** Raw calculator inputs exactly as typed, keyed by field. */
export type Values = Record<string, string | undefined>;

export interface CalcField {
  key: string;
  /** May contain {idx} and {ref}, replaced by the names of the two groups. */
  label: string;
  type: "number" | "percent" | "select" | "list";
  unit?: string;
  options?: { value: string; label: string }[];
  placeholder?: string;
  /** One plain-language sentence on what this number is. */
  help: string;
  /** Where to find it, or how to derive it. */
  tip?: string;
  /** Default value; fields without one must be filled in by the researcher. */
  def?: string;
  /** Shown only when this returns true (given this method's values and the hypothesis). */
  showIf?: (values: Values, hypothesis: Hypothesis) => boolean;
}

export type MethodKind = "compare" | "estimate" | "model" | "none";

export interface MethodSpec {
  id: MethodId;
  label: string;
  /** Heading the method is listed under in the picker. */
  family: string;
  /** When to use it. */
  blurb: string;
  /** The analysis this sample size corresponds to. */
  test: string;
  kind: MethodKind;
  hypotheses: Hypothesis[];
  /** Has two groups whose relative size can be chosen. */
  ratio: boolean;
  /** Can have several intervention arms compared with one control. */
  arms: boolean;
  /** A design effect for clustered participants can be applied. */
  cluster: boolean;
  fields: CalcField[];
  /** A worked example that fills the form. */
  example: Example;
  /** Worked examples for the other aims, where the method has them. */
  examples?: Partial<Record<Hypothesis, Example>>;
}

export interface Example {
  note: string;
  values: Values;
  common?: Values;
}

const SD_TIP =
  "Use a published study in similar patients, or pilot data. From a 95% confidence interval of a mean: SD ≈ √n × (upper − lower) ÷ 3.92. From an interquartile range: SD ≈ IQR ÷ 1.35.";

const isSup = (_: Values, h: Hypothesis) => h === "superiority";
const isNi = (_: Values, h: Hypothesis) => h === "noninferiority";
const notSup = (_: Values, h: Hypothesis) => h !== "superiority";

export const FAMILIES = [
  "Compare groups",
  "Same people measured twice, or matched pairs",
  "One group against a fixed value",
  "Associations and models",
  "Estimate something precisely",
  "No calculation",
] as const;

export const METHODS: MethodSpec[] = [
  {
    id: "twoMeans",
    label: "Two groups — a measured outcome (means)",
    family: "Compare groups",
    blurb:
      "The outcome is a number measured in each participant — blood pressure, HbA1c, a pain or quality-of-life score — and you compare its average between two separate groups.",
    test: "two-sample t-test",
    kind: "compare",
    hypotheses: ["superiority", "noninferiority", "equivalence"],
    ratio: true,
    arms: true,
    cluster: true,
    fields: [
      {
        key: "diff",
        label: "Difference between the groups worth detecting",
        type: "number",
        placeholder: "e.g. 5",
        help: "The smallest difference in the average outcome that would matter to patients or change practice, in the outcome's own units. Not the difference you hope to see.",
        tip: "Look for a published minimal clinically important difference (MCID) for your outcome.",
        showIf: isSup,
      },
      {
        key: "margin",
        label: "Margin",
        type: "number",
        placeholder: "e.g. 3",
        help: "The largest difference that would still count as 'no worse' (non-inferiority) or 'the same' (equivalence), in the outcome's own units.",
        tip: "The margin must be justified clinically, and is usually well below the proven benefit of the standard treatment.",
        showIf: notSup,
      },
      {
        key: "trueDiff",
        label: "Expected true difference",
        type: "number",
        def: "0",
        help: "What you believe the real difference is. Usually 0 (truly the same). For non-inferiority, a positive number means the new treatment is actually a little better, a negative number a little worse.",
        showIf: notSup,
      },
      {
        key: "sd",
        label: "Standard deviation (SD) of the outcome",
        type: "number",
        placeholder: "e.g. 12",
        help: "How much the outcome varies from person to person within a group.",
        tip: SD_TIP,
      },
    ],
    example: {
      note: "Systolic blood pressure: detect a 5 mmHg difference, SD 12 mmHg.",
      values: { diff: "5", sd: "12" },
    },
    examples: {
      noninferiority: {
        note: "Systolic blood pressure: the new treatment is acceptable if it is no more than 3 mmHg worse (SD 12 mmHg).",
        values: { margin: "3", trueDiff: "0", sd: "12" },
      },
      equivalence: {
        note: "Systolic blood pressure: two formulations count as equivalent if their means differ by less than 3 mmHg (SD 12 mmHg).",
        values: { margin: "3", trueDiff: "0", sd: "12" },
      },
    },
  },
  {
    id: "twoProportions",
    label: "Two groups — a yes/no outcome (proportions)",
    family: "Compare groups",
    blurb:
      "Each participant either has the outcome or not — remission, infection, death by 30 days — and you compare the percentage with the outcome between two groups. Use this for trials, cohort studies (risk in exposed vs unexposed) and cross-sectional comparisons.",
    test: "chi-squared test",
    kind: "compare",
    hypotheses: ["superiority", "noninferiority", "equivalence"],
    ratio: true,
    arms: true,
    cluster: true,
    fields: [
      {
        key: "pRef",
        label: "Outcome in the {ref} group",
        type: "percent",
        unit: "%",
        placeholder: "e.g. 30",
        help: "The percentage you expect to have the outcome in the comparison group.",
        tip: "Use the event rate from a recent study, registry or audit in a similar population.",
      },
      {
        key: "effectAs",
        label: "Describe the {idx} group by",
        type: "select",
        def: "percent",
        options: [
          { value: "percent", label: "its expected percentage" },
          { value: "rr", label: "a relative risk (risk ratio)" },
          { value: "or", label: "an odds ratio" },
        ],
        help: "Enter the effect in whichever form your source reports it.",
        showIf: isSup,
      },
      {
        key: "pIdx",
        label: "Outcome in the {idx} group",
        type: "percent",
        unit: "%",
        placeholder: "e.g. 20",
        help: "The percentage in this group if the effect you want to detect is real. For non-inferiority and equivalence, usually the same as the other group.",
        showIf: (v, h) => h !== "superiority" || (v.effectAs ?? "percent") === "percent",
      },
      {
        key: "rr",
        label: "Relative risk to detect ({idx} vs {ref})",
        type: "number",
        placeholder: "e.g. 1.5",
        help: "The risk in one group divided by the risk in the other. 1.5 means 50% higher risk; 0.75 means 25% lower.",
        showIf: (v, h) => h === "superiority" && v.effectAs === "rr",
      },
      {
        key: "or",
        label: "Odds ratio to detect ({idx} vs {ref})",
        type: "number",
        placeholder: "e.g. 2",
        help: "The odds of the outcome in one group divided by the odds in the other.",
        showIf: (v, h) => h === "superiority" && v.effectAs === "or",
      },
      {
        key: "margin",
        label: "Margin",
        type: "percent",
        unit: "percentage points",
        placeholder: "e.g. 10",
        help: "The largest difference in percentages that would still count as 'no worse' (non-inferiority) or 'the same' (equivalence).",
        tip: "The margin must be justified clinically, and is usually well below the proven benefit of the standard treatment.",
        showIf: notSup,
      },
      {
        key: "outcomeIs",
        label: "The outcome is",
        type: "select",
        def: "good",
        options: [
          { value: "good", label: "desirable (cure, response) — higher is better" },
          { value: "bad", label: "undesirable (death, relapse) — lower is better" },
        ],
        help: "Decides which direction counts as 'worse' for the non-inferiority margin.",
        showIf: isNi,
      },
      {
        key: "continuity",
        label: "Continuity correction",
        type: "select",
        def: "no",
        options: [
          { value: "no", label: "No (standard chi-squared test)" },
          { value: "yes", label: "Yes (Fisher's exact / corrected chi-squared)" },
        ],
        help: "Gives a larger, more cautious sample size. Choose it if you plan Fisher's exact test or expect few events.",
        showIf: isSup,
      },
    ],
    example: {
      note: "Wound infection: 30% with standard care, hoping to reduce it to 20%.",
      values: { pRef: "30", pIdx: "20", effectAs: "percent" },
    },
    examples: {
      noninferiority: {
        note: "Cure in 80% with either treatment; the new one is acceptable if its cure rate is no more than 10 percentage points lower.",
        values: { pRef: "80", pIdx: "80", margin: "10", outcomeIs: "good" },
      },
      equivalence: {
        note: "Cure in 80% with either treatment; they count as equivalent if the rates differ by less than 10 percentage points.",
        values: { pRef: "80", pIdx: "80", margin: "10" },
      },
    },
  },
  {
    id: "timeToEvent",
    label: "Two groups — time to an event (survival)",
    family: "Compare groups",
    blurb:
      "You follow participants until an event — death, relapse, hospital admission — and compare how quickly it happens in two groups. People who have not had the event by the end still count (they are censored).",
    test: "log-rank test (or Cox regression)",
    kind: "compare",
    hypotheses: ["superiority", "noninferiority"],
    ratio: true,
    arms: false,
    cluster: false,
    fields: [
      {
        key: "hr",
        label: "Hazard ratio to detect ({idx} vs {ref})",
        type: "number",
        placeholder: "e.g. 0.75",
        help: "How much the rate of events changes. 0.75 means 25% fewer events per unit of time; 1.5 means 50% more.",
        tip: "From median survival times: hazard ratio ≈ median in the {ref} group ÷ median in the {idx} group.",
        showIf: isSup,
      },
      {
        key: "hrMargin",
        label: "Non-inferiority margin (hazard ratio)",
        type: "number",
        placeholder: "e.g. 1.3",
        help: "The largest hazard ratio that would still count as 'no worse'. 1.3 allows up to 30% more events.",
        showIf: isNi,
      },
      {
        key: "hrTrue",
        label: "Expected true hazard ratio",
        type: "number",
        def: "1",
        help: "What you believe the real hazard ratio is — usually 1 (truly the same).",
        showIf: isNi,
      },
      {
        key: "eventInput",
        label: "How many will have the event?",
        type: "select",
        def: "percent",
        options: [
          { value: "percent", label: "I know the percentage with an event by the end" },
          { value: "median", label: "I know the median time to the event" },
        ],
        help: "The calculation is driven by the number of events, so it needs to know how common the event will be during your study.",
      },
      {
        key: "pEventRef",
        label: "{ref} group with an event by the end of follow-up",
        type: "percent",
        unit: "%",
        placeholder: "e.g. 40",
        help: "The percentage of this group you expect to have the event during the whole study.",
        showIf: (v) => (v.eventInput ?? "percent") === "percent",
      },
      {
        key: "medianRef",
        label: "Median time to the event in the {ref} group",
        type: "number",
        placeholder: "e.g. 18",
        help: "The time by which half of this group is expected to have had the event. Use the same time unit for the three fields here.",
        showIf: (v) => v.eventInput === "median",
      },
      {
        key: "accrual",
        label: "Recruitment period",
        type: "number",
        placeholder: "e.g. 24",
        help: "How long recruitment will take (same time unit).",
        showIf: (v) => v.eventInput === "median",
      },
      {
        key: "followUp",
        label: "Further follow-up after recruitment ends",
        type: "number",
        placeholder: "e.g. 12",
        help: "How long the last participant recruited will be followed (same time unit).",
        showIf: (v) => v.eventInput === "median",
      },
    ],
    example: {
      note: "A cardiovascular outcome trial: hazard ratio 0.80, with 15% of the control group having an event.",
      values: { hr: "0.8", eventInput: "percent", pEventRef: "15" },
      common: { power: "90" },
    },
    examples: {
      noninferiority: {
        note: "A simpler regimen is acceptable if the hazard ratio is below 1.3, when 40% of the control group have an event.",
        values: { hrMargin: "1.3", hrTrue: "1", eventInput: "percent", pEventRef: "40" },
      },
    },
  },
  {
    id: "twoRates",
    label: "Two groups — how often events happen (rates)",
    family: "Compare groups",
    blurb:
      "Events can happen more than once per person, or people are followed for different lengths of time — exacerbations per year, infections per 1,000 patient-days, incidence per person-year.",
    test: "Poisson or negative binomial regression",
    kind: "compare",
    hypotheses: ["superiority"],
    ratio: true,
    arms: false,
    cluster: false,
    fields: [
      {
        key: "rateRef",
        label: "Event rate in the {ref} group",
        type: "number",
        placeholder: "e.g. 1.2",
        help: "Average number of events per person per unit of time (for example 1.2 exacerbations per patient-year).",
      },
      {
        key: "rateRatio",
        label: "Rate ratio to detect ({idx} vs {ref})",
        type: "number",
        placeholder: "e.g. 0.7",
        help: "The event rate in one group divided by the rate in the other. 0.7 means 30% fewer events.",
      },
      {
        key: "time",
        label: "Average follow-up per participant",
        type: "number",
        def: "1",
        help: "In the same time unit as the rate (1 = one year if the rate is per year).",
      },
      {
        key: "dispersion",
        label: "Over-dispersion",
        type: "number",
        def: "0",
        help: "0 if events are spread evenly between people (Poisson). Above 0 if some people have many more events than others; this needs a larger study.",
        tip: "Use the dispersion parameter reported by a comparable study that analyzed the same kind of events with negative binomial regression.",
      },
    ],
    example: {
      note: "COPD exacerbations: 1.2 per patient-year on usual care, aiming for a 30% reduction.",
      values: { rateRef: "1.2", rateRatio: "0.7", time: "1", dispersion: "0.5" },
    },
  },
  {
    id: "anova",
    label: "Three or more groups — a measured outcome",
    family: "Compare groups",
    blurb:
      "You compare the average of a measured outcome across three or more separate groups with a single overall test (is there any difference between the groups?).",
    test: "one-way analysis of variance (ANOVA)",
    kind: "compare",
    hypotheses: ["superiority"],
    ratio: false,
    arms: false,
    cluster: false,
    fields: [
      {
        key: "effectInput",
        label: "Describe the differences by",
        type: "select",
        def: "means",
        options: [
          { value: "means", label: "the expected mean in each group" },
          { value: "f", label: "a standardized effect size (Cohen's f)" },
        ],
        help: "Expected means are easier to justify than a standardized effect size.",
      },
      {
        key: "means",
        label: "Expected mean in each group",
        type: "list",
        placeholder: "e.g. 50, 55, 60",
        help: "One number per group, separated by commas. The number of groups is taken from this list.",
        showIf: (v) => (v.effectInput ?? "means") === "means",
      },
      {
        key: "sd",
        label: "Standard deviation (SD) within groups",
        type: "number",
        placeholder: "e.g. 12",
        help: "How much the outcome varies from person to person within a group.",
        tip: SD_TIP,
        showIf: (v) => (v.effectInput ?? "means") === "means",
      },
      {
        key: "groups",
        label: "Number of groups",
        type: "number",
        placeholder: "e.g. 3",
        help: "How many separate groups are compared.",
        showIf: (v) => v.effectInput === "f",
      },
      {
        key: "f",
        label: "Effect size (Cohen's f)",
        type: "number",
        placeholder: "e.g. 0.25",
        help: "Cohen's benchmarks: 0.10 small, 0.25 medium, 0.40 large. Use only when you cannot state expected means.",
        showIf: (v) => v.effectInput === "f",
      },
    ],
    example: {
      note: "Three doses with expected mean scores of 50, 55 and 60 (SD 12).",
      values: { effectInput: "means", means: "50, 55, 60", sd: "12" },
    },
  },
  {
    id: "caseControl",
    label: "Case-control study (odds ratio)",
    family: "Compare groups",
    blurb:
      "You start from people with the disease (cases) and people without it (controls) and compare how many in each group were exposed. Unmatched, or frequency-matched, designs.",
    test: "chi-squared test / unconditional logistic regression",
    kind: "compare",
    hypotheses: ["superiority"],
    ratio: true,
    arms: false,
    cluster: false,
    fields: [
      {
        key: "pRef",
        label: "Controls who are exposed",
        type: "percent",
        unit: "%",
        placeholder: "e.g. 20",
        help: "How common the exposure is among people without the disease — in practice, in the source population.",
        tip: "Use survey, registry or published prevalence data for the exposure.",
      },
      {
        key: "or",
        label: "Odds ratio to detect",
        type: "number",
        placeholder: "e.g. 2",
        help: "The smallest association worth finding. 2 means the odds of exposure are twice as high in cases as in controls.",
      },
      {
        key: "continuity",
        label: "Continuity correction",
        type: "select",
        def: "no",
        options: [
          { value: "no", label: "No (standard chi-squared test)" },
          { value: "yes", label: "Yes (Fisher's exact / corrected chi-squared)" },
        ],
        help: "Gives a larger, more cautious sample size.",
      },
    ],
    example: {
      note: "20% of controls exposed; detect an odds ratio of 2 with two controls per case.",
      values: { pRef: "20", or: "2" },
      common: { ratioIdx: "1", ratioRef: "2" },
    },
  },
  {
    id: "pairedMeans",
    label: "Before–after or crossover — a measured outcome",
    family: "Same people measured twice, or matched pairs",
    blurb:
      "Each participant is measured twice — before and after, or on each of two treatments in a crossover trial — and you analyze the change within each person.",
    test: "paired t-test",
    kind: "compare",
    hypotheses: ["superiority"],
    ratio: false,
    arms: false,
    cluster: false,
    fields: [
      {
        key: "diff",
        label: "Average change worth detecting",
        type: "number",
        placeholder: "e.g. 4",
        help: "The smallest average within-person change (or difference between the two treatments) that would matter, in the outcome's own units.",
      },
      {
        key: "sdInput",
        label: "Variability known as",
        type: "select",
        def: "sdDiff",
        options: [
          { value: "sdDiff", label: "the SD of the within-person changes" },
          { value: "sdCorr", label: "the SD of the outcome and the correlation between the two measurements" },
        ],
        help: "The SD of the changes is what matters; it can be worked out from the ordinary SD and the correlation.",
      },
      {
        key: "sdDiff",
        label: "SD of the within-person changes",
        type: "number",
        placeholder: "e.g. 10",
        help: "How much the change differs from person to person.",
        tip: "Often smaller than the SD of the outcome itself, because each person is their own control.",
        showIf: (v) => (v.sdInput ?? "sdDiff") === "sdDiff",
      },
      {
        key: "sd",
        label: "SD of the outcome",
        type: "number",
        placeholder: "e.g. 12",
        help: "Person-to-person variability at a single time point.",
        tip: SD_TIP,
        showIf: (v) => v.sdInput === "sdCorr",
      },
      {
        key: "corr",
        label: "Correlation between the two measurements",
        type: "number",
        placeholder: "e.g. 0.5",
        help: "Between 0 and 1. Higher when the same person gives similar values each time. 0.5 is a common cautious guess.",
        showIf: (v) => v.sdInput === "sdCorr",
      },
    ],
    example: {
      note: "A 4-point change in a symptom score, with SD of the changes 10.",
      values: { diff: "4", sdInput: "sdDiff", sdDiff: "10" },
    },
  },
  {
    id: "pairedProportions",
    label: "Paired yes/no outcome, or 1:1 matched case-control",
    family: "Same people measured twice, or matched pairs",
    blurb:
      "A yes/no result is recorded twice in the same person (before and after, or two tests on everyone), or in individually matched pairs such as a 1:1 matched case-control study.",
    test: "McNemar's test (conditional logistic regression for matched case-control)",
    kind: "compare",
    hypotheses: ["superiority"],
    ratio: false,
    arms: false,
    cluster: false,
    fields: [
      {
        key: "p1",
        label: "Positive in the first condition",
        type: "percent",
        unit: "%",
        placeholder: "e.g. 40",
        help: "Percentage 'yes' before, with the first test, or — in a matched case-control study — the percentage of cases exposed.",
      },
      {
        key: "p2",
        label: "Positive in the second condition",
        type: "percent",
        unit: "%",
        placeholder: "e.g. 25",
        help: "Percentage 'yes' after, with the second test, or the percentage of matched controls exposed.",
      },
      {
        key: "corr",
        label: "Correlation between the paired results",
        type: "number",
        def: "0",
        help: "0 if unknown. A positive correlation (paired results tend to agree) reduces the sample size, so 0 is the cautious choice.",
      },
    ],
    example: {
      note: "40% positive before and 25% after an intervention.",
      values: { p1: "40", p2: "25", corr: "0" },
    },
  },
  {
    id: "oneMean",
    label: "One group — a measured outcome against a known value",
    family: "One group against a fixed value",
    blurb:
      "A single group whose average is compared with a fixed reference value, such as a population norm or a historical mean.",
    test: "one-sample t-test",
    kind: "compare",
    hypotheses: ["superiority"],
    ratio: false,
    arms: false,
    cluster: false,
    fields: [
      {
        key: "diff",
        label: "Difference from the reference value worth detecting",
        type: "number",
        placeholder: "e.g. 3",
        help: "How far the group's average must be from the reference value to matter, in the outcome's own units.",
      },
      {
        key: "sd",
        label: "Standard deviation (SD) of the outcome",
        type: "number",
        placeholder: "e.g. 10",
        help: "How much the outcome varies from person to person.",
        tip: SD_TIP,
      },
    ],
    example: {
      note: "Detect a 3-point departure from a population norm, SD 10.",
      values: { diff: "3", sd: "10" },
    },
  },
  {
    id: "oneProportion",
    label: "Single-arm study — a response rate against a benchmark",
    family: "One group against a fixed value",
    blurb:
      "Everyone receives the same treatment and the response rate is compared with a fixed benchmark, such as a historical control rate. The usual design for a single-arm phase II trial.",
    test: "exact binomial test",
    kind: "compare",
    hypotheses: ["superiority"],
    ratio: false,
    arms: false,
    cluster: false,
    fields: [
      {
        key: "p0",
        label: "Benchmark rate (not worth pursuing)",
        type: "percent",
        unit: "%",
        placeholder: "e.g. 20",
        help: "The response rate with existing care, or the rate at which the treatment would be of no further interest.",
      },
      {
        key: "p1",
        label: "Rate you hope for",
        type: "percent",
        unit: "%",
        placeholder: "e.g. 40",
        help: "The response rate at which the treatment would clearly deserve further study.",
      },
    ],
    example: {
      note: "A phase II trial: 20% is uninteresting, 40% would be promising (one-sided 5%).",
      values: { p0: "20", p1: "40" },
      common: { sides: "1" },
    },
  },
  {
    id: "correlation",
    label: "Correlation between two measurements",
    family: "Associations and models",
    blurb:
      "You measure two numerical variables in the same people and ask whether they are related.",
    test: "test of a Pearson correlation coefficient",
    kind: "compare",
    hypotheses: ["superiority"],
    ratio: false,
    arms: false,
    cluster: false,
    fields: [
      {
        key: "r",
        label: "Correlation worth detecting",
        type: "number",
        placeholder: "e.g. 0.3",
        help: "Between −1 and 1. Cohen's benchmarks: 0.1 small, 0.3 medium, 0.5 large.",
      },
    ],
    example: { note: "Detect a moderate correlation of 0.3.", values: { r: "0.3" } },
  },
  {
    id: "regression",
    label: "Multiple regression — a measured outcome",
    family: "Associations and models",
    blurb:
      "A measured outcome is explained by several predictors in a linear regression, and you test whether a set of them (or all of them) explain variation in the outcome.",
    test: "F test in multiple linear regression",
    kind: "compare",
    hypotheses: ["superiority"],
    ratio: false,
    arms: false,
    cluster: false,
    fields: [
      {
        key: "tested",
        label: "Predictors being tested",
        type: "number",
        placeholder: "e.g. 3",
        help: "How many predictors the hypothesis is about (count each category of a categorical predictor beyond the first).",
      },
      {
        key: "others",
        label: "Other variables adjusted for",
        type: "number",
        def: "0",
        help: "Covariates in the model that are not being tested, such as age and sex.",
      },
      {
        key: "r2",
        label: "Variation explained by the tested predictors (R²)",
        type: "percent",
        unit: "%",
        placeholder: "e.g. 10",
        help: "The share of the variation in the outcome that the tested predictors account for, over and above the other variables.",
        tip: "Cohen's benchmarks correspond to about 2% (small), 13% (medium) and 26% (large).",
      },
      {
        key: "r2Others",
        label: "Variation explained by the other variables (R²)",
        type: "percent",
        unit: "%",
        def: "0",
        help: "Leave at 0 if there are none or it is unknown (the cautious choice).",
      },
    ],
    example: {
      note: "Three predictors expected to explain 10% of the variation, adjusting for two covariates.",
      values: { tested: "3", others: "2", r2: "10", r2Others: "0" },
    },
  },
  {
    id: "predictionModel",
    label: "Develop a prediction model for a yes/no outcome",
    family: "Associations and models",
    blurb:
      "You are building a diagnostic or prognostic model (for example with logistic regression) to predict each person's risk. The sample must be large enough that the model does not over-fit.",
    test: "logistic regression model development",
    kind: "model",
    hypotheses: ["superiority"],
    ratio: false,
    arms: false,
    cluster: false,
    fields: [
      {
        key: "prev",
        label: "Participants who will have the outcome",
        type: "percent",
        unit: "%",
        placeholder: "e.g. 15",
        help: "The overall percentage with the outcome in the kind of people the model is for.",
      },
      {
        key: "params",
        label: "Candidate predictor parameters",
        type: "number",
        placeholder: "e.g. 12",
        help: "Count every parameter the model might estimate, including those later dropped: one per continuous predictor (more if non-linear terms are allowed) and one per category beyond the first.",
      },
      {
        key: "r2Input",
        label: "Expected model performance",
        type: "select",
        def: "default",
        options: [
          { value: "default", label: "Unknown — assume a modest model (recommended)" },
          { value: "known", label: "I have a Cox–Snell R² from a previous model" },
        ],
        help: "A model that explains less needs more data. The default assumes a modest model (15% of the largest possible R²), a deliberately cautious choice for when nothing better is known.",
      },
      {
        key: "r2",
        label: "Cox–Snell R² of a comparable model",
        type: "number",
        placeholder: "e.g. 0.12",
        help: "Between 0 and 1, from a published model for the same outcome in a similar population.",
        showIf: (v) => v.r2Input === "known",
      },
    ],
    example: {
      note: "The example from the documentation of the pmsampsize software (Riley and colleagues): 17.4% with the outcome, 24 parameters, R² 0.288.",
      values: { prev: "17.4", params: "24", r2Input: "known", r2: "0.288" },
    },
  },
  {
    id: "estimateProportion",
    label: "Estimate a percentage (prevalence, incidence, response rate)",
    family: "Estimate something precisely",
    blurb:
      "The aim is to describe how common something is — a prevalence survey, a complication rate, or a feasibility measure such as the recruitment or retention rate — to within a chosen margin of error.",
    test: "confidence interval for a proportion",
    kind: "estimate",
    hypotheses: ["superiority"],
    ratio: false,
    arms: false,
    cluster: false,
    fields: [
      {
        key: "p",
        label: "Expected percentage",
        type: "percent",
        unit: "%",
        placeholder: "e.g. 20",
        help: "Your best guess of the percentage you will find.",
        tip: "If you have no idea, 50% gives the largest (safest) sample size.",
      },
      {
        key: "margin",
        label: "Margin of error (±)",
        type: "percent",
        unit: "percentage points",
        placeholder: "e.g. 5",
        help: "How precise the estimate should be: ±5 means a result of 20% would be reported as 15% to 25%.",
      },
      {
        key: "population",
        label: "Size of the population sampled from (optional)",
        type: "number",
        placeholder: "leave blank if large",
        help: "Only matters when the sample is a sizeable share of a small, countable population, such as all patients of one clinic.",
      },
      {
        key: "deff",
        label: "Design effect",
        type: "number",
        def: "1",
        help: "1 for a simple random sample. Cluster or multi-stage sampling (whole households, clinics or villages) needs more people; use the design effect of a similar survey, or 2 as a cautious placeholder.",
      },
    ],
    example: {
      note: "A prevalence of about 20%, estimated to within ±5 percentage points.",
      values: { p: "20", margin: "5", deff: "1" },
    },
  },
  {
    id: "estimateMean",
    label: "Estimate an average (mean)",
    family: "Estimate something precisely",
    blurb:
      "The aim is to describe the average of a measured variable to within a chosen margin of error.",
    test: "confidence interval for a mean",
    kind: "estimate",
    hypotheses: ["superiority"],
    ratio: false,
    arms: false,
    cluster: false,
    fields: [
      {
        key: "sd",
        label: "Standard deviation (SD)",
        type: "number",
        placeholder: "e.g. 12",
        help: "How much the measurement varies from person to person.",
        tip: SD_TIP,
      },
      {
        key: "margin",
        label: "Margin of error (±)",
        type: "number",
        placeholder: "e.g. 2",
        help: "How precise the average should be, in the measurement's own units.",
      },
      {
        key: "population",
        label: "Size of the population sampled from (optional)",
        type: "number",
        placeholder: "leave blank if large",
        help: "Only matters when the sample is a sizeable share of a small, countable population.",
      },
      {
        key: "deff",
        label: "Design effect",
        type: "number",
        def: "1",
        help: "1 for a simple random sample. Cluster or multi-stage sampling needs more people; use the design effect of a similar survey, or 2 as a cautious placeholder.",
      },
    ],
    example: {
      note: "An average to within ±2 units when the SD is 12.",
      values: { sd: "12", margin: "2", deff: "1" },
    },
  },
  {
    id: "diagnostic",
    label: "Diagnostic accuracy (sensitivity and specificity)",
    family: "Estimate something precisely",
    blurb:
      "A new test is compared with a reference standard in people suspected of the condition, and you want sensitivity and specificity with usefully narrow confidence intervals.",
    test: "confidence intervals for sensitivity and specificity",
    kind: "estimate",
    hypotheses: ["superiority"],
    ratio: false,
    arms: false,
    cluster: false,
    fields: [
      {
        key: "se",
        label: "Expected sensitivity",
        type: "percent",
        unit: "%",
        placeholder: "e.g. 90",
        help: "Of people who have the condition, the percentage you expect the test to detect.",
      },
      {
        key: "sp",
        label: "Expected specificity",
        type: "percent",
        unit: "%",
        placeholder: "e.g. 85",
        help: "Of people who do not have the condition, the percentage you expect the test to clear.",
      },
      {
        key: "margin",
        label: "Margin of error (±)",
        type: "percent",
        unit: "percentage points",
        placeholder: "e.g. 5",
        help: "How precise both estimates should be: ±5 means a sensitivity of 90% would be reported as 85% to 95%.",
      },
      {
        key: "prev",
        label: "People tested who have the condition",
        type: "percent",
        unit: "%",
        placeholder: "e.g. 20",
        help: "The prevalence of the condition among the people you will actually test (those suspected of it), not in the general population.",
      },
    ],
    example: {
      note: "Sensitivity 90% and specificity 85% to within ±5 points, when 20% of those tested have the condition.",
      values: { se: "90", sp: "85", margin: "5", prev: "20" },
    },
  },
  {
    id: "none",
    label: "No formal calculation for this design",
    family: "No calculation",
    blurb:
      "Qualitative studies, systematic reviews, case series and some pilot studies do not use a power calculation. Explain instead how you will decide the sample is adequate.",
    test: "",
    kind: "none",
    hypotheses: ["superiority"],
    ratio: false,
    arms: false,
    cluster: false,
    fields: [],
    example: { note: "", values: {} },
  },
];

export function methodSpec(id: MethodId): MethodSpec {
  return METHODS.find((m) => m.id === id) ?? METHODS[METHODS.length - 1];
}

/** The worked example that matches what the study is trying to show. */
export function exampleFor(spec: MethodSpec, hypothesis: Hypothesis): Example {
  return spec.examples?.[hypothesis] ?? spec.example;
}

/** The fields of a method that are visible for the current inputs. */
export function visibleCalcFields(
  spec: MethodSpec,
  values: Values,
  hypothesis: Hypothesis,
): CalcField[] {
  return spec.fields.filter((f) => !f.showIf || f.showIf(values, hypothesis));
}
