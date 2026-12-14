// Definitions for the research-planning wizard steps.
//
// The wizard is deliberately structured: most inputs are dropdowns (select /
// multi-select) so students pick from sound, named options rather than writing
// free text. A few short text fields remain for things that are inherently
// specific (the question, variable names, eligibility criteria).
//
// The questions adapt to the study being planned. A trial is asked about
// randomization and blinding, a case-control study about its controls, a
// diagnostic study about its reference standard — and nobody is asked about
// things that do not apply to their design. After the steps, the whole plan is
// sent to the AI once to review, correct, and finalize the study.

import { type DesignFamily, type DesignInfo, designInfo, designOptionGroups } from "./designs";
import type { CalcState, FeasibilityState } from "./stats";

export type FieldType = "select" | "multiselect" | "text" | "textarea";

/** The kind of research question, which decides most of what follows. */
export type QuestionKind =
  | "descriptive"
  | "association"
  | "causal"
  | "prediction"
  | "diagnostic"
  | "qualitative"
  | "synthesis";

/** What the plan says so far about the study, used to adapt the questions. */
export interface PlanContext {
  design: DesignInfo | null;
  family: DesignFamily | null;
  /**
   * Whether participants are allocated at random. The design decides, except
   * for a pilot or feasibility study, which may be randomized or not: its
   * randomization answer decides. Null until the plan says, which is the case
   * for a pilot not yet decided or a plan with no design yet.
   */
  randomized: boolean | null;
  question: QuestionKind | null;
  /** Primary outcome type as chosen ("Binary", "Continuous", …), or "". */
  outcomeType: string;
  /** Exposure / intervention type as chosen, or "". */
  exposureType: string;
  /** The study relies on data that already exist. */
  existingData: boolean;
}

/** The parts of a question that can change with the study being planned. */
export type FieldWording = Partial<Pick<FieldDef, "label" | "placeholder" | "help" | "options">>;

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  /** Options for select / multiselect fields. */
  options?: string[];
  /** The same options under headings, for long menus. */
  optionGroups?: { label: string; options: string[] }[];
  placeholder?: string;
  rows?: number;
  /** Short helper text under the label. */
  help?: string;
  /** Only asked when it applies to the study being planned. */
  showIf?: (ctx: PlanContext) => boolean;
  /** Wording that depends on the study being planned. */
  adapt?: (ctx: PlanContext) => FieldWording | null;
}

export interface StepDef {
  id: string;
  title: string;
  short: string;
  /** What the student is working on in this step. */
  blurb: string;
  fields: FieldDef[];
}

// ───────────────────────── conditions ─────────────────────────

const is = (c: PlanContext, ...families: DesignFamily[]) =>
  c.family !== null && families.includes(c.family);
const unknown = (c: PlanContext) => c.design === null;
/** The investigators give an intervention. */
const interventional = (c: PlanContext) => !!c.design?.interventional;
/** Participants are allocated at random (a pilot only once the plan says so). */
const randomized = (c: PlanContext) => c.randomized === true;

/**
 * The ways of allocating at random that the wizard offers. Minimization is one
 * of them: a trial allocated by it is reported as randomized, and its
 * allocation has to be concealed all the same.
 */
const RANDOMIZATION_METHODS = [
  "Simple randomization",
  "Block randomization (permuted blocks)",
  "Stratified block randomization",
  "Minimization",
];
/** A pilot's answer that it gives the intervention to everyone. */
const NOT_RANDOMIZED = "Not randomized (single group)";
/** Numbers are collected and analyzed (everything except purely qualitative work). */
const quantitative = (c: PlanContext) => !is(c, "qualitative");
/** People are studied directly, rather than published studies. */
const primaryStudy = (c: PlanContext) => !is(c, "review");
const asks = (c: PlanContext, ...kinds: QuestionKind[]) =>
  c.question !== null && kinds.includes(c.question);

/** Flatten grouped options, keeping the groups for the menu. */
function grouped(groups: { label: string; options: string[] }[]) {
  return { optionGroups: groups, options: groups.flatMap((g) => g.options) };
}

const DESIGN_HINTS: Record<QuestionKind, string> = {
  descriptive:
    "For a descriptive question the usual designs are a cross-sectional study (how common is it?), a cohort study (how often does it develop?) or a case series.",
  association:
    "For an association the usual designs are a cohort study, a case-control study (efficient for rare outcomes) or a cross-sectional study.",
  causal:
    "A randomized trial gives the most reliable answer to a causal question. Where randomization is not possible, consider a non-randomized controlled study, an interrupted time series, or a cohort study designed to mirror the trial you would have run.",
  prediction: "A prediction question is usually answered with a prediction model study, most often in a cohort.",
  diagnostic: "A question about how well a test performs is answered with a diagnostic accuracy study.",
  qualitative: "Questions about experiences, views and reasons call for a qualitative or mixed-methods study.",
  synthesis: "A question about what existing research shows is answered with a systematic (or scoping) review.",
};

