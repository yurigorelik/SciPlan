// The calculator against sample-size statements in published papers.
//
// Each case takes the inputs a paper reports (found through PubMed, read in the
// PubMed Central full text) and checks what SciPlan returns for them. Where the
// paper's number differs, the reason is a different — and named — variant of
// the method, and the test pins both numbers so the difference stays explained.
//
// Papers usually allow for dropout by multiplying (n × 1.10); SciPlan divides
// (n ÷ 0.90), which is what "10% of those recruited are lost" means. The numbers
// compared here are therefore the ones before that allowance, unless stated.

import assert from "node:assert/strict";
import { test } from "node:test";

import { type CalcSuccess, COMMON_DEFAULTS, calculate } from "./calculator";
import type { Hypothesis, MethodId, Values } from "./methods";

interface PublishedCase {
  /** First author, journal and year. */
  source: string;
  doi: string;
  /** What the paper reports, in its own numbers. */
  published: string;
  method: MethodId;
  hypothesis?: Hypothesis;
  inputs: Values;
  common?: Values;
  check: (out: CalcSuccess) => void;
  /** Why SciPlan's number differs from the paper's, when it does. */
  differs?: string;
}

const analysed = (out: CalcSuccess) => out.groups.map((g) => g.analysed);
const recruit = (out: CalcSuccess) => out.groups.map((g) => g.recruit);
const derived = (out: CalcSuccess, label: string) => out.derived.find((d) => d.label === label)?.value;

