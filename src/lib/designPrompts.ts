// What the AI is told about the particular kind of study it is reviewing or
// writing up: the checks a reviewer should run for that design, and the
// sections its protocol should have.
//
// The section lists follow the structure of the reporting guideline for each
// kind of study (SPIRIT for trials, STROBE for observational studies, STARD
// for diagnostic accuracy, TRIPOD for prediction models, PRISMA-P for reviews,
// COREQ / SRQR for qualitative work).

import { type ProtocolKind, withArticle } from "./designs";
import { type PlanContext, type PlanData, planContext } from "./steps";

interface Section {
  title: string;
  covers: string;
}

const BACKGROUND: Section = {
  title: "Background and rationale",
  covers:
    "What is known, what the gap is, and why this study is warranted. Ground this in the literature the student supplied; if none was supplied, say plainly that the background must be completed with references before submission.",
};

const DATA_MANAGEMENT: Section = {
  title: "Data management and confidentiality",
  covers:
    "What data are collected and how, where they are stored and how they are protected, identifiers and pseudonymization, retention, and who has access.",
};

const LIMITATIONS: Section = {
  title: "Limitations",
  covers: "The main threats to validity for this design and how the study reduces each of them.",
};

const TIMELINE: Section = {
  title: "Timeline and feasibility",
  covers:
    "Indicative phases from approval to reporting. Report the feasibility check as given in the plan: the recruitment rate or records expected against the number needed, and what will be done if recruitment falls short.",
};

const OUTSTANDING: Section = {
  title: "Outstanding items before submission",
  covers:
    "A checklist of everything that must still be decided, measured, or obtained. Be specific and honest: this is the section the supervisor will read first.",
};