export const STEPS: StepDef[] = [
  {
    id: "question",
    title: "Research question",
    short: "Question",
    blurb:
      "Frame a focused, answerable question. Choose the kind of question first — the building blocks below adapt to it. Keep free text to the essentials.",
    fields: [
      {
        key: "field",
        label: "Field / discipline",
        type: "select",
        options: [
          "Medicine / clinical",
          "Public health / epidemiology",
          "Psychology / behavioural",
          "Biology / life sciences",
          "Nursing / allied health",
          "Education",
          "Social sciences",
          "Engineering / physical sciences",
          "Other",
        ],
      },
      {
        key: "questionType",
        label: "Type of question",
        type: "select",
        options: [
          "Descriptive (what is happening?)",
          "Associational / correlational",
          "Causal / interventional (does X change Y?)",
          "Predictive / prognostic",
          "Diagnostic (test accuracy)",
          "Exploratory / qualitative (how or why? experiences and views)",
          "Evidence synthesis (what does existing research show?)",
        ],
        help: "This decides which designs, sample-size methods and analyses fit.",
      },
      {
        key: "population",
        label: "Population (P)",
        type: "text",
        placeholder: "e.g. adults admitted with community-acquired pneumonia",
        adapt: (c) =>
          asks(c, "synthesis")
            ? { help: "Who the studies you will include are about." }
            : null,
      },
      {
        key: "intervention",
        label: "Intervention / exposure (I)",
        type: "text",
        placeholder: "e.g. a 4-week sleep-hygiene program",
        showIf: (c) => !asks(c, "descriptive"),
        adapt: (c) => {
          switch (c.question) {
            case "association":
              return { label: "Exposure / risk factor (E)", placeholder: "e.g. regular night-shift work" };
            case "causal":
              return { label: "Intervention (I)", placeholder: "e.g. a 4-week sleep-hygiene program" };
            case "prediction":
              return {
                label: "Candidate predictors",
                placeholder: "e.g. age, respiratory rate, blood urea, confusion at admission",
              };
            case "diagnostic":
              return {
                label: "Index test (I) — the test being evaluated",
                placeholder: "e.g. point-of-care lung ultrasound",
              };
            case "qualitative":
              return {
                label: "Phenomenon of interest",
                placeholder: "e.g. the experience of starting dialysis",
              };
            default:
              return null;
          }
        },
      },
      {
        key: "comparator",
        label: "Comparator (C)",
        type: "text",
        placeholder: "e.g. no intervention / usual care",
        showIf: (c) => !asks(c, "descriptive", "prediction", "qualitative"),
        adapt: (c) => {
          switch (c.question) {
            case "association":
              return {
                label: "Comparison (C) — the unexposed or reference group",
                placeholder: "e.g. day-shift workers",
              };
            case "diagnostic":
              return {
                label: "Reference standard (C) — how the true condition is established",
                placeholder: "e.g. chest CT read by two radiologists",
              };
            default:
              return null;
          }
        },
      },
      {
        key: "outcome",
        label: "Outcome (O)",
        type: "text",
        placeholder: "e.g. death from any cause within 30 days",
        showIf: (c) => !asks(c, "qualitative"),
        adapt: (c) => {
          switch (c.question) {
            case "descriptive":
              return {
                label: "What is being measured (O)",
                placeholder: "e.g. prevalence of undiagnosed hypertension",
              };
            case "prediction":
              return { label: "Outcome to predict (O)", placeholder: "e.g. death within 30 days" };
            case "diagnostic":
              return { label: "Target condition (O)", placeholder: "e.g. pneumonia" };
            default:
              return null;
          }
        },
      },
      {
        key: "timeframe",
        label: "Time frame (T)",
        type: "text",
        placeholder: "e.g. 12 months after enrollment",
        help: "The period over which the outcome is measured, if it matters.",
        showIf: (c) => !asks(c, "qualitative", "synthesis"),
      },
      {
        key: "question",
        label: "Draft research question (one sentence)",
        type: "textarea",
        rows: 2,
        placeholder:
          "e.g. Does a 4-week sleep-hygiene program improve GPA in first-year students compared with no intervention?",
      },
      {
        key: "direction",
        label: "Hypothesis framing",
        type: "select",
        options: [
          "Superiority (expect a difference)",
          "Non-inferiority (no worse than)",
          "Equivalence (about the same)",
          "Exploratory (no specific direction)",
        ],
        help: "Superiority: show a difference. Non-inferiority: show the new option is not unacceptably worse. Equivalence: show two options differ by no more than a set margin.",
        showIf: (c) => c.question === null || asks(c, "causal", "association"),
      },
    ],
  },
  {
    id: "literature",
    title: "Literature search",
    short: "Literature",
    blurb:
      "Ground your study in what's already known. Record where you searched and add the key papers — paste links/DOIs and any abstracts or full text you want the AI to take into account when finalizing.",
    fields: [
      {
        key: "databases",
        label: "Where did you search?",
        type: "multiselect",
        options: [
          "PubMed / MEDLINE",
          "Embase",
          "Scopus",
          "Web of Science",
          "Google Scholar",
          "Cochrane Library",
          "PsycINFO",
          "CINAHL",
          "ClinicalTrials.gov / trial registries",
          "Preprint servers (bioRxiv/medRxiv)",
          "Other",
        ],
      },
      {
        key: "links",
        label: "Key papers — links / DOIs (one per line)",
        type: "textarea",
        rows: 4,
        placeholder:
          "https://doi.org/10.xxxx/xxxxx\nhttps://pubmed.ncbi.nlm.nih.gov/00000000/",
      },
      {
        key: "evidence",
        label: "Abstracts / full text (paste here)",
        type: "textarea",
        rows: 8,
        placeholder:
          "Paste the abstracts or full text of the most relevant papers. The AI uses this when reviewing and finalizing your study.",
      },
      {
        key: "gap",
        label: "What gap does your study address? (brief)",
        type: "textarea",
        rows: 2,
        placeholder: "What is still unknown or unresolved that your study tackles?",
      },
    ],
  },
  {
    id: "design",
    title: "Study design",
    short: "Design",
    blurb:
      "Choose the design that fits your question. The questions that follow — here and in the later steps — adapt to the design you pick.",
    fields: [
      {
        key: "design",
        label: "Study design",
        type: "select",
        ...grouped(designOptionGroups()),
        adapt: (c) => {
          if (c.design) {
            return { help: `${c.design.about} Reporting guideline: ${c.design.guideline}.` };
          }
          return c.question ? { help: DESIGN_HINTS[c.question] } : null;
        },
      },
      {
        key: "dataSource",
        label: "Data source",
        type: "select",
        options: [
          "Collecting new primary data",
          "Using existing / secondary data (registry, records)",
          "Both new and existing data",
        ],
        showIf: primaryStudy,
      },
      {
        key: "timeStructure",
        label: "Time structure",
        type: "select",
        options: [
          "Cross-sectional (single time point)",
          "Longitudinal — single follow-up",
          "Longitudinal — repeated measures",
        ],
        showIf: (c) => unknown(c) || (!!c.design?.individuals && !is(c, "qualitative", "caseSeries")),
      },
      {
        key: "comparatorType",
        label: "What the comparison group receives",
        type: "select",
        options: [
          "Placebo or sham",
          "Usual care / standard of care",
          "Active comparator (another treatment)",
          "No intervention or waiting list",
          "A different dose or intensity of the same intervention",
          "Historical or external controls",
          "No comparison group",
        ],
        showIf: (c) => interventional(c) && (!!c.design?.comparative || is(c, "pilot")),
      },
      {
        key: "allocationUnit",
        label: "Unit of allocation / sampling",
        type: "select",
        options: ["Individual", "Cluster / group", "Not applicable"],
        help: "Choose cluster if whole groups (clinics, schools, households) are allocated or sampled rather than individuals — it increases the sample size needed.",
        showIf: (c) =>
          unknown(c) || is(c, "parallel", "crossover", "singleArm", "beforeAfter", "cohort", "crossSectional", "pilot"),
      },
      {
        key: "randomization",
        label: "Randomization method",
        type: "select",
        options: [...RANDOMIZATION_METHODS, "Not yet decided"],
        help: "Stratifying by one or two strong predictors of the outcome (and by site) keeps the groups balanced.",
        // A pilot may be randomized or not, and this is where it says which.
        showIf: (c) => randomized(c) || is(c, "pilot"),
        adapt: (c) =>
          is(c, "pilot") ? { options: [...RANDOMIZATION_METHODS, NOT_RANDOMIZED, "Not yet decided"] } : null,
      },
      {
        key: "concealment",
        label: "Allocation concealment",
        type: "select",
        options: [
          "Central web or telephone randomization service",
          "Pharmacy-controlled allocation",
          "Sequentially numbered, sealed, opaque envelopes",
          "Not yet decided",
        ],
        help: "How the next assignment is kept hidden from the person enrolling participants. This is possible even when blinding is not.",
        showIf: randomized,
      },
      {
        key: "blinding",
        label: "Blinding",
        type: "select",
        options: [
          "Open-label (no blinding)",
          "Blinded outcome assessment only",
          "Single-blind",
          "Double-blind",
          "Not applicable",
        ],
        help: "If participants and staff cannot be blinded, a blinded outcome assessor still protects the main result.",
        showIf: (c) => unknown(c) || interventional(c),
      },
      {
        key: "controlSource",
        label: "Where the controls come from",
        type: "select",
        options: [
          "Population (community) controls",
          "Hospital or clinic controls",
          "Controls from the same cohort (nested)",
          "Friends, neighbors or relatives of cases",
          "Registry or database controls",
          "Not yet decided",
        ],
        help: "Controls should come from the same population that produced the cases — people who would have been counted as cases had they developed the outcome.",
        showIf: (c) => is(c, "caseControl"),
      },
      {
        key: "matching",
        label: "Matching",
        type: "select",
        options: [
          "No matching",
          "Frequency (group) matching",
          "Individual matching — 1 control per case",
          "Individual matching — 2 or more controls per case",
          "Propensity-score matching",
        ],
        help: "A matched design needs a matched analysis, and the matching factors can no longer be studied as risk factors.",
        showIf: (c) => is(c, "caseControl", "cohort"),
        adapt: (c) =>
          is(c, "cohort")
            ? {
                options: [
                  "No matching",
                  "Frequency (group) matching",
                  "Individual matching — 1 unexposed per exposed",
                  "Individual matching — 2 or more unexposed per exposed",
                  "Propensity-score matching",
                ],
                help: "Matching exposed and unexposed people on key characteristics balances those characteristics by design.",
              }
            : null,
      },
      {
        key: "diagnosticSampling",
        label: "How participants are recruited",
        type: "select",
        options: [
          "Consecutive or random patients suspected of the condition (one group)",
          "Separate groups with and without the condition (case-control sampling)",
          "Convenience sample",
        ],
        help: "Recruiting clear-cut cases and healthy controls separately makes a test look more accurate than it is in practice.",
        showIf: (c) => is(c, "diagnostic"),
      },
      {
        key: "verification",
        label: "Who receives the reference standard",
        type: "select",
        options: [
          "Everyone (complete verification)",
          "Only some participants (partial verification)",
          "Different reference standards for different participants",
        ],
        showIf: (c) => is(c, "diagnostic"),
      },
      {
        key: "readerBlinding",
        label: "Blinding of the readers",
        type: "select",
        options: [
          "Index test and reference standard each read without knowledge of the other",
          "Only the index test is read blind",
          "Only the reference standard is read blind",
          "Neither is read blind",
        ],
        showIf: (c) => is(c, "diagnostic", "reliability"),
        adapt: (c) =>
          is(c, "reliability")
            ? {
                label: "Independence of the raters",
                options: [
                  "Raters measure independently, blind to each other and to earlier results",
                  "Raters are aware of each other's or of earlier results",
                ],
              }
            : null,
      },
      {
        key: "predictionAim",
        label: "Aim of the prediction study",
        type: "select",
        options: [
          "Develop a new model with internal validation (bootstrap or cross-validation)",
          "Develop a new model and validate it in separate data",
          "Externally validate an existing model",
          "Update or extend an existing model",
        ],
        help: "Developing and validating a model need different sample-size calculations.",
        showIf: (c) => is(c, "prediction"),
      },
      {
        key: "seriesPoints",
        label: "Time points before and after the change",
        type: "text",
        placeholder: "e.g. 24 monthly points before and 24 after",
        help: "More points, spread evenly around the change, give more power and allow for seasonal patterns.",
        showIf: (c) => is(c, "timeSeries"),
      },
      {
        key: "reviewType",
        label: "Type of review",
        type: "select",
        options: [
          "Systematic review with meta-analysis",
          "Systematic review without meta-analysis (narrative synthesis)",
          "Scoping review",
          "Rapid review",
          "Umbrella review (review of reviews)",
          "Network meta-analysis",
          "Individual participant data meta-analysis",
        ],
        showIf: (c) => is(c, "review"),
      },
      {
        key: "searchStrategy",
        label: "Search strategy",
        type: "textarea",
        rows: 3,
        placeholder: "Databases, date limits, languages, and the main search terms for each concept.",
        showIf: (c) => is(c, "review"),
      },
      {
        key: "screening",
        label: "Screening and data extraction",
        type: "select",
        options: [
          "Two reviewers independently, disagreements resolved by a third",
          "One reviewer, with a second checking a sample",
          "One reviewer",
        ],
        showIf: (c) => is(c, "review"),
      },
      {
        key: "riskOfBias",
        label: "Risk-of-bias tool",
        type: "multiselect",
        options: [
          "RoB 2 (randomized trials)",
          "ROBINS-I (non-randomized studies of interventions)",
          "QUADAS-2 (diagnostic accuracy studies)",
          "PROBAST (prediction model studies)",
          "Another tool suited to the included designs",
          "Not applicable (scoping review)",
        ],
        showIf: (c) => is(c, "review"),
      },
      {
        key: "qualApproach",
        label: "Qualitative approach",
        type: "select",
        options: [
          "Thematic analysis",
          "Framework analysis",
          "Grounded theory",
          "Phenomenology",
          "Ethnography",
          "Content analysis",
          "Case study",
          "Not yet decided",
        ],
        showIf: (c) => is(c, "qualitative", "mixed"),
      },
      {
        key: "qualData",
        label: "How qualitative data are collected",
        type: "multiselect",
        options: [
          "Individual interviews",
          "Focus groups",
          "Observation",
          "Documents or records",
          "Open-ended survey responses",
          "Diaries, audio or photographs",
        ],
        showIf: (c) => is(c, "qualitative", "mixed"),
      },
      {
        key: "mixedDesign",
        label: "How the two components fit together",
        type: "select",
        options: [
          "Convergent — both at the same time, then compared",
          "Explanatory sequential — numbers first, then interviews to explain them",
          "Exploratory sequential — interviews first, then numbers to test what was found",
          "Embedded — one inside the other (e.g. a process evaluation within a trial)",
        ],
        showIf: (c) => is(c, "mixed"),
      },
      {
        key: "pilotAims",
        label: "What the pilot is meant to find out",
        type: "multiselect",
        options: [
          "Recruitment rate",
          "Retention / follow-up rate",
          "Adherence to the intervention",
          "Acceptability to participants and staff",
          "Completeness of outcome data",
          "Variability (SD) of the main outcome",
          "Whether randomization and blinding work in practice",
        ],
        help: "A pilot tests whether the main study can be done. It is too small to show whether the intervention works.",
        showIf: (c) => is(c, "pilot"),
      },
      {
        key: "progression",
        label: "Criteria for going on to the main study",
        type: "textarea",
        rows: 2,
        placeholder: "e.g. at least 50% of eligible patients agree to take part and at least 80% complete follow-up",
        showIf: (c) => is(c, "pilot"),
      },
      {
        key: "constraints",
        label: "Key constraints (optional)",
        type: "textarea",
        rows: 2,
        placeholder: "Feasibility, ethics, time, cost, ability to randomize…",
      },
    ],
  },
  {
    id: "participants",
    title: "Participants & setting",
    short: "Participants",
    blurb:
      "Say exactly who (or, for a review, which studies) will be included, where they come from and how they are selected. A protocol cannot be written, and feasibility cannot be judged, without this.",
    fields: [
      {
        key: "setting",
        label: "Setting",
        type: "multiselect",
        options: [
          "Hospital — inpatient",
          "Hospital — outpatient clinic",
          "Emergency department",
          "Intensive care",
          "Primary care / general practice",
          "Community / general population",
          "School or university",
          "Workplace",
          "Long-term care / nursing home",
          "Laboratory or research unit",
          "Online / remote",
          "Registry or database",
          "Other",
        ],
        showIf: primaryStudy,
      },
      {
        key: "centres",
        label: "Number of sites",
        type: "select",
        options: ["Single site", "Several sites — one country", "Several sites — international", "Not applicable"],
        showIf: primaryStudy,
      },
      {
        key: "country",
        label: "Country or region",
        type: "text",
        placeholder: "e.g. Canada; or three districts of western Kenya",
        showIf: primaryStudy,
      },
      {
        key: "inclusion",
        label: "Inclusion criteria (one per line)",
        type: "textarea",
        rows: 3,
        placeholder: "e.g. Age 18 or older\nDiagnosis confirmed by …\nAble to give informed consent",
        adapt: (c) => {
          if (is(c, "review")) {
            return {
              label: "Which studies are eligible (one criterion per line)",
              placeholder: "e.g. Randomized trials in adults with …\nComparing … with …\nReporting … at 6 months or later",
            };
          }
          if (is(c, "caseControl")) {
            return {
              label: "Who counts as a case, and other inclusion criteria (one per line)",
              help: "Give the case definition and say how cases will be found — ideally all new (incident) cases in a defined population and period.",
            };
          }
          if (is(c, "diagnostic")) {
            return {
              help: "Include the people the test is meant for: those suspected of the condition, at the point in care where the test would be used.",
            };
          }
          return null;
        },
      },
      {
        key: "controlDefinition",
        label: "Who the controls are and how they are selected",
        type: "textarea",
        rows: 2,
        placeholder: "e.g. Patients admitted to the same hospitals in the same months for conditions unrelated to the exposure",
        showIf: (c) => is(c, "caseControl"),
      },
      {
        key: "exclusion",
        label: "Exclusion criteria (one per line)",
        type: "textarea",
        rows: 3,
        placeholder: "e.g. Pregnancy\nLife expectancy under 6 months",
        help: "Every exclusion makes recruitment harder and the results apply to fewer people. Keep only those needed for safety or for the question.",
        adapt: (c) =>
          is(c, "review")
            ? { placeholder: "e.g. Conference abstracts without full data\nStudies in children", help: undefined }
            : null,
      },
      {
        key: "sampling",
        label: "How participants are selected",
        type: "select",
        options: [
          "All consecutive eligible people",
          "Simple random sample from a list",
          "Stratified random sample",
          "Cluster or multistage sample",
          "Everyone in the population / all available records",
          "Convenience sample (whoever is available)",
          "Purposive sample (chosen for their characteristics)",
          "Snowball / respondent-driven sampling",
          "Volunteers responding to an invitation or advert",
        ],
        help: "Consecutive or random selection protects against selection bias; convenience samples limit who the results apply to.",
        showIf: primaryStudy,
      },
      {
        key: "recruitment",
        label: "How participants are identified and approached",
        type: "textarea",
        rows: 2,
        placeholder: "e.g. Clinic lists screened weekly by the research nurse; eligible patients approached at their next visit",
        showIf: (c) => primaryStudy(c) && !c.existingData,
      },
      {
        key: "consent",
        label: "Consent",
        type: "select",
        options: [
          "Written informed consent",
          "Verbal or electronic consent",
          "Consent from a parent, guardian or legal representative",
          "Deferred consent (emergency research)",
          "Waiver of consent requested (existing data, minimal risk)",
          "Not applicable (no human participants)",
        ],
        showIf: primaryStudy,
      },
      {
        key: "ethics",
        label: "Ethics committee (IRB) approval",
        type: "select",
        options: [
          "Approved",
          "Submitted — awaiting decision",
          "Not yet submitted",
          "Confirmed as exempt / not required",
          "Not sure",
        ],
        showIf: primaryStudy,
      },
      {
        key: "registration",
        label: "Registration",
        type: "select",
        options: [
          "ClinicalTrials.gov",
          "Another trial registry (e.g. ISRCTN, EU CTIS)",
          "PROSPERO (systematic reviews)",
          "Open Science Framework (OSF)",
          "Planned — not yet registered",
          "Not planned",
        ],
        help: "Register a trial before the first participant is enrolled, and a review before screening starts.",
      },
    ],
  },
  {
    id: "definitions",
    title: "Variables & definitions",
    short: "Variables",
    blurb:
      "Define your key variables and — crucially — their types, because the variable type drives both sample size and the right statistical test.",
    fields: [
      {
        key: "exposureName",
        label: "Exposure / intervention name",
        type: "text",
        placeholder: "e.g. sleep-hygiene program",
        showIf: (c) => quantitative(c) && !is(c, "caseSeries"),
        adapt: (c) => {
          if (is(c, "diagnostic")) return { label: "Index test", placeholder: "e.g. point-of-care lung ultrasound" };
          if (is(c, "prediction")) {
            return {
              label: "Candidate predictors",
              placeholder: "e.g. age, sex, systolic blood pressure, creatinine",
              help: "Choose predictors from existing knowledge, before looking at the data. Each category beyond the first and each non-linear term counts as an extra parameter.",
            };
          }
          if (is(c, "reliability")) return { label: "Measurement or rating being assessed", placeholder: "e.g. Modified Rankin Scale scored from a video" };
          if (interventional(c)) return { label: "Intervention", placeholder: "e.g. structured exercise program" };
          if (is(c, "timeSeries")) {
            return {
              label: "Intervention or policy change being evaluated",
              placeholder: "e.g. smoke-free legislation introduced in March 2024",
            };
          }
          if (c.design && !is(c, "review")) return { label: "Exposure", placeholder: "e.g. regular night-shift work" };
          return null;
        },
      },
      {
        key: "interventionDetails",
        label: "Intervention details",
        type: "textarea",
        rows: 2,
        placeholder: "Dose or content, how often, for how long, who delivers it and where.",
        help: "Enough detail for someone else to deliver it the same way.",
        showIf: interventional,
      },
      {
        key: "exposureType",
        label: "Exposure / intervention type",
        type: "select",
        options: [
          "Binary (two levels)",
          "Categorical (>2 levels)",
          "Ordinal",
          "Continuous",
          "Count",
          "Not applicable",
        ],
        help: "Two groups (treated vs control, exposed vs unexposed) is binary. Three or more groups is categorical.",
        showIf: (c) => quantitative(c) && !is(c, "caseSeries", "diagnostic", "prediction", "reliability", "review"),
      },
      {
        key: "exposureMeasurement",
        label: "How the exposure is measured",
        type: "select",
        options: [
          "Medical or administrative records",
          "Questionnaire or interview (self-report)",
          "Laboratory test / biomarker",
          "Direct measurement or examination",
          "Prescription or dispensing data",
          "Environmental or geographic data",
          "Other",
        ],
        showIf: (c) => is(c, "cohort", "caseControl", "crossSectional", "selfControlled", "ecological"),
        adapt: (c) =>
          is(c, "caseControl")
            ? { help: "Measure exposure in the same way for cases and controls, ideally from records made before the outcome." }
            : null,
      },
      {
        key: "referenceStandard",
        label: "Reference standard",
        type: "text",
        placeholder: "e.g. chest CT read by two radiologists",
        help: "The best available way of establishing whether the target condition is really present.",
        showIf: (c) => is(c, "diagnostic"),
      },
      {
        key: "threshold",
        label: "What counts as a positive test",
        type: "text",
        placeholder: "e.g. three or more B-lines in two or more zones",
        help: "Fix the cut-off before the data are collected. A cut-off chosen afterwards makes the test look better than it is.",
        showIf: (c) => is(c, "diagnostic"),
      },
      {
        key: "primaryOutcomeName",
        label: "Primary outcome name",
        type: "text",
        placeholder: "e.g. death from any cause within 30 days",
        showIf: quantitative,
        adapt: (c) => {
          if (is(c, "diagnostic")) return { label: "Target condition", placeholder: "e.g. pneumonia" };
          if (is(c, "prediction")) return { label: "Outcome to predict", placeholder: "e.g. death within 30 days" };
          if (is(c, "pilot")) {
            return {
              label: "Main feasibility outcome",
              placeholder: "e.g. proportion of eligible patients who agree to take part",
            };
          }
          if (is(c, "review")) return { help: "The main outcome the review will bring together across studies." };
          return { help: "Choose one primary outcome. The sample size is calculated for it." };
        },
      },
      {
        key: "primaryOutcomeType",
        label: "Primary outcome type",
        type: "select",
        options: [
          "Continuous",
          "Binary",
          "Categorical",
          "Ordinal",
          "Count / rate",
          "Time-to-event (survival)",
        ],
        help: "Continuous: a measurement (blood pressure). Binary: yes/no (died, cured). Count: number of events per person (exacerbations per year). Time-to-event: how long until something happens.",
        showIf: (c) => quantitative(c) && !is(c, "diagnostic"),
      },
      {
        key: "measurement",
        label: "How the primary outcome is measured",
        type: "select",
        options: [
          "Validated instrument / scale",
          "Lab value / biomarker",
          "Clinical assessment / exam",
          "Self-report questionnaire",
          "Administrative / registry data",
          "Direct physical measurement",
          "Observation / coding",
          "Other",
        ],
        showIf: (c) => quantitative(c) && !is(c, "review", "diagnostic"),
      },
      {
        key: "outcomeTiming",
        label: "When the primary outcome is measured",
        type: "text",
        placeholder: "e.g. 12 weeks after randomization",
        showIf: (c) =>
          interventional(c) || is(c, "cohort", "prediction", "selfControlled", "timeSeries", "reliability"),
        adapt: (c) =>
          is(c, "reliability")
            ? { label: "Interval between repeated measurements", placeholder: "e.g. two ratings one week apart" }
            : null,
      },
      {
        key: "harms",
        label: "Harms / adverse events",
        type: "textarea",
        rows: 2,
        placeholder: "Which adverse events will be recorded, how and for how long.",
        showIf: interventional,
      },
      {
        key: "confounders",
        label: "Main confounders to account for",
        type: "multiselect",
        options: [
          "Age",
          "Sex / gender",
          "Socioeconomic status",
          "Baseline value of the outcome",
          "Comorbidities / health status",
          "Disease severity",
          "Concurrent treatments",
          "Lifestyle (diet, exercise, smoking)",
          "Site / cluster",
          "Time / season",
          "None anticipated",
        ],
        showIf: (c) => quantitative(c) && !is(c, "diagnostic", "prediction", "reliability", "review", "caseSeries"),
        adapt: (c) =>
          randomized(c)
            ? {
                label: "Baseline factors to stratify randomization by or adjust for",
                help: "Randomization balances these on average. Adjusting for a few strong predictors of the outcome, chosen in advance, sharpens the comparison.",
              }
            : null,
      },
      {
        key: "topics",
        label: "Topics the interviews or focus groups will cover",
        type: "textarea",
        rows: 3,
        placeholder: "The main areas of the topic guide.",
        showIf: (c) => is(c, "qualitative", "mixed"),
      },
      {
        key: "otherVariables",
        label: "Secondary outcomes (optional)",
        type: "textarea",
        rows: 2,
        placeholder: "List any secondary outcomes and their types.",
        showIf: quantitative,
      },
    ],
  },
  {
    id: "sampleSize",
    title: "Sample size & feasibility",
    short: "Sample size",
    blurb:
      "Work out how many participants you need in each group, then check whether you can realistically get them. The calculator suggests a method for your design and writes the justification for your protocol.",
    fields: [
      {
        key: "effectBasis",
        label: "Where the assumed effect size comes from",
        type: "select",
        options: [
          "Pilot / preliminary data",
          "Published literature",
          "Minimal clinically important difference (MCID)",
          "Conventional small/medium/large (Cohen)",
          "Expert opinion / best guess",
          "Not applicable (no formal calculation)",
        ],
        help: "The smallest difference that would matter to patients or to practice is the strongest basis. Effects taken from small published studies are usually too optimistic.",
      },
      {
        key: "targetN",
        label: "Final target sample size",
        type: "textarea",
        rows: 2,
        placeholder: "e.g. 450 in total: 225 per group, allowing for 15% dropout",
      },
      {
        key: "assumptions",
        label: "Assumptions & justification (brief)",
        type: "textarea",
        rows: 2,
        placeholder: "Where the effect size, variability and dropout figures come from.",
      },
    ],
  },
  {
    id: "analysis",
    title: "Statistical methods",
    short: "Analysis",
    blurb:
      "Pre-specify how you will analyze the primary outcome. The right method follows from your design and variable types — pick from the menus.",
    fields: [
      {
        key: "primaryTest",
        label: "Primary analysis / test",
        type: "select",
        ...grouped([
          {
            label: "Comparing groups — continuous outcome",
            options: [
              "Independent-samples t-test",
              "Analysis of covariance (ANCOVA, adjusting for baseline)",
              "One-way ANOVA",
              "Mann–Whitney U / Wilcoxon",
              "Kruskal–Wallis test",
              "Linear regression",
            ],
          },
          {
            label: "Comparing groups — yes/no or categorical outcome",
            options: [
              "Chi-square test",
              "Fisher's exact test",
              "Logistic regression",
              "Log-binomial / modified Poisson regression (risk ratios)",
              "Conditional logistic regression (matched data)",
            ],
          },
          {
            label: "Paired, repeated or clustered measurements",
            options: [
              "Paired t-test",
              "Wilcoxon signed-rank test",
              "McNemar's test",
              "Repeated-measures ANOVA",
              "Mixed-effects model",
              "Generalized estimating equations (GEE)",
            ],
          },
          {
            label: "Counts, rates and time to event",
            options: [
              "Poisson / negative binomial regression",
              "Kaplan–Meier / log-rank",
              "Cox proportional-hazards regression",
              "Competing-risks analysis",
            ],
          },
          {
            label: "Description, association, agreement and accuracy",
            options: [
              "Descriptive statistics with confidence intervals",
              "Correlation (Pearson / Spearman)",
              "Sensitivity, specificity and ROC analysis",
              "Agreement: kappa, intraclass correlation or Bland–Altman",
              "Prediction model with internal validation",
            ],
          },
          {
            label: "Time series, reviews and qualitative work",
            options: [
              "Segmented regression (interrupted time series)",
              "Self-controlled case series (conditional Poisson regression)",
              "Meta-analysis (random-effects)",
              "Narrative synthesis (no meta-analysis)",
              "Thematic / qualitative analysis",
            ],
          },
        ]),
      },
      {
        key: "effectMeasure",
        label: "How the main result will be reported",
        type: "select",
        options: [
          "Mean difference",
          "Standardized mean difference",
          "Risk difference",
          "Risk ratio (relative risk)",
          "Odds ratio",
          "Hazard ratio",
          "Rate ratio",
          "Proportion or prevalence with a confidence interval",
          "Mean with a confidence interval",
          "Sensitivity and specificity",
          "Discrimination and calibration (prediction model)",
          "Correlation coefficient",
          "Agreement (kappa / intraclass correlation)",
          "Not applicable",
        ],
        help: "Report the size of the effect with its confidence interval, not only a p-value.",
        showIf: quantitative,
      },
      {
        key: "analysisPopulation",
        label: "Who is included in the main analysis",
        type: "select",
        options: [
          "Intention-to-treat (everyone, as randomized)",
          "Modified intention-to-treat",
          "Per-protocol",
          "Both intention-to-treat and per-protocol",
          "As treated",
        ],
        help: "Intention-to-treat is the standard for superiority trials. In non-inferiority and equivalence trials it can hide a real difference, so both analyses are usually reported.",
        showIf: (c) => interventional(c) && !is(c, "singleArm", "beforeAfter"),
      },
      {
        key: "adjustment",
        label: "Confounder handling",
        type: "select",
        options: [
          "Unadjusted (simple comparison)",
          "Adjustment for stratification factors and baseline value (trials)",
          "Multivariable regression adjustment",
          "Stratified analysis",
          "Propensity-score methods",
          "Inverse probability weighting",
          "Matching",
          "Not applicable",
        ],
        showIf: (c) => quantitative(c) && !is(c, "review", "diagnostic", "reliability", "caseSeries"),
        adapt: (c) => (randomized(c) ? { label: "Covariate adjustment" } : null),
      },
      {
        key: "clustering",
        label: "How clustering is handled",
        type: "select",
        options: [
          "Mixed-effects model with a random effect for cluster",
          "Generalized estimating equations (GEE)",
          "Cluster-level summary analysis",
          "Robust (sandwich) standard errors",
        ],
        help: "Analyzing a cluster trial as if individuals had been randomized gives confidence intervals that are too narrow.",
        showIf: (c) => is(c, "cluster", "steppedWedge"),
      },
      {
        key: "missingData",
        label: "Missing-data strategy",
        type: "select",
        options: [
          "Complete-case analysis",
          "Multiple imputation",
          "Mixed model (uses all available data)",
          "Last observation carried forward",
          "Not anticipated",
        ],
        showIf: (c) => quantitative(c) && !is(c, "review"),
      },
      {
        key: "multiplicity",
        label: "Multiple-comparisons control",
        type: "select",
        options: [
          "Single primary outcome — none needed",
          "Bonferroni",
          "Holm",
          "Benjamini–Hochberg (FDR)",
          "Hierarchical / gatekeeping",
          "None planned",
        ],
        showIf: (c) => quantitative(c) && !is(c, "review"),
      },
      {
        key: "interim",
        label: "Interim analyses",
        type: "select",
        options: [
          "None planned",
          "Safety monitoring only (data monitoring committee)",
          "One or more interim analyses with a pre-specified stopping rule",
          "Adaptive design with pre-specified adaptations",
        ],
        help: "Looking at the main result early without a stopping rule inflates the chance of a false-positive finding.",
        showIf: (c) => interventional(c) && !is(c, "pilot", "beforeAfter"),
      },
      {
        key: "synthesis",
        label: "Review: heterogeneity and certainty",
        type: "multiselect",
        options: [
          "Heterogeneity statistics (I², prediction interval)",
          "Subgroup analysis or meta-regression",
          "Funnel plot / small-study effects",
          "Sensitivity analysis excluding studies at high risk of bias",
          "Certainty of evidence rated with GRADE",
        ],
        showIf: (c) => is(c, "review"),
      },
      {
        key: "subgroups",
        label: "Pre-specified subgroup analyses (optional)",
        type: "text",
        placeholder: "e.g. by sex; by baseline severity",
        help: "Keep these few and name them now. Subgroup findings are exploratory unless the study was sized for them.",
        showIf: (c) => quantitative(c) && !is(c, "review", "caseSeries"),
      },
      {
        key: "software",
        label: "Analysis software",
        type: "select",
        options: [
          "R",
          "Python",
          "SPSS",
          "Stata",
          "SAS",
          "GraphPad Prism",
          "JASP / jamovi",
          "Excel",
          "RevMan (meta-analysis)",
          "NVivo / ATLAS.ti / MAXQDA (qualitative)",
          "Other",
        ],
      },
      {
        key: "analysisNotes",
        label: "Assumption checks & sensitivity analyses (optional)",
        type: "textarea",
        rows: 2,
        placeholder: "How you'll check assumptions and test robustness.",
      },
    ],
  },
];