const CASES: PublishedCase[] = [
  // ── Randomized trials, continuous outcome ────────────────────────────────
  {
    source: "Sagui et al., BMC Complement Med Ther 2025",
    doi: "10.1186/s12906-025-05068-6",
    published: "difference 3 migraine days, SD 5, 80% power, two-sided 5%: 45 per group, 50 after 10% dropout",
    method: "twoMeans",
    inputs: { diff: "3", sd: "5" },
    common: { dropout: "10" },
    check: (out) => {
      assert.deepEqual(analysed(out), [45, 45]);
      assert.deepEqual(recruit(out), [50, 50]);
    },
  },
  {
    source: "Unnikrishnan et al., Front Med 2026",
    doi: "10.3389/fmed.2026.1785264",
    published: "difference 4 points, SD 4.3, 90% power: about 26 per group, 31 after 15% attrition",
    method: "twoMeans",
    inputs: { diff: "4", sd: "4.3" },
    common: { power: "90", dropout: "15" },
    check: (out) => {
      assert.deepEqual(analysed(out), [26, 26]);
      assert.deepEqual(recruit(out), [31, 31]);
    },
  },
  // ── Randomized trials, binary outcome ────────────────────────────────────
  {
    source: "Li et al., BMJ Open 2025",
    doi: "10.1136/bmjopen-2024-091299",
    published: "70% vs 88%, one-sided 2.5%, 80% power: 80 per group, about 100 after 20% dropout",
    method: "twoProportions",
    inputs: { pRef: "70", effectAs: "percent", pIdx: "88" },
    common: { sides: "1", alpha: "0.025", dropout: "20" },
    check: (out) => {
      assert.deepEqual(analysed(out), [80, 80]);
      assert.deepEqual(recruit(out), [100, 100]);
    },
  },
  {
    source: "Bai et al., BMJ Open 2026",
    doi: "10.1136/bmjopen-2025-110759",
    published: "30% vs 15%, 80% power, two-sided 5%: 236 in total (PASS)",
    method: "twoProportions",
    inputs: { pRef: "30", effectAs: "percent", pIdx: "15" },
    check: (out) => assert.deepEqual(analysed(out), [121, 121]),
    differs:
      "The paper's 118 per group is the z test with unpooled variance; SciPlan uses the pooled-variance form of the chi-squared test (121 per group), which is what most textbooks and Stata's default give.",
  },
  // ── Time to event ────────────────────────────────────────────────────────
  {
    source: "McMurray et al. (DAPA-HF design), Eur J Heart Fail 2019",
    doi: "10.1002/ejhf.1432",
    published: "hazard ratio 0.80, one-sided 2.5%, 90% power: 844 primary endpoint events",
    method: "timeToEvent",
    inputs: { hr: "0.8", eventInput: "percent", pEventRef: "20" },
    common: { sides: "1", alpha: "0.025", power: "90" },
    check: (out) => assert.equal(out.events, 845),
    differs: "Schoenfeld's formula gives 844.1 events; SciPlan rounds up to 845, the paper rounds to 844.",
  },
  {
    source: "Heerspink et al. (DAPA-CKD protocol), Nephrol Dial Transplant 2020",
    doi: "10.1093/ndt/gfz290",
    published: "22% relative risk reduction, two-sided 5%, 90% power: 681 patients with a primary event",
    method: "timeToEvent",
    inputs: { hr: "0.78", eventInput: "percent", pEventRef: "20" },
    common: { power: "90" },
    check: (out) => assert.equal(out.events, 681),
  },
  // ── Non-inferiority ──────────────────────────────────────────────────────
  {
    source: "Endo et al. (RETHINK protocol), BMJ Open 2023",
    doi: "10.1136/bmjopen-2022-068220",
    published: "margin 0.6, SD 2, no true difference, one-sided 2.5%, 80% power: 176 per group",
    method: "twoMeans",
    hypothesis: "noninferiority",
    inputs: { margin: "0.6", trueDiff: "0", sd: "2" },
    common: { sides: "1", alpha: "0.025" },
    check: (out) => assert.deepEqual(analysed(out), [176, 176]),
  },
  {
    source: "Jiang et al., BMJ Open 2023",
    doi: "10.1136/bmjopen-2022-070321",
    published: "92% in both arms, margin 10 percentage points, one-sided 2.5%, 80% power: 116 per group",
    method: "twoProportions",
    hypothesis: "noninferiority",
    inputs: { pRef: "92", effectAs: "percent", pIdx: "92", margin: "10", outcomeIs: "good" },
    common: { sides: "1", alpha: "0.025" },
    check: (out) => assert.deepEqual(analysed(out), [116, 116]),
  },
  // ── Cluster randomized trials ────────────────────────────────────────────
  {
    source: "Abdel-Qader et al., Pharmacy 2026 — before clustering",
    doi: "10.3390/pharmacy14030077",
    published: "10% vs 26%, 80% power, two-sided 5%: about 90 per arm if individually randomized",
    method: "twoProportions",
    inputs: { pRef: "10", effectAs: "percent", pIdx: "26" },
    check: (out) => assert.deepEqual(analysed(out), [90, 90]),
  },
  {
    source: "Abdel-Qader et al., Pharmacy 2026 — clusters of 20, ICC 0.015",
    doi: "10.3390/pharmacy14030077",
    published: "design effect 1.285: about 116 per arm",
    method: "twoProportions",
    inputs: { pRef: "10", effectAs: "percent", pIdx: "26" },
    common: { cluster: "yes", clusterSize: "20", icc: "0.015" },
    check: (out) => {
      assert.equal(derived(out, "Design effect"), "1.29");
      // 116 per arm needs 6 whole clusters of 20.
      assert.deepEqual(out.groups.map((g) => g.clusters), [6, 6]);
      assert.deepEqual(analysed(out), [120, 120]);
    },
    differs: "SciPlan rounds up to whole clusters: 116 per arm becomes 6 clusters of 20, i.e. 120.",
  },
  {
    source: "Coteur et al. (Big Bird protocol), BMJ Open 2020",
    doi: "10.1136/bmjopen-2019-033688",
    published:
      "15% vs 25%, 80% power, continuity-corrected: 297 per group including 10% dropout (270 before); design effect 1.99 with 10 per cluster and ICC 0.11",
    method: "twoProportions",
    inputs: { pRef: "15", effectAs: "percent", pIdx: "25", continuity: "yes" },
    common: { cluster: "yes", clusterSize: "10", icc: "0.11" },
    check: (out) => {
      assert.equal(derived(out, "Design effect"), "1.99");
      // 270 × 1.99 = 537.3 per arm, i.e. 54 clusters of 10.
      assert.deepEqual(out.groups.map((g) => g.clusters), [54, 54]);
      assert.deepEqual(analysed(out), [540, 540]);
    },
  },
  // ── Crossover and paired designs ─────────────────────────────────────────
  {
    source: "Timmesfeld et al., Trials 2025",
    doi: "10.1186/s13063-025-09007-1",
    published: "one-sided one-sample t test, distance from the margin 0.55, SD 4, 2.5%, 80% power: 418, 440 after 5% dropout",
    method: "pairedMeans",
    inputs: { diff: "0.55", sdInput: "sdDiff", sdDiff: "4" },
    common: { sides: "1", alpha: "0.025", dropout: "5" },
    check: (out) => {
      assert.equal(out.totalAnalysed, 418);
      assert.equal(out.totalRecruit, 440);
    },
  },
  {
    source: "Cai et al., Ann Med 2026",
    doi: "10.1080/07853890.2026.2735790",
    published: "paired difference 10, SD of differences 9.8, 90% power: 14 participants (7 per sequence)",
    method: "pairedMeans",
    inputs: { diff: "10", sdInput: "sdDiff", sdDiff: "9.8" },
    common: { power: "90" },
    check: (out) => assert.equal(out.totalAnalysed, 13),
    differs: "The paired t test needs 13; the paper reports 14 so that the two sequences are balanced (7 + 7).",
  },
  {
    source: "Najm et al., BMC Musculoskelet Disord 2004",
    doi: "10.1186/1471-2474-5-6",
    published: "difference 10, SD of within-patient differences 27.5, 80% power, two-sided 5%: 60 patients",
    method: "pairedMeans",
    inputs: { diff: "10", sdInput: "sdDiff", sdDiff: "27.5" },
    check: (out) => assert.equal(out.totalAnalysed, 62),
    differs:
      "The paper's 60 is the normal approximation (7.85 × 27.5² ÷ 10² = 59.4); SciPlan uses the t distribution the analysis will use, which needs 62.",
  },
  // ── Cohort studies ───────────────────────────────────────────────────────
  {
    source: "Gurmassa et al., J Trop Med 2026",
    doi: "10.1155/jotm/9138685",
    published: "18.5% in exposed vs 6.9% in unexposed, 80% power, 1:1 (Epi Info): 145 per group",
    method: "twoProportions",
    inputs: { pRef: "6.9", effectAs: "percent", pIdx: "18.5", continuity: "yes" },
    check: (out) => assert.deepEqual(analysed(out), [145, 145]),
  },
  {
    source: "Asiimwe et al., Health Sci Rep 2026 — cohort comparison",
    doi: "10.1002/hsr2.73385",
    published: "17% in exposed vs 5% in unexposed, 80% power, 1 exposed : 2 unexposed (OpenEpi): 222 in total",
    method: "twoProportions",
    inputs: { pRef: "5", effectAs: "percent", pIdx: "17" },
    common: { ratioIdx: "1", ratioRef: "2" },
    check: (out) => {
      assert.deepEqual(analysed(out), [74, 148]);
      assert.equal(out.totalAnalysed, 222);
    },
  },
  // ── Case-control studies ─────────────────────────────────────────────────
  {
    source: "Feleke, Ethiop J Health Sci 2017",
    doi: "10.4314/ejhs.v27i5.8",
    published:
      "50% of controls exposed, odds ratio 1.5, 85% power, 2 controls per case (Epi Info): 383 cases and 765 controls after adding 10%",
    method: "caseControl",
    inputs: { pRef: "50", or: "1.5", continuity: "yes" },
    common: { power: "85", ratioIdx: "1", ratioRef: "2" },
    // 348 × 1.10 = 383 and 696 × 1.10 = 765.6.
    check: (out) => assert.deepEqual(analysed(out), [348, 696]),
  },
  {
    source: "Aleye et al., Front Glob Womens Health 2023",
    doi: "10.3389/fgwh.2023.1278777",
    published: "69% of controls exposed, odds ratio 1.99, 80% power, 1:1 (Epi Info): 219 per group after adding 10%",
    method: "caseControl",
    inputs: { pRef: "69", or: "1.99", continuity: "yes" },
    // 199 × 1.10 = 218.9.
    check: (out) => assert.deepEqual(analysed(out), [199, 199]),
  },
  // ── Prevalence surveys ───────────────────────────────────────────────────
  {
    source: "Churko et al., Clin Ophthalmol 2023",
    doi: "10.2147/OPTH.S431436",
    published: "prevalence 24.7%, ±5 points, 95% confidence: 286; 429 with a design effect of 1.5",
    method: "estimateProportion",
    inputs: { p: "24.7", margin: "5", deff: "1.5" },
    check: (out) => {
      assert.equal(derived(out, "Simple random sample equivalent"), "286");
      assert.equal(out.totalAnalysed, 429);
    },
  },
  {
    source: "Almaw et al., PLoS One 2022",
    doi: "10.1371/journal.pone.0266477",
    published: "prevalence 50%, ±5 points, 95% confidence: 384 (422 after adding 10%)",
    method: "estimateProportion",
    inputs: { p: "50", margin: "5" },
    check: (out) => assert.equal(out.totalAnalysed, 385),
    differs: "The formula gives 384.1; SciPlan rounds up to 385 so that the stated precision is reached.",
  },
  // ── Diagnostic accuracy ──────────────────────────────────────────────────
  {
    source: "Asiimwe et al., Health Sci Rep 2026 — diagnostic accuracy",
    doi: "10.1002/hsr2.73385",
    published: "sensitivity 95%, specificity 90%, prevalence 34%, ±5 points (Buderer): 215, 239 after adding 10%",
    method: "diagnostic",
    inputs: { se: "95", sp: "90", margin: "5", prev: "34" },
    common: { dropout: "10" },
    check: (out) => {
      assert.equal(out.totalAnalysed, 215);
      assert.equal(out.totalRecruit, 239);
    },
  },
  {
    source: "Haghighi-Morad et al., Endocrinol Diabetes Metab 2026",
    doi: "10.1002/edm2.70320",
    published: "sensitivity 79%, specificity 80%, prevalence 60%, ±10 points, 90% confidence (Buderer): 75 for sensitivity, 109 for specificity",
    method: "diagnostic",
    inputs: { se: "79", sp: "80", margin: "10", prev: "60" },
    common: { conf: "90" },
    check: (out) => {
      assert.equal(out.totalAnalysed, 109);
      // 45 people with the condition are needed for sensitivity: 45 ÷ 0.60 = 75 in total.
      assert.equal(derived(out, "Needed for sensitivity"), "45 with the condition");
    },
  },
  // ── Prediction models ────────────────────────────────────────────────────
  {
    source: "Wang et al., Clin Appl Thromb Hemost 2026",
    doi: "10.1177/10760296261508954",
    published: "14 predictor parameters, Cox–Snell R² 0.15, outcome in 10% (pmsampsize): 768 patients, about 77 events",
    method: "predictionModel",
    inputs: { prev: "10", params: "14", r2Input: "known", r2: "0.15" },
    check: (out) => {
      assert.equal(out.totalAnalysed, 768);
      assert.equal(out.groups[0].analysed, 77);
    },
  },
  {
    source: "Aihaiti et al., J Multidiscip Healthc 2026",
    doi: "10.2147/JMDH.S632837",
    published: "16 predictor parameters, Cox–Snell R² 0.2605, outcome in 26.7% (pmsampsize): 469 participants, at least 126 with the outcome",
    method: "predictionModel",
    inputs: { prev: "26.7", params: "16", r2Input: "known", r2: "0.2605" },
    check: (out) => {
      assert.equal(out.totalAnalysed, 469);
      assert.equal(out.groups[0].analysed, 126);
    },
  },
  // ── Correlation and analysis of variance ─────────────────────────────────
  {
    source: "Lee et al., Life 2026",
    doi: "10.3390/life16060973",
    published: "correlation 0.493, two-sided 1%, 99% power (G*Power exact test): 85",
    method: "correlation",
    inputs: { r: "0.493" },
    common: { alpha: "0.01", power: "99" },
    check: (out) => assert.equal(out.totalAnalysed, 86),
    differs: "G*Power's exact bivariate-normal test gives 85; the Fisher z approximation used here gives 86.",
  },
  {
    source: "Takizawa et al., J Oral Facial Pain Headache 2026",
    doi: "10.22514/jofph.2026.063",
    published: "three groups, effect size f = 0.40, 80% power (G*Power): 22 per group",
    method: "anova",
    inputs: { effectInput: "f", groups: "3", f: "0.4" },
    check: (out) => assert.deepEqual(analysed(out), [22, 22, 22]),
  },
];