const OUTLINES: Record<ProtocolKind | "generic", Section[]> = {
  trial: [
    {
      title: "Protocol summary",
      covers:
        "Title naming the design, registration status, population, intervention and comparator, primary outcome and its time point, target sample size, and planned duration.",
    },
    BACKGROUND,
    {
      title: "Objectives and hypotheses",
      covers:
        "Primary and secondary objectives, and the hypotheses in testable form. State whether the trial tests superiority, non-inferiority or equivalence, and for the last two give the margin and why it was chosen.",
    },
    {
      title: "Trial design",
      covers:
        "Type of trial, allocation ratio, unit of randomization, setting and number of sites, and duration. Include the features particular to this design (clusters, crossover periods and washout, steps, or feasibility objectives).",
    },
    {
      title: "Participants",
      covers:
        "Explicit inclusion and exclusion lists (for participants and, where relevant, for clusters or sites), how participants are identified and approached, and the consent process.",
    },
    {
      title: "Interventions and comparator",
      covers:
        "Each intervention in enough detail to be repeated: content or dose, schedule, duration, who delivers it. What the comparison group receives, permitted and prohibited concomitant care, how adherence is supported and measured, and criteria for stopping the intervention.",
    },
    {
      title: "Outcomes",
      covers:
        "The primary outcome with exactly what is measured, how, by whom and when; secondary outcomes; and which harms are recorded and how.",
    },
    {
      title: "Sample size",
      covers:
        "The calculator's sample-size justification as given in the plan: effect to detect and its source, variability or baseline risk, significance level, power, allocation ratio, allowance for dropout and for clustering, the number per group and in total.",
    },
    {
      title: "Randomization, allocation concealment and blinding",
      covers:
        "How the sequence is generated (and stratified), how the next assignment is kept hidden from those enrolling participants, who is blinded and how, and when unblinding is allowed. For a non-randomized design, say how participants come to be in each group and what that implies.",
    },
    {
      title: "Data collection and follow-up",
      covers:
        "The schedule of enrollment, interventions and assessments as a dated list, who collects the data, and what is done to keep participants in the study.",
    },
    {
      title: "Statistical analysis plan",
      covers:
        "Analysis population, primary analysis and effect measure with confidence interval, covariate adjustment, handling of clustering or repeated measures, missing data, multiplicity, pre-specified subgroup and sensitivity analyses, interim analyses and stopping rules, and software.",
    },
    {
      title: "Safety monitoring and oversight",
      covers:
        "How adverse events are collected, assessed and reported, whether there is a data monitoring committee, and who oversees the trial.",
    },
    DATA_MANAGEMENT,
    {
      title: "Ethics and dissemination",
      covers:
        "Ethics approval and its status, consent and withdrawal, risks and benefits to participants, trial registration, and how and where results will be reported.",
    },
    LIMITATIONS,
    TIMELINE,
    OUTSTANDING,
  ],
  observational: [
    {
      title: "Protocol summary",
      covers:
        "Title naming the design, the population, the exposure and comparison, the primary outcome, the study size, and the data source.",
    },
    BACKGROUND,
    {
      title: "Objectives",
      covers: "Primary and secondary objectives and any pre-specified hypotheses.",
    },
    {
      title: "Study design",
      covers: "The design and why it suits the question, including why a randomized trial is not being done if the question is causal.",
    },
    {
      title: "Setting and data sources",
      covers:
        "Where and when: locations, the periods of recruitment, exposure, follow-up and data collection, and for existing data the source, who it covers and how complete and accurate it is.",
    },
    {
      title: "Participants",
      covers:
        "Eligibility criteria and how participants are selected. For a cohort: how exposed and unexposed people are identified and followed up. For a case-control study: the case definition, how cases are found, where controls come from and why they represent the population that produced the cases, and any matching. For a cross-sectional study: the sampling frame and sampling method.",
    },
    {
      title: "Variables and measurement",
      covers:
        "The exposure, the outcome, confounders and effect modifiers: a precise definition of each, how and when it is measured, and whether measurement is the same in the groups compared.",
    },
    {
      title: "Bias",
      covers:
        "Each likely source of bias for this design — selection, measurement or recall, confounding, loss to follow-up, time-related bias — and what is done about it.",
    },
    {
      title: "Study size",
      covers:
        "The calculator's sample-size justification as given in the plan, including the ratio of the groups. For existing data, the number of records available and what that number can detect.",
    },
    {
      title: "Statistical analysis plan",
      covers:
        "Descriptive analysis, the primary analysis and effect measure with confidence interval, how confounding is controlled, handling of matching or clustering, missing data, loss to follow-up, subgroup and sensitivity analyses, and software.",
    },
    DATA_MANAGEMENT,
    {
      title: "Ethical considerations",
      covers: "Approvals required, consent or the grounds for a waiver, risks to participants and confidentiality.",
    },
    LIMITATIONS,
    TIMELINE,
    OUTSTANDING,
  ],
  diagnostic: [
    {
      title: "Protocol summary",
      covers:
        "Title naming the study as one of diagnostic accuracy (or of reliability and agreement), the index test, the reference standard, the target condition, the people tested, and the sample size.",
    },
    {
      title: "Background and rationale",
      covers:
        "What is known, the intended use and clinical role of the test (replacement, triage or add-on), and why the study is needed. Ground this in the literature supplied; if none was, say that references must be added.",
    },
    { title: "Objectives", covers: "The accuracy or agreement measures to be estimated, and any hypotheses about them." },
    {
      title: "Study design",
      covers:
        "Whether data collection is planned before the tests are done, and whether one group of people suspected of the condition is studied or separate groups with and without it.",
    },
    {
      title: "Participants",
      covers:
        "Eligibility criteria, where and when participants are identified, and whether they form a consecutive, random or convenience series.",
    },
    {
      title: "Test methods",
      covers:
        "The index test and the reference standard in enough detail to be repeated, why that reference standard was chosen, the positivity cut-offs fixed in advance, who reads each test and what they know when they do, and the time allowed between the two tests.",
    },
    {
      title: "Sample size",
      covers:
        "The calculator's justification as given in the plan: expected sensitivity and specificity, the precision wanted, the expected prevalence, and the resulting numbers with and without the condition.",
    },
    {
      title: "Statistical analysis plan",
      covers:
        "How accuracy or agreement is estimated with confidence intervals, how indeterminate and missing results are handled, any analysis of variability between subgroups or readers, and software.",
    },
    DATA_MANAGEMENT,
    {
      title: "Ethical considerations",
      covers: "Approvals required, consent, the burden and risk of the tests, and how results are fed back to participants and their clinicians.",
    },
    LIMITATIONS,
    TIMELINE,
    OUTSTANDING,
  ],
  prediction: [
    {
      title: "Protocol summary",
      covers:
        "Title naming the study as development or validation of a prediction model, the target population, the outcome, the predictors, and the sample size.",
    },
    {
      title: "Background and rationale",
      covers:
        "The clinical decision the model is meant to support, who would use it and when, existing models and why another is needed. Ground this in the literature supplied; if none was, say that references must be added.",
    },
    { title: "Objectives", covers: "Whether the study develops a model, validates one, or both." },
    {
      title: "Source of data",
      covers: "The design and data source, the setting, and the dates of recruitment and follow-up.",
    },
    { title: "Participants", covers: "Eligibility criteria and any treatments received that could affect the outcome." },
    {
      title: "Outcome",
      covers: "The outcome to be predicted, how and when it is assessed, and whether those assessing it know the predictors.",
    },
    {
      title: "Predictors",
      covers:
        "Every candidate predictor with its definition and time of measurement, why each was chosen, and how continuous predictors are handled.",
    },
    {
      title: "Sample size",
      covers:
        "The calculator's justification as given in the plan: the number of candidate predictor parameters, the outcome frequency, the anticipated model fit, and the resulting participants and events.",
    },
    { title: "Missing data", covers: "How much is expected and how it is handled." },
    {
      title: "Statistical analysis plan",
      covers:
        "The type of model, how predictors are selected, internal validation and adjustment for optimism, the measures of calibration, discrimination and clinical usefulness, how the model will be presented, and software.",
    },
    DATA_MANAGEMENT,
    { title: "Ethical considerations", covers: "Approvals required, consent or the grounds for a waiver, and confidentiality." },
    LIMITATIONS,
    TIMELINE,
    OUTSTANDING,
  ],
  review: [
    {
      title: "Protocol summary",
      covers: "Title identifying the document as the protocol of a systematic (or scoping) review, the review question, and registration status.",
    },
    {
      title: "Rationale",
      covers: "What is known, existing reviews, and why this review is needed. Ground this in the literature supplied; if none was, say that references must be added.",
    },
    {
      title: "Objectives",
      covers: "The review question stated in terms of participants, interventions or exposures, comparators and outcomes.",
    },
    {
      title: "Eligibility criteria",
      covers: "Study designs, participants, interventions or exposures, comparators, outcomes, settings, time frame, language and publication status.",
    },
    {
      title: "Information sources",
      covers: "Databases with planned dates of coverage, trial registers, reference lists, grey literature and contact with authors.",
    },
    {
      title: "Search strategy",
      covers: "A draft search for at least one database, with the terms for each concept and any limits, so that it can be repeated.",
    },
    {
      title: "Study selection and data extraction",
      covers: "Who screens and extracts, whether independently and in duplicate, how disagreements are resolved, the tools used, and the data items collected.",
    },
    { title: "Outcomes and prioritization", covers: "The main and additional outcomes, with the reason for the order of priority." },
    {
      title: "Risk of bias in individual studies",
      covers: "The tool used for each type of included study, at outcome or study level, and how the assessments feed into the synthesis.",
    },
    {
      title: "Data synthesis",
      covers:
        "When results will and will not be combined, the effect measures and method of combining them, how heterogeneity is explored, subgroup and sensitivity analyses, small-study effects, and how certainty in the evidence is rated. No sample-size calculation applies.",
    },
    LIMITATIONS,
    { title: "Timeline", covers: "Indicative phases from registration to reporting." },
    OUTSTANDING,
  ],
  qualitative: [
    {
      title: "Protocol summary",
      covers: "Title naming the approach, the phenomenon studied, the participants and setting, and the planned sample.",
    },
    BACKGROUND,
    { title: "Aim and research questions", covers: "What the study sets out to understand." },
    {
      title: "Approach and rationale",
      covers: "The qualitative approach and the thinking behind it, and why it suits the question.",
    },
    {
      title: "Research team and reflexivity",
      covers: "Who collects and analyzes the data, their training and relationship to participants, and how their influence on the findings is examined.",
    },
    {
      title: "Setting, participants and sampling",
      covers:
        "The setting, who is eligible, the sampling strategy and why, how people are approached, the planned range of sample size, and how it will be judged that enough data have been collected. No power calculation applies.",
    },
    {
      title: "Data collection",
      covers: "Methods, the topic guide and how it was developed, who conducts the sessions and where, recording, field notes and duration.",
    },
    {
      title: "Data analysis",
      covers: "How data are transcribed and coded, how themes are derived, software, and the steps taken to make the analysis trustworthy.",
    },
    DATA_MANAGEMENT,
    {
      title: "Ethical considerations",
      covers: "Approvals required, consent, the risk of identifying people in small samples, and what is done if a participant becomes distressed.",
    },
    LIMITATIONS,
    { title: "Timeline", covers: "Indicative phases from approval to reporting." },
    OUTSTANDING,
  ],
  mixed: [
    {
      title: "Protocol summary",
      covers: "Title naming the study as mixed methods, the question, the two components, and the planned samples.",
    },
    BACKGROUND,
    { title: "Aims", covers: "The overall aim and the aim of each component." },
    {
      title: "Mixed-methods design and rationale",
      covers: "Why both kinds of data are needed, the order and priority of the components, and the points at which they are brought together.",
    },
    {
      title: "Quantitative component",
      covers:
        "Design, participants, variables and their measurement, the calculator's sample-size justification as given in the plan, and the analysis.",
    },
    {
      title: "Qualitative component",
      covers: "Approach, sampling and how it relates to the quantitative sample, data collection, and analysis.",
    },
    { title: "Integration", covers: "How and when the findings of the two components are combined and how disagreement between them is handled." },
    DATA_MANAGEMENT,
    { title: "Ethical considerations", covers: "Approvals required, consent for each component, and confidentiality." },
    LIMITATIONS,
    TIMELINE,
    OUTSTANDING,
  ],
  generic: [
    {
      title: "Protocol summary",
      covers: "Title, short study description, design in one line, primary outcome, target sample size, and planned analysis.",
    },
    BACKGROUND,
    {
      title: "Objectives and hypotheses",
      covers: "Primary objective, secondary objectives, and the hypotheses in testable form.",
    },
    {
      title: "Study design",
      covers: "Design, setting, time structure, allocation and blinding where applicable, and the planned duration.",
    },
    {
      title: "Participants",
      covers: "Eligibility criteria as explicit inclusion and exclusion lists, recruitment strategy, and consent process.",
    },
    {
      title: "Variables and measurement",
      covers:
        "Exposure or intervention, primary outcome, secondary outcomes, and confounders — each with its type and how and when it will be measured.",
    },
    {
      title: "Sample size",
      covers: "The calculator's sample-size justification as given in the plan, with its assumptions and their sources.",
    },
    {
      title: "Statistical analysis plan",
      covers:
        "Primary analysis, handling of confounders, missing data, multiplicity, planned sensitivity and subgroup analyses, assumption checks, and the software to be used.",
    },
    DATA_MANAGEMENT,
    {
      title: "Ethical considerations",
      covers: "Approvals required, risks and burdens to participants, benefits, consent and withdrawal, and how confidentiality is maintained.",
    },
    LIMITATIONS,
    TIMELINE,
    OUTSTANDING,
  ],
};