// Step shown after the content steps: the AI review / finalization.
export const REVIEW_STEP = {
  id: "review",
  title: "Review & finalize",
  short: "Finalize",
  blurb:
    "Submit your plan. SciPlan sends every selected option and note to the AI, which reviews the choices, corrects anything inconsistent, and returns a finalized study with a summary.",
};

export type FieldValue = string | string[];

/** Whether an answer read from an uploaded paper was stated there, or proposed because it was silent. */
export type AnswerBasis = "paper" | "suggested";

/** One number the sample-size calculator was given from an uploaded paper. */
export interface PaperCalcItem {
  key: string;
  /** An input of the calculation itself, or one of the study settings. */
  scope: "input" | "setting";
  label: string;
  /** The value as it was put into the calculator. */
  value: string;
  /** The value as a reader would write it: "30%", "0.75", "Two-sided". */
  shown: string;
  /** Where the paper gives it, in the AI's words. */
  from: string;
}

/** The calculator inputs taken from an uploaded paper that have not been checked yet. */
export interface PaperCalcNote {
  /** The calculation they belong to. */
  method: string;
  items: PaperCalcItem[];
  /** The paper they were found in, as a short citation. */
  source?: string;
}

export type FinalizeStatus = "idle" | "processing" | "done" | "error";

