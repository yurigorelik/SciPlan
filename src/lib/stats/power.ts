// Power and sample-size formulas, one small pure function per method.
//
// Sample sizes are real-valued here so that callers can search over them;
// rounding up to whole participants happens in calculator.ts. Each function
// is validated in power.test.ts against SciPy / statsmodels and against
// sample-size statements from published studies.

import {
  binomTail,
  fInv,
  ncfCdf,
  nctCdf,
  normCdf,
  normInv,
  tInv,
} from "./distributions";

export type Sides = 1 | 2;

/** Critical z value for a test at level `alpha`. */
export function zAlpha(alpha: number, sides: Sides): number {
  return normInv(1 - alpha / sides);
}

/** Power of a t-test with noncentrality `ncp` on `df` degrees of freedom. */
export function tTestPower(
  ncp: number,
  df: number,
  alpha: number,
  sides: Sides,
): number {
  if (!(df > 0) || !Number.isFinite(ncp)) return 0;
  const crit = tInv(1 - alpha / sides, df);
  const a = Math.abs(ncp);
  let power = 1 - nctCdf(crit, df, a);
  if (sides === 2) power += nctCdf(-crit, df, a);
  return Math.min(1, Math.max(0, power));
}

// ───────────────────────── continuous outcomes ─────────────────────────

/** Two independent means, two-sample t-test (superiority). */
export function powerTwoMeans(
  nA: number,
  nB: number,
  diff: number,
  sd: number,
  alpha: number,
  sides: Sides,
): number {
  const se = sd * Math.sqrt(1 / nA + 1 / nB);
  return tTestPower(diff / se, nA + nB - 2, alpha, sides);
}

/**
 * Two independent means, non-inferiority. `distance` is the gap between the
 * expected true difference and the non-inferiority margin (margin + expected
 * difference in favor of the new treatment). One-sided test at `alphaOne`.
 */
export function powerTwoMeansNonInferiority(
  nA: number,
  nB: number,
  distance: number,
  sd: number,
  alphaOne: number,
): number {
  if (!(distance > 0)) return 0;
  const se = sd * Math.sqrt(1 / nA + 1 / nB);
  const df = nA + nB - 2;
  if (!(df > 0)) return 0;
  return 1 - nctCdf(tInv(1 - alphaOne, df), df, distance / se);
}

/**
 * Two independent means, equivalence by two one-sided tests (TOST), each at
 * `alphaOne`. `trueDiff` is the expected true difference (often 0).
 */
export function powerTwoMeansEquivalence(
  nA: number,
  nB: number,
  margin: number,
  trueDiff: number,
  sd: number,
  alphaOne: number,
): number {
  const se = sd * Math.sqrt(1 / nA + 1 / nB);
  const df = nA + nB - 2;
  if (!(df > 0)) return 0;
  const crit = tInv(1 - alphaOne, df);
  const lower = 1 - nctCdf(crit, df, (trueDiff + margin) / se);
  const upper = nctCdf(-crit, df, (trueDiff - margin) / se);
  return Math.max(0, lower + upper - 1);
}

/** One-sample or paired t-test: mean (difference) `diff` with SD `sd`. */
export function powerOneMean(
  n: number,
  diff: number,
  sd: number,
  alpha: number,
  sides: Sides,
): number {
  return tTestPower((diff * Math.sqrt(n)) / sd, n - 1, alpha, sides);
}

/** One-way ANOVA with `k` equal groups of size `n` and Cohen's f. */
export function powerAnova(
  n: number,
  k: number,
  f: number,
  alpha: number,
): number {
  const total = n * k;
  const df1 = k - 1;
  const df2 = total - k;
  if (!(df2 > 0)) return 0;
  const crit = fInv(1 - alpha, df1, df2);
  return 1 - ncfCdf(crit, df1, df2, f * f * total);
}

/** Cohen's f from the expected group means and the common SD. */
export function cohenF(means: number[], sd: number): number {
  const mean = means.reduce((s, m) => s + m, 0) / means.length;
  const between = means.reduce((s, m) => s + (m - mean) ** 2, 0) / means.length;
  return Math.sqrt(between) / sd;
}