const CHECKS: Record<ProtocolKind | "generic", string[]> = {
  trial: [
    "Is the method of randomization (and any stratification) stated, and is the next assignment concealed from the people enrolling participants?",
    "Is the level of blinding realistic for this intervention, and is the outcome assessed blind where participants and staff cannot be?",
    "Is the comparison group appropriate and ethically justified, especially if it is placebo or no treatment?",
    "Is there one primary outcome that matters to patients or to practice, with a defined time point?",
    "Does the analysis population fit the hypothesis: intention-to-treat for superiority; both intention-to-treat and per-protocol, with a justified margin, for non-inferiority or equivalence?",
    "Are harms monitored, and is registration before the first participant and ethics approval in hand or planned?",
  ],
  observational: [
    "Could confounding explain the result? Are the confounders listed the right ones — causes of both exposure and outcome, not consequences of the exposure?",
    "Could the way people are selected, or lost to follow-up, differ between the groups compared?",
    "Is exposure measured in the same way in everyone, and before the outcome occurred? Is recall or misclassification a problem?",
    "Is any conclusion about cause and effect proportionate to what this design can show?",
    "If existing records are used: are the exposure and outcome recorded accurately and completely enough, and is the number of usable records sufficient?",
  ],
  diagnostic: [
    "Are the participants the people the test is meant for — a consecutive or random series of people suspected of the condition, in the setting where the test would be used? (Comparing clear-cut cases with healthy controls overstates accuracy.)",
    "Is the reference standard good enough to classify the condition, and does everyone receive the same one?",
    "Are the index test and the reference standard each read without knowledge of the other, and is the positivity cut-off fixed in advance?",
    "Is the interval between the two tests short enough that the condition cannot have changed?",
    "Is the sample size based on the precision of sensitivity and specificity, with a realistic prevalence?",
  ],
  prediction: [
    "Is it clear who the model is for, at what moment the prediction is made, and are all predictors available at that moment?",
    "Is the outcome defined and assessed without knowledge of the predictors?",
    "Is the sample large enough for the number of candidate predictor parameters, counting every category and non-linear term?",
    "Are predictors chosen from existing knowledge rather than by significance testing in the data, and are continuous predictors kept continuous?",
    "Is internal validation by bootstrapping or cross-validation rather than a single random split, with both calibration and discrimination reported?",
    "If an existing model is being validated, has a separate sample-size calculation for validation been done?",
  ],
  review: [
    "Is the question framed in terms of participants, interventions or exposures, comparators and outcomes, with explicit eligibility criteria?",
    "Does the search cover at least two databases plus trial registers or other sources, and is it described fully enough to be repeated?",
    "Are screening, data extraction and risk-of-bias assessment done by two reviewers independently?",
    "Does the risk-of-bias tool match the designs of the studies that will be included?",
    "Does the synthesis plan say when results will not be combined, how heterogeneity is handled, and how certainty in the evidence is rated?",
    "Is the review registered before screening starts?",
  ],
  qualitative: [
    "Does the qualitative approach fit the question being asked?",
    "Is the sampling strategy purposive and justified, and is there a stated basis for judging that enough data have been collected?",
    "Do the methods of data collection suit the topic and the participants?",
    "Is the researchers' own influence on the data considered?",
    "Is the analysis method specified, with steps to make it trustworthy?",
    "Can participants be kept unidentifiable in a small sample?",
  ],
  mixed: [
    "Is it clear why both quantitative and qualitative data are needed?",
    "Does each component meet the standards of its own design — including a sample-size justification for the quantitative part and a sampling rationale for the qualitative part?",
    "Is it stated how and when the two components are brought together, and how their samples relate?",
  ],
  generic: [
    "No study design was chosen. Say which design best fits the question, and review the plan against the standards for that design.",
  ],
};