/**
 * A question the student added themselves. Custom questions live alongside the
 * built-in ones in a step and are stored with the plan, so the wizard is a
 * starting point rather than a fixed form.
 */
export interface CustomFieldDef {
  key: string; // always prefixed "custom:" so it can't collide with a built-in
  label: string;
  type: "text" | "textarea";
}

export type PlanData = {
  title: string;
  // stepId -> fieldKey -> value (string or, for multiselect, string[])
  answers: Record<string, Record<string, FieldValue>>;
  // stepId -> keys of questions the student removed from their plan. Removed
  // questions keep their answers (so restoring is lossless) but are excluded
  // from progress and from everything sent to the AI.
  removed?: Record<string, string[]>;
  // Ids of whole sections the student chose to skip.
  skippedSteps?: string[];
  // stepId -> questions the student added themselves.
  customFields?: Record<string, CustomFieldDef[]>;
  // A plan started from an uploaded paper: the paper, the answers taken from
  // it that the student has not yet checked ("<stepId>:<fieldKey>"), and the
  // numbers it gave the sample-size calculator.
  paperSource?: string;
  paperMarks?: Record<string, AnswerBasis>;
  paperCalc?: PaperCalcNote;
  // The sample-size calculation and the feasibility check, as typed.
  calc?: CalcState;
  feasibility?: FeasibilityState;
  // The AI-finalized study + summary, produced in the background at review.
  summary?: string;
  finalizedAt?: string;
  // Fingerprint of the plan the review was written from (see planText.ts).
  reviewOf?: string;
  // Tracks the background finalization job.
  finalizeStatus?: FinalizeStatus;
  finalizeError?: string;
  finalizeStartedAt?: string;
  // The full study protocol, generated on request after the AI review.
  protocol?: string;
  protocolAt?: string;
  // Fingerprint of the plan and review the protocol was written from.
  protocolOf?: string;
  protocolStatus?: FinalizeStatus;
  protocolError?: string;
  protocolStartedAt?: string;
};

