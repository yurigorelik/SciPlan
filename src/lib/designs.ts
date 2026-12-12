// The study designs SciPlan knows about, and what each one implies for the
// rest of the plan: which questions apply, how the groups are named, which
// reporting guideline the protocol should follow.
//
// The reporting guidelines named here were each checked against their PubMed
// record (SPIRIT 2025, CONSORT 2025 and its extensions, STROBE, RECORD,
// STARD 2015, TRIPOD+AI, PRISMA-P, PRISMA 2020, PRISMA-ScR, TREND, CARE,
// GRRAS, COREQ, SRQR).

export type DesignFamily =
  | "parallel"
  | "crossover"
  | "cluster"
  | "steppedWedge"
  | "singleArm"
  | "beforeAfter"
  | "timeSeries"
  | "cohort"
  | "caseControl"
  | "crossSectional"
  | "selfControlled"
  | "ecological"
  | "caseSeries"
  | "diagnostic"
  | "prediction"
  | "reliability"
  | "review"
  | "qualitative"
  | "mixed"
  | "pilot";

/** Which protocol template fits the design. */
export type ProtocolKind =
  | "trial"
  | "observational"
  | "diagnostic"
  | "prediction"
  | "review"
  | "qualitative"
  | "mixed";

export interface DesignInfo {
  /** The option exactly as it is shown and stored. */
  label: string;
  /** Heading the option is listed under. */
  group: string;
  family: DesignFamily;
  protocol: ProtocolKind;
  /** Name used inside a sentence. */
  noun: string;
  randomized: boolean;
  /** The investigators decide who receives the intervention. */
  interventional: boolean;
  /** Two or more groups of people are compared. */
  comparative: boolean;
  /** Data come from individual people (not from published studies or regions). */
  individuals: boolean;
  /** What the two groups being compared are called. */
  names: { idx: string; ref: string };
  /** Reporting guideline(s) to follow. */
  guideline: string;
  /** What the design is and when it fits, in a sentence or two. */
  about: string;
}

const TRIAL = { idx: "intervention", ref: "control" };
const EXPOSURE = { idx: "exposed", ref: "unexposed" };

export const DESIGN_GROUPS = [
  "Randomized trials",
  "Non-randomized intervention studies",
  "Observational studies",
  "Tests, measurements and prediction",
  "Reviews, qualitative and preparatory studies",
] as const;