/**
 * Multiple linear regression: F test that `tested` predictors explain
 * variance, in a model with `total` predictors, effect size f²
 * (noncentrality λ = f²·N, as in G*Power).
 */
export function powerRegression(
  n: number,
  tested: number,
  total: number,
  f2: number,
  alpha: number,
): number {
  const df2 = n - total - 1;
  if (!(df2 > 0)) return 0;
  const crit = fInv(1 - alpha, tested, df2);
  return 1 - ncfCdf(crit, tested, df2, f2 * n);
}

/** Pearson correlation different from zero (Fisher z transformation). */
export function powerCorrelation(
  n: number,
  r: number,
  alpha: number,
  sides: Sides,
): number {
  if (!(n > 3)) return 0;
  return normCdf(Math.abs(Math.atanh(r)) * Math.sqrt(n - 3) - zAlpha(alpha, sides));
}

// ─────────────────────────── binary outcomes ───────────────────────────

/**
 * Two independent proportions, chi-squared / z test with the pooled variance
 * under the null hypothesis. `continuity` applies the Fleiss continuity
 * correction (appropriate when Fisher's exact test will be used).
 */
export function powerTwoProportions(
  nA: number,
  nB: number,
  pA: number,
  pB: number,
  alpha: number,
  sides: Sides,
  continuity = false,
): number {
  const delta = Math.abs(pA - pB);
  if (!(delta > 0)) return 0;
  let n = nA;
  const k = nB / nA;
  if (continuity) {
    // Invert the Fleiss correction to get the equivalent uncorrected size.
    const shrink = 1 - (k + 1) / (2 * k * n * delta);
    if (!(shrink > 0)) return 0;
    n = n * shrink * shrink;
  }
  const pBar = (pA + k * pB) / (1 + k);
  const sd0 = Math.sqrt(pBar * (1 - pBar) * (1 + 1 / k));
  const sd1 = Math.sqrt(pA * (1 - pA) + (pB * (1 - pB)) / k);
  return normCdf((delta * Math.sqrt(n) - zAlpha(alpha, sides) * sd0) / sd1);
}

/**
 * Two independent proportions, non-inferiority on the risk-difference scale.
 * `distance` = margin + expected difference in favor of the new treatment.
 */
export function powerTwoProportionsNonInferiority(
  nA: number,
  nB: number,
  pA: number,
  pB: number,
  distance: number,
  alphaOne: number,
): number {
  if (!(distance > 0)) return 0;
  const se = Math.sqrt((pA * (1 - pA)) / nA + (pB * (1 - pB)) / nB);
  return normCdf(distance / se - normInv(1 - alphaOne));
}

/** Two independent proportions, equivalence (TOST) on the risk difference. */
export function powerTwoProportionsEquivalence(
  nA: number,
  nB: number,
  pA: number,
  pB: number,
  margin: number,
  alphaOne: number,
): number {
  const se = Math.sqrt((pA * (1 - pA)) / nA + (pB * (1 - pB)) / nB);
  const z = normInv(1 - alphaOne);
  const d = pB - pA;
  return Math.max(
    0,
    normCdf((margin - d) / se - z) + normCdf((margin + d) / se - z) - 1,
  );
}

/**
 * Paired proportions, McNemar's test (Connor 1987). `p10` and `p01` are the
 * probabilities of the two kinds of discordant pair.
 */
export function powerPairedProportions(
  n: number,
  p10: number,
  p01: number,
  alpha: number,
  sides: Sides,
): number {
  const delta = Math.abs(p10 - p01);
  const disc = p10 + p01;
  if (!(delta > 0)) return 0;
  const sd1 = Math.sqrt(Math.max(disc - delta * delta, 1e-12));
  return normCdf(
    (delta * Math.sqrt(n) - zAlpha(alpha, sides) * Math.sqrt(disc)) / sd1,
  );
}