/**
 * The parts of a plan that only the server writes: the AI's output and the
 * state of the background jobs that produce it. A save from the browser never
 * changes these.
 */
export const SERVER_OWNED_KEYS = [
  "summary",
  "finalizedAt",
  "reviewOf",
  "finalizeStatus",
  "finalizeError",
  "finalizeStartedAt",
  "protocol",
  "protocolAt",
  "protocolOf",
  "protocolStatus",
  "protocolError",
  "protocolStartedAt",
] as const satisfies readonly (keyof PlanData)[];

export function emptyPlan(): PlanData {
  return { title: "Untitled research plan", answers: {} };
}

/**
 * Read a plan out of the database's JSON column, which Prisma types loosely.
 * Guarantees the fields the rest of the app assumes are present.
 */
export function asPlanData(value: unknown): PlanData {
  const v = (value && typeof value === "object" ? value : {}) as Partial<PlanData>;
  const plan = { ...emptyPlan(), ...v };
  if (!plan.answers || typeof plan.answers !== "object") plan.answers = {};
  if (typeof plan.title !== "string") plan.title = emptyPlan().title;
  // What reading a paper leaves in a plan is shown as text throughout the
  // wizard. Anything else stored under these names is dropped, so that it
  // cannot keep the plan from opening.
  if (plan.paperSource !== undefined) {
    if (typeof plan.paperSource === "string") plan.paperSource = plan.paperSource.slice(0, MAX_SOURCE_CHARS);
    else delete plan.paperSource;
  }
  if (plan.paperMarks !== undefined) plan.paperMarks = asPaperMarks(plan.paperMarks);
  if (plan.paperCalc !== undefined) {
    const note = asPaperCalcNote(plan.paperCalc);
    if (note) plan.paperCalc = note;
    else delete plan.paperCalc;
  }
  return plan;
}