export const DESIGNS: DesignInfo[] = [
  {
    label: "Randomized controlled trial — parallel groups",
    group: "Randomized trials",
    family: "parallel",
    protocol: "trial",
    noun: "parallel-group randomized controlled trial",
    randomized: true,
    interventional: true,
    comparative: true,
    individuals: true,
    names: TRIAL,
    guideline: "SPIRIT 2025 for the protocol and CONSORT 2025 for the report",
    about:
      "Participants are randomly allocated to two or more groups and followed forward in time. The most reliable design for testing whether an intervention works.",
  },
  {
    label: "Randomized controlled trial — crossover",
    group: "Randomized trials",
    family: "crossover",
    protocol: "trial",
    noun: "randomized crossover trial",
    randomized: true,
    interventional: true,
    comparative: true,
    individuals: true,
    names: TRIAL,
    guideline:
      "SPIRIT 2025 for the protocol and CONSORT 2025 with its extension for crossover trials for the report",
    about:
      "Each participant receives every treatment in a random order, with a washout period in between. Efficient for stable, chronic conditions and treatments whose effects wear off.",
  },
  {
    label: "Cluster randomized trial",
    group: "Randomized trials",
    family: "cluster",
    protocol: "trial",
    noun: "cluster randomized trial",
    randomized: true,
    interventional: true,
    comparative: true,
    individuals: true,
    names: TRIAL,
    guideline:
      "SPIRIT 2025 for the protocol and CONSORT 2025 with its extension for cluster trials for the report",
    about:
      "Whole groups — clinics, wards, schools, villages — are randomized rather than individuals. Used when the intervention is delivered to a group, or when people in the same group would influence each other.",
  },
  {
    label: "Stepped-wedge cluster randomized trial",
    group: "Randomized trials",
    family: "steppedWedge",
    protocol: "trial",
    noun: "stepped-wedge cluster randomized trial",
    randomized: true,
    interventional: true,
    comparative: true,
    individuals: true,
    names: TRIAL,
    guideline:
      "SPIRIT 2025 for the protocol and the CONSORT extension for stepped-wedge cluster randomized trials for the report",
    about:
      "Every cluster starts in the control condition and switches to the intervention at a randomly assigned time, until all have switched. Used when the intervention has to be rolled out to everyone.",
  },
  {
    label: "Factorial randomized trial",
    group: "Randomized trials",
    family: "parallel",
    protocol: "trial",
    noun: "factorial randomized trial",
    randomized: true,
    interventional: true,
    comparative: true,
    individuals: true,
    names: TRIAL,
    guideline: "SPIRIT 2025 for the protocol and CONSORT 2025 for the report",
    about:
      "Participants are randomized to each of two (or more) interventions independently, so two questions are answered in one trial. It assumes the interventions do not interact.",
  },
  {
    label: "Single-arm trial (one group, e.g. phase II)",
    group: "Non-randomized intervention studies",
    family: "singleArm",
    protocol: "trial",
    noun: "single-arm trial",
    randomized: false,
    interventional: true,
    comparative: false,
    individuals: true,
    names: TRIAL,
    guideline: "SPIRIT 2025 for the protocol",
    about:
      "Everyone receives the intervention and the result is compared with a fixed benchmark. Common for early (phase II) studies; it cannot separate the effect of the treatment from other influences.",
  },
  {
    label: "Non-randomized controlled study (with a comparison group)",
    group: "Non-randomized intervention studies",
    family: "parallel",
    protocol: "trial",
    noun: "non-randomized controlled study",
    randomized: false,
    interventional: true,
    comparative: true,
    individuals: true,
    names: TRIAL,
    guideline:
      "SPIRIT 2025 for the protocol and TREND for the report of a non-randomized evaluation",
    about:
      "An intervention group is compared with a concurrent group that did not receive it, but allocation is not random. Differences between the groups at the start must be dealt with in the analysis.",
  },
  {
    label: "Before–after study (same group, no separate control)",
    group: "Non-randomized intervention studies",
    family: "beforeAfter",
    protocol: "trial",
    noun: "uncontrolled before–after study",
    randomized: false,
    interventional: true,
    comparative: false,
    individuals: true,
    names: TRIAL,
    guideline: "TREND for the report of a non-randomized evaluation",
    about:
      "The same participants are measured before and after an intervention, with no separate control group. Change over time for other reasons cannot be ruled out.",
  },
  {
    label: "Interrupted time series",
    group: "Non-randomized intervention studies",
    family: "timeSeries",
    protocol: "observational",
    noun: "interrupted time series study",
    randomized: false,
    interventional: false,
    comparative: false,
    individuals: false,
    names: TRIAL,
    guideline: "TREND for the report of a non-randomized evaluation",
    about:
      "An outcome is measured repeatedly before and after a change introduced at a known time, and its level and trend are compared. Suited to policies and service changes.",
  },
  {
    label: "Cohort study — prospective",
    group: "Observational studies",
    family: "cohort",
    protocol: "observational",
    noun: "prospective cohort study",
    randomized: false,
    interventional: false,
    comparative: true,
    individuals: true,
    names: EXPOSURE,
    guideline: "STROBE (cohort studies)",
    about:
      "People with and without an exposure are identified now and followed forward to see who develops the outcome. It can measure incidence, and several outcomes of one exposure.",
  },
  {
    label: "Cohort study — retrospective",
    group: "Observational studies",
    family: "cohort",
    protocol: "observational",
    noun: "retrospective cohort study",
    randomized: false,
    interventional: false,
    comparative: true,
    individuals: true,
    names: EXPOSURE,
    guideline:
      "STROBE (cohort studies), with RECORD when routinely collected health data are used",
    about:
      "The cohort is assembled from existing records: exposure was recorded in the past and the outcomes have already happened. Fast and inexpensive, but limited to what was recorded.",
  },
  {
    label: "Case-control study",
    group: "Observational studies",
    family: "caseControl",
    protocol: "observational",
    noun: "case-control study",
    randomized: false,
    interventional: false,
    comparative: true,
    individuals: true,
    names: { idx: "cases", ref: "controls" },
    guideline: "STROBE (case-control studies)",
    about:
      "People with the outcome (cases) and comparable people without it (controls) are compared for past exposure. Efficient for rare outcomes.",
  },
  {
    label: "Nested case-control or case-cohort study",
    group: "Observational studies",
    family: "caseControl",
    protocol: "observational",
    noun: "nested case-control study",
    randomized: false,
    interventional: false,
    comparative: true,
    individuals: true,
    names: { idx: "cases", ref: "controls" },
    guideline: "STROBE (case-control and cohort studies)",
    about:
      "Cases and a sample of non-cases are drawn from within an existing cohort. Keeps the cohort's advantages while measuring an expensive exposure in fewer people.",
  },
  {
    label: "Cross-sectional study / survey",
    group: "Observational studies",
    family: "crossSectional",
    protocol: "observational",
    noun: "cross-sectional study",
    randomized: false,
    interventional: false,
    comparative: false,
    individuals: true,
    names: EXPOSURE,
    guideline: "STROBE (cross-sectional studies)",
    about:
      "Exposure and outcome are measured at the same time in a sample of a population. Used for prevalence and for associations, but it cannot show which came first.",
  },
  {
    label: "Self-controlled study (case-crossover, self-controlled case series)",
    group: "Observational studies",
    family: "selfControlled",
    protocol: "observational",
    noun: "self-controlled study",
    randomized: false,
    interventional: false,
    comparative: false,
    individuals: true,
    names: EXPOSURE,
    guideline: "STROBE, with RECORD when routinely collected health data are used",
    about:
      "Only people who had the event are studied, comparing periods of their own time with and without a transient exposure. Each person is their own control, which removes confounding by fixed characteristics.",
  },
  {
    label: "Ecological study (groups or regions, not individuals)",
    group: "Observational studies",
    family: "ecological",
    protocol: "observational",
    noun: "ecological study",
    randomized: false,
    interventional: false,
    comparative: false,
    individuals: false,
    names: EXPOSURE,
    guideline: "STROBE",
    about:
      "The units compared are groups — regions, hospitals, time periods — using summary data. Useful for generating hypotheses; an association between groups may not hold for individuals.",
  },
  {
    label: "Case series / case report",
    group: "Observational studies",
    family: "caseSeries",
    protocol: "observational",
    noun: "case series",
    randomized: false,
    interventional: false,
    comparative: false,
    individuals: true,
    names: EXPOSURE,
    guideline: "CARE (case reports)",
    about:
      "A description of one or several patients with a condition or treatment, without a comparison group. It describes and generates hypotheses; it cannot test them.",
  },
  {
    label: "Diagnostic accuracy study",
    group: "Tests, measurements and prediction",
    family: "diagnostic",
    protocol: "diagnostic",
    noun: "diagnostic accuracy study",
    randomized: false,
    interventional: false,
    comparative: false,
    individuals: true,
    names: EXPOSURE,
    guideline: "STARD 2015",
    about:
      "An index test is compared with a reference standard in the people it is intended for, to estimate its sensitivity and specificity.",
  },
  {
    label: "Prediction model study (prognostic or diagnostic)",
    group: "Tests, measurements and prediction",
    family: "prediction",
    protocol: "prediction",
    noun: "prediction model study",
    randomized: false,
    interventional: false,
    comparative: false,
    individuals: true,
    names: EXPOSURE,
    guideline: "TRIPOD+AI",
    about:
      "Several predictors are combined to estimate each person's risk of having (diagnostic) or developing (prognostic) an outcome. The study may develop a new model, validate an existing one, or both.",
  },
  {
    label: "Reliability / agreement study",
    group: "Tests, measurements and prediction",
    family: "reliability",
    protocol: "diagnostic",
    noun: "reliability and agreement study",
    randomized: false,
    interventional: false,
    comparative: false,
    individuals: true,
    names: EXPOSURE,
    guideline: "GRRAS",
    about:
      "The same people are measured more than once — by different raters, instruments or occasions — to see how closely the measurements agree.",
  },
  {
    label: "Systematic review / meta-analysis",
    group: "Reviews, qualitative and preparatory studies",
    family: "review",
    protocol: "review",
    noun: "systematic review",
    randomized: false,
    interventional: false,
    comparative: false,
    individuals: false,
    names: TRIAL,
    guideline:
      "PRISMA-P for the protocol and PRISMA 2020 for the report (PRISMA-ScR for a scoping review)",
    about:
      "Published studies are identified, appraised and combined using explicit methods fixed in advance. The 'participants' are studies.",
  },
  {
    label: "Qualitative study",
    group: "Reviews, qualitative and preparatory studies",
    family: "qualitative",
    protocol: "qualitative",
    noun: "qualitative study",
    randomized: false,
    interventional: false,
    comparative: false,
    individuals: true,
    names: TRIAL,
    guideline: "COREQ (interviews and focus groups) or SRQR",
    about:
      "Interviews, focus groups or observation are used to understand experiences, views and reasons. The aim is depth of understanding, not statistical estimation.",
  },
  {
    label: "Mixed-methods study",
    group: "Reviews, qualitative and preparatory studies",
    family: "mixed",
    protocol: "mixed",
    noun: "mixed-methods study",
    randomized: false,
    interventional: false,
    comparative: false,
    individuals: true,
    names: EXPOSURE,
    guideline:
      "the guideline for each component (for example STROBE and COREQ), with the mixed-methods design and the integration of the components described and justified",
    about:
      "Quantitative and qualitative components are combined in one study, so that each explains or extends the other.",
  },
  {
    label: "Pilot / feasibility study",
    group: "Reviews, qualitative and preparatory studies",
    family: "pilot",
    protocol: "trial",
    noun: "pilot or feasibility study",
    randomized: false,
    interventional: true,
    comparative: false,
    individuals: true,
    names: TRIAL,
    guideline:
      "SPIRIT 2025 for the protocol and the CONSORT extension for randomized pilot and feasibility trials for the report",
    about:
      "A small study run before a main study to test whether it can be done — recruitment, retention, procedures, acceptability — not to test whether the intervention works.",
  },
];

/** "a cohort study", "an ecological study". */
export function withArticle(noun: string): string {
  return `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;
}

/** Look a design up by the option label stored in the plan. */
export function designInfo(label: string | undefined | null): DesignInfo | null {
  if (!label) return null;
  return DESIGNS.find((d) => d.label === label) ?? null;
}

/** The design options, grouped for the picker. */
export function designOptionGroups(): { label: string; options: string[] }[] {
  return DESIGN_GROUPS.map((g) => ({
    label: g,
    options: DESIGNS.filter((d) => d.group === g).map((d) => d.label),
  }));
}