/** Discordant-pair probabilities from two marginal proportions and their correlation. */
export function discordantPairs(
  p1: number,
  p2: number,
  corr: number,
): { p10: number; p01: number } {
  let p11 = p1 * p2 + corr * Math.sqrt(p1 * (1 - p1) * p2 * (1 - p2));
  p11 = Math.min(p11, Math.min(p1, p2));
  p11 = Math.max(p11, Math.max(0, p1 + p2 - 1));
  return { p10: p1 - p11, p01: p2 - p11 };
}

/** Exposure prevalence among cases implied by an odds ratio. */
export function exposureInCases(pControls: number, oddsRatio: number): number {
  return (oddsRatio * pControls) / (1 + pControls * (oddsRatio - 1));
}

export interface ExactBinomialDesign {
  n: number;
  /** Reject the null when the number of responders is on this side of `r`. */
  direction: "atLeast" | "atMost";
  r: number;
  alpha: number;
  power: number;
}

/** Upper critical value: the smallest r with P(X >= r | p0) <= alpha. */
function upperCritical(n: number, p0: number, alpha: number): number {
  let lo = 0; // P(X >= 0) = 1 > alpha
  let hi = n + 1; // P(X >= n + 1) = 0 <= alpha
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (binomTail(mid, n, p0) <= alpha) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Exact one-sided binomial test of p = p0 against `p1`, for a fixed n. */
export function exactBinomialAt(
  n: number,
  p0: number,
  p1: number,
  alphaOne: number,
): ExactBinomialDesign {
  if (p1 >= p0) {
    const r = upperCritical(n, p0, alphaOne);
    return {
      n,
      direction: "atLeast",
      r,
      alpha: binomTail(r, n, p0),
      power: binomTail(r, n, p1),
    };
  }
  // Mirror: few responders is evidence for p1 < p0.
  const r = upperCritical(n, 1 - p0, alphaOne);
  return {
    n,
    direction: "atMost",
    r: n - r,
    alpha: binomTail(r, n, 1 - p0),
    power: binomTail(r, n, 1 - p1),
  };
}

/**
 * Single-stage exact binomial design (A'Hern 2001): the smallest n for which
 * an exact one-sided test at `alphaOne` has at least the requested power.
 */
export function exactBinomialDesign(
  p0: number,
  p1: number,
  alphaOne: number,
  power: number,
  maxN = 5000,
): ExactBinomialDesign | null {
  // Small designs are searched from n = 1. For large ones the exact answer is
  // always close to the normal approximation, so the search starts just below it.
  const approx = nOneProportionApprox(p0, p1, alphaOne, power);
  if (!(approx < maxN * 1.2)) return null;
  const start = approx > 400 ? Math.floor(0.8 * approx) : 1;
  for (let n = start; n <= maxN; n++) {
    const d = exactBinomialAt(n, p0, p1, alphaOne);
    if (d.power >= power) return d;
  }
  return null;
}

/** One proportion against a fixed value, normal approximation (large samples). */
export function nOneProportionApprox(
  p0: number,
  p1: number,
  alphaOne: number,
  power: number,
): number {
  const za = normInv(1 - alphaOne);
  const zb = normInv(power);
  const num = za * Math.sqrt(p0 * (1 - p0)) + zb * Math.sqrt(p1 * (1 - p1));
  return (num / (p1 - p0)) ** 2;
}

// ─────────────────────────── time to event ───────────────────────────

/**
 * Log-rank test (Schoenfeld 1983). `events` is the total number of events,
 * `shareA` the proportion of participants allocated to one group, and
 * `logHrDistance` the log hazard ratio to detect (for non-inferiority, the
 * distance between the log margin and the expected log hazard ratio).
 */
export function powerLogRank(
  events: number,
  shareA: number,
  logHrDistance: number,
  alpha: number,
  sides: Sides,
): number {
  if (!(events > 0)) return 0;
  return normCdf(
    Math.sqrt(events * shareA * (1 - shareA)) * Math.abs(logHrDistance) -
      zAlpha(alpha, sides),
  );
}

/** Events required for a log-rank test (Schoenfeld 1983). */
export function eventsLogRank(
  shareA: number,
  logHrDistance: number,
  alpha: number,
  sides: Sides,
  power: number,
): number {
  const z = zAlpha(alpha, sides) + normInv(power);
  return (z * z) / (shareA * (1 - shareA) * logHrDistance * logHrDistance);
}

/**
 * Probability that a participant has the event during the study, for an
 * exponential hazard, uniform recruitment over `accrual` and a further
 * `followUp` after recruitment closes (same time unit as the hazard).
 */
export function eventProbabilityExponential(
  hazard: number,
  accrual: number,
  followUp: number,
): number {
  if (!(hazard > 0)) return 0;
  if (!(accrual > 0)) return 1 - Math.exp(-hazard * followUp);
  return (
    1 -
    (Math.exp(-hazard * followUp) - Math.exp(-hazard * (accrual + followUp))) /
      (hazard * accrual)
  );
}

// ───────────────────────── event rates (counts) ─────────────────────────

/**
 * Two event rates (events per person-time), Wald test on the log rate ratio.
 * `dispersion` is the negative-binomial dispersion (0 = Poisson);
 * `time` is the average follow-up per participant.
 */
export function powerTwoRates(
  nA: number,
  nB: number,
  rateA: number,
  rateB: number,
  time: number,
  dispersion: number,
  alpha: number,
  sides: Sides,
): number {
  const logRatio = Math.abs(Math.log(rateB / rateA));
  if (!(logRatio > 0)) return 0;
  const variance =
    (1 / (rateA * time) + dispersion) / nA +
    (1 / (rateB * time) + dispersion) / nB;
  return normCdf(logRatio / Math.sqrt(variance) - zAlpha(alpha, sides));
}

// ─────────────────────────── estimation ───────────────────────────

/** Apply a finite-population correction, then a survey design effect. */
function surveyAdjust(n0: number, population: number | null, deff: number): number {
  let n = n0;
  if (population && population > 0) {
    n = (n0 * population) / (population - 1 + n0);
  }
  return n * deff;
}

/** Sample size to estimate a proportion to within ±margin. */
export function nEstimateProportion(
  p: number,
  margin: number,
  confidence: number,
  population: number | null = null,
  deff = 1,
): number {
  const z = normInv(1 - (1 - confidence) / 2);
  return surveyAdjust((z * z * p * (1 - p)) / (margin * margin), population, deff);
}

/** Half-width of the confidence interval for a proportion at sample size n. */
export function marginEstimateProportion(
  n: number,
  p: number,
  confidence: number,
  population: number | null = null,
  deff = 1,
): number {
  const z = normInv(1 - (1 - confidence) / 2);
  let variance = (p * (1 - p) * deff) / n;
  if (population && population > 1) {
    variance *= Math.max(0, (population - n / deff) / (population - 1));
  }
  return z * Math.sqrt(variance);
}

/** Sample size to estimate a mean to within ±margin. */
export function nEstimateMean(
  sd: number,
  margin: number,
  confidence: number,
  population: number | null = null,
  deff = 1,
): number {
  const z = normInv(1 - (1 - confidence) / 2);
  return surveyAdjust(((z * sd) / margin) ** 2, population, deff);
}

/** Half-width of the confidence interval for a mean at sample size n. */
export function marginEstimateMean(
  n: number,
  sd: number,
  confidence: number,
  population: number | null = null,
  deff = 1,
): number {
  const z = normInv(1 - (1 - confidence) / 2);
  let variance = (sd * sd * deff) / n;
  if (population && population > 1) {
    variance *= Math.max(0, (population - n / deff) / (population - 1));
  }
  return z * Math.sqrt(variance);
}

export interface DiagnosticSizes {
  /** Participants with the target condition needed for sensitivity. */
  withCondition: number;
  /** Participants without the target condition needed for specificity. */
  withoutCondition: number;
  /** Total to test so that both are reached, given the prevalence. */
  total: number;
  /** Which of the two drives the total. */
  drivenBy: "sensitivity" | "specificity";
}

/**
 * Diagnostic accuracy study (Buderer 1996): estimate sensitivity and
 * specificity each to within ±margin, given the prevalence of the target
 * condition among those tested.
 */
export function nDiagnosticAccuracy(
  sensitivity: number,
  specificity: number,
  margin: number,
  prevalence: number,
  confidence: number,
): DiagnosticSizes {
  const z = normInv(1 - (1 - confidence) / 2);
  const withCondition = (z * z * sensitivity * (1 - sensitivity)) / (margin * margin);
  const withoutCondition = (z * z * specificity * (1 - specificity)) / (margin * margin);
  const forSe = withCondition / prevalence;
  const forSp = withoutCondition / (1 - prevalence);
  return {
    withCondition,
    withoutCondition,
    total: Math.max(forSe, forSp),
    drivenBy: forSe >= forSp ? "sensitivity" : "specificity",
  };
}

// ─────────────────────────── prediction models ───────────────────────────

export interface PredictionModelSizes {
  /** Largest possible Cox–Snell R² for this outcome proportion. */
  maxR2: number;
  /** Cox–Snell R² used in the calculation. */
  r2: number;
  /** Criterion 1: expected shrinkage of predictor effects no worse than target. */
  nShrinkage: number;
  /** Criterion 2: small optimism in apparent model fit (Nagelkerke R² within 0.05). */
  nOptimism: number;
  /** Criterion 3: overall outcome risk estimated to within ±margin. */
  nOverallRisk: number;
  n: number;
}

/** Largest possible Cox–Snell R² for a binary outcome with this proportion. */
export function maxCoxSnellR2(prevalence: number): number {
  const lnL0 =
    prevalence * Math.log(prevalence) + (1 - prevalence) * Math.log(1 - prevalence);
  return 1 - Math.exp(2 * lnL0);
}

/**
 * Minimum sample size for developing a prediction model for a binary outcome
 * (Riley et al., Stat Med 2019; BMJ 2020). `r2` is the anticipated Cox–Snell
 * R²; when unknown, 15% of its maximum is the recommended conservative guess.
 */
export function nPredictionModelBinary(
  prevalence: number,
  parameters: number,
  r2: number | null = null,
  shrinkage = 0.9,
  margin = 0.05,
): PredictionModelSizes {
  const maxR2 = maxCoxSnellR2(prevalence);
  const r = r2 ?? 0.15 * maxR2;
  const forShrinkage = (s: number) => parameters / ((s - 1) * Math.log(1 - r / s));
  const nShrinkage = forShrinkage(shrinkage);
  const nOptimism = forShrinkage(r / (r + 0.05 * maxR2));
  const nOverallRisk = (1.96 / margin) ** 2 * prevalence * (1 - prevalence);
  return {
    maxR2,
    r2: r,
    nShrinkage,
    nOptimism,
    nOverallRisk,
    n: Math.max(nShrinkage, nOptimism, nOverallRisk),
  };
}

/** Expected shrinkage factor for a prediction model developed on n participants. */
export function expectedShrinkage(n: number, parameters: number, r2: number): number {
  // Solve n = p / ((S − 1)·ln(1 − R²/S)) for S in (R², 1).
  let lo = r2 + 1e-9;
  let hi = 1 - 1e-12;
  const need = (s: number) => parameters / ((s - 1) * Math.log(1 - r2 / s));
  if (need(lo) > n) return lo;
  for (let i = 0; i < 200; i++) {
    const mid = 0.5 * (lo + hi);
    if (need(mid) <= n) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

// ─────────────────────────── clustering ───────────────────────────

/**
 * Design effect for cluster sampling or cluster randomization:
 * 1 + ((1 + cv²)·m − 1)·ICC, where m is the mean cluster size and cv the
 * coefficient of variation of cluster size (Eldridge et al. 2006).
 */
export function designEffect(clusterSize: number, icc: number, cv = 0): number {
  return 1 + ((1 + cv * cv) * clusterSize - 1) * icc;
}