/** The longest citation of a paper that is kept, in characters. */
export const MAX_SOURCE_CHARS = 600;

/** Marks as they are safe to use: answers by "<stepId>:<fieldKey>", each from the paper or suggested. */
function asPaperMarks(value: unknown): Record<string, AnswerBasis> {
  const out: Record<string, AnswerBasis> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [token, basis] of Object.entries(value).slice(0, 2000)) {
    if (basis === "paper" || basis === "suggested") out[token] = basis;
  }
  return out;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** The list of a paper's numbers as it is safe to store and to show: plain strings, bounded. */
export function asPaperCalcItems(items: unknown): PaperCalcItem[] {
  if (!Array.isArray(items)) return [];
  return items
    .filter((i) => i && typeof i === "object" && typeof i.key === "string" && typeof i.value === "string")
    .slice(0, 40)
    .map((i) => ({
      key: text(i.key, 40),
      scope: i.scope === "setting" ? "setting" : "input",
      label: text(i.label, 160),
      value: text(i.value, 80),
      shown: text(i.shown, 160),
      from: text(i.from, 240),
    }));
}

/** The note of a paper's numbers in the calculator as it is safe to use, or null if it holds none. */
export function asPaperCalcNote(value: unknown): PaperCalcNote | null {
  if (!value || typeof value !== "object") return null;
  const v = value as { method?: unknown; items?: unknown; source?: unknown };
  const items = asPaperCalcItems(v.items);
  if (typeof v.method !== "string" || !items.length) return null;
  const source = text(v.source, MAX_SOURCE_CHARS);
  return { method: v.method.slice(0, 40), items, ...(source ? { source } : {}) };
}