/** Extra points for particular designs within a kind. */
function designSpecificChecks(c: PlanContext): string[] {
  switch (c.family) {
    case "cluster":
    case "steppedWedge":
      return [
        "Is clustering allowed for in both the sample size (cluster size and intracluster correlation) and the analysis? Are there enough clusters per group for the analysis to be reliable?",
        ...(c.family === "steppedWedge"
          ? ["Is the stepped-wedge design justified over a parallel cluster trial, and does the analysis allow for trends over calendar time?"]
          : []),
      ];
    case "crossover":
      return ["Is the condition stable and the treatment effect short-lived enough for a crossover, is the washout long enough, and is the analysis a paired one?"];
    case "singleArm":
    case "beforeAfter":
      return ["With no concurrent control group, is the benchmark or baseline a fair comparison, and is the conclusion worded accordingly?"];
    case "pilot":
      return ["Are the objectives about feasibility — with criteria for proceeding to the main study — rather than about whether the intervention works?"];
    case "timeSeries":
      return ["Are there enough time points before and after the change, is the expected form of the effect stated in advance, and are seasonality, autocorrelation and other simultaneous changes dealt with?"];
    case "caseControl":
      return ["Do the controls come from the population that produced the cases, are the cases newly diagnosed, and if the design is matched, is the analysis matched too?"];
    case "cohort":
      return ["Does follow-up start at a clearly defined moment for everyone, so that no period in which the outcome could not occur is counted as exposed time?"];
    case "crossSectional":
      return ["Is the sampling frame representative, is non-response anticipated, and is it acknowledged that exposure and outcome are measured at the same time?"];
    case "selfControlled":
      return ["Is the exposure transient and the outcome abrupt, and are the risk and control periods defined in advance?"];
    case "ecological":
      return ["Is it acknowledged that an association between groups may not hold for individuals?"];
    case "reliability":
      return ["Are the raters and the people measured typical of those the measurement will be used with, and are ratings made independently?"];
    default:
      return [];
  }
}