function run(c: PublishedCase): CalcSuccess {
  const out = calculate({
    method: c.method,
    hypothesis: c.hypothesis ?? "superiority",
    common: { ...COMMON_DEFAULTS, ...(c.common ?? {}) },
    inputs: { [c.method]: c.inputs },
  });
  assert.ok(out.ok, `${c.source}: ${out.ok ? "" : JSON.stringify(out.errors)}`);
  return out;
}

const exact = CASES.filter((c) => !c.differs);
const explained = CASES.filter((c) => c.differs);

test(`reproduces ${exact.length} published sample-size calculations exactly`, () => {
  for (const c of exact) {
    try {
      c.check(run(c));
    } catch (err) {
      throw new Error(`${c.source} (doi:${c.doi}) — published: ${c.published}\n${(err as Error).message}`);
    }
  }
});

test(`differs from ${explained.length} published calculations for a stated reason`, () => {
  for (const c of explained) {
    assert.ok(c.differs && c.differs.length > 40, c.source);
    try {
      c.check(run(c));
    } catch (err) {
      throw new Error(`${c.source} (doi:${c.doi}) — published: ${c.published}\n${(err as Error).message}`);
    }
  }
});

test("published cases cover the main clinical and epidemiological designs", () => {
  const methods = new Set(CASES.map((c) => c.method));
  for (const m of [
    "twoMeans",
    "twoProportions",
    "timeToEvent",
    "pairedMeans",
    "caseControl",
    "estimateProportion",
    "diagnostic",
    "predictionModel",
    "correlation",
    "anova",
  ] as MethodId[]) {
    assert.ok(methods.has(m), m);
  }
  assert.ok(CASES.some((c) => c.hypothesis === "noninferiority"));
  assert.ok(CASES.some((c) => c.common?.cluster === "yes"));
  for (const c of CASES) assert.match(c.doi, /^10\.\d{4,}\//, c.source);
});