/** Is this whole section skipped? */
export function isStepSkipped(data: PlanData, stepId: string): boolean {
  return (data.skippedSteps ?? []).includes(stepId);
}

/** Is this individual question removed from the plan? */
export function isFieldRemoved(
  data: PlanData,
  stepId: string,
  key: string,
): boolean {
  return (data.removed?.[stepId] ?? []).includes(key);
}

/** One answer that is part of the plan (not removed, not in a skipped section). */
function planAnswer(data: PlanData, stepId: string, key: string): string {
  if (isStepSkipped(data, stepId) || isFieldRemoved(data, stepId, key)) return "";
  const v = data.answers?.[stepId]?.[key];
  return typeof v === "string" ? v.trim() : "";
}

function questionKind(answer: string): QuestionKind | null {
  if (answer.startsWith("Descriptive")) return "descriptive";
  if (answer.startsWith("Associational")) return "association";
  if (answer.startsWith("Causal")) return "causal";
  if (answer.startsWith("Predictive")) return "prediction";
  if (answer.startsWith("Diagnostic")) return "diagnostic";
  if (answer.startsWith("Exploratory")) return "qualitative";
  if (answer.startsWith("Evidence synthesis")) return "synthesis";
  return null;
}

/** Whether participants are allocated at random, as PlanContext.randomized describes. */
function allocatedAtRandom(data: PlanData, design: DesignInfo | null): boolean | null {
  if (!design) return null;
  if (design.family !== "pilot") return design.randomized;
  const answer = planAnswer(data, "design", "randomization");
  if (RANDOMIZATION_METHODS.includes(answer)) return true;
  return answer === NOT_RANDOMIZED ? false : null;
}