function describeDesign(c: PlanContext): string {
  if (!c.design) return "No study design was chosen in the plan.";
  return `This is ${withArticle(c.design.noun)}. Reporting guideline: ${c.design.guideline}.`;
}

/** The design-specific checklist appended to the review request. */
export function reviewChecklist(data: PlanData): string {
  const c = planContext(data);
  const kind = c.design?.protocol ?? "generic";
  const checks = [...CHECKS[kind], ...designSpecificChecks(c)];
  return [
    describeDesign(c),
    "Checklist for this design — work through each point and report anything that fails it:",
    ...checks.map((q) => `- ${q}`),
  ].join("\n");
}

/** The section outline the protocol must follow for this plan's design. */
export function protocolOutline(data: PlanData): string {
  const c = planContext(data);
  const kind = c.design?.protocol ?? "generic";
  const sections = OUTLINES[kind];
  return [
    describeDesign(c),
    "Write the protocol with exactly these sections, in this order:",
    "",
    ...sections.map((s, i) => `## ${i + 1}. ${s.title}\n${s.covers}`),
  ].join("\n");
}

/** The section titles of the protocol for this plan's design, in order. */
export function protocolSectionTitles(data: PlanData): string[] {
  const kind = planContext(data).design?.protocol ?? "generic";
  return OUTLINES[kind].map((s, i) => `${i + 1}. ${s.title}`);
}