/** What the plan says so far about the kind of study being planned. */
export function planContext(data: PlanData): PlanContext {
  const design = designInfo(planAnswer(data, "design", "design"));
  const source = planAnswer(data, "design", "dataSource");
  return {
    design,
    family: design?.family ?? null,
    randomized: allocatedAtRandom(data, design),
    question: questionKind(planAnswer(data, "question", "questionType")),
    outcomeType: planAnswer(data, "definitions", "primaryOutcomeType"),
    exposureType: planAnswer(data, "definitions", "exposureType"),
    existingData:
      source.startsWith("Using existing") || design?.label === "Cohort study — retrospective",
  };
}

/** A built-in question with its wording adapted to the study, or null if it does not apply. */
function resolveField(f: FieldDef, ctx: PlanContext): FieldDef | null {
  if (f.showIf && !f.showIf(ctx)) return null;
  const wording = f.adapt?.(ctx);
  return wording ? { ...f, ...wording } : f;
}

/**
 * Every question in a step that applies to this study — built-in plus custom —
 * including the ones the student removed.
 */
export function allFields(data: PlanData, step: StepDef): FieldDef[] {
  const ctx = planContext(data);
  const builtIn = step.fields
    .map((f) => resolveField(f, ctx))
    .filter((f): f is FieldDef => f !== null);
  const custom = (data.customFields?.[step.id] ?? []).map(
    (c): FieldDef => ({ key: c.key, label: c.label, type: c.type, rows: 3 }),
  );
  return [...builtIn, ...custom];
}

/** The questions actually in play: applicable, not removed, in a section that isn't skipped. */
export function visibleFields(data: PlanData, step: StepDef): FieldDef[] {
  const removed = data.removed?.[step.id] ?? [];
  return allFields(data, step).filter((f) => !removed.includes(f.key));
}

/** The sections the student is actually filling in. */
export function activeSteps(data: PlanData): StepDef[] {
  return STEPS.filter((s) => !isStepSkipped(data, s.id));
}

/** Look up one question by key, including custom ones. */
export function findField(
  data: PlanData,
  stepId: string,
  key: string,
): FieldDef | undefined {
  const step = STEPS.find((s) => s.id === stepId);
  if (!step) return undefined;
  return allFields(data, step).find((f) => f.key === key);
}

export function hasValue(v: FieldValue | undefined): boolean {
  return Array.isArray(v) ? v.length > 0 : !!(v ?? "").trim();
}

/** How many questions of a step are filled in (used for progress indicators). */
export function stepProgress(
  data: PlanData,
  step: StepDef,
): { filled: number; total: number } {
  const answers = data.answers[step.id] || {};
  const fields = visibleFields(data, step);
  let filled = 0;
  for (const f of fields) if (hasValue(answers[f.key])) filled++;
  return { filled, total: fields.length };
}

/** Overall completion across every section the student hasn't skipped. */
export function planProgress(data: PlanData): {
  filled: number;
  total: number;
  pct: number;
} {
  let filled = 0;
  let total = 0;
  for (const s of activeSteps(data)) {
    const p = stepProgress(data, s);
    filled += p.filled;
    total += p.total;
  }
  return { filled, total, pct: total ? Math.round((filled / total) * 100) : 0 };
}
