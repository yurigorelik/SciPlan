// Checks the power formulas against independent references: statsmodels and
// SciPy, Monte Carlo simulation of the actual tests, and exact enumeration
// (regenerate with: python scripts/stats_reference_power.py).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import * as power from "./power";

interface Case {
  fn: string;
  args: (number | boolean)[];
  want: number;
  tol: number;
  source: string;
}
interface ExactCase {
  p0: number;
  p1: number;
  alpha: number;
  power: number;
  n: number;
  r: number;
  alphaActual: number;
  powerActual: number;
}

const ref = JSON.parse(
  readFileSync(new URL("./__fixtures__/power.json", import.meta.url), "utf8"),
) as { cases: Case[]; exactBinomial: ExactCase[] };

const byFn = new Map<string, Case[]>();
for (const c of ref.cases) {
  if (!byFn.has(c.fn)) byFn.set(c.fn, []);
  byFn.get(c.fn)!.push(c);
}

for (const [fn, cases] of byFn) {
  test(`${fn} matches ${cases[0].source} (${cases.length} cases)`, () => {
    const f = (power as unknown as Record<string, (...a: unknown[]) => number>)[fn];
    assert.equal(typeof f, "function", `${fn} is not exported`);
    let worst = 0;
    let at: Case | null = null;
    for (const c of cases) {
      const got = f(...c.args);
      assert.ok(Number.isFinite(got), `${fn}(${c.args}) is not finite`);
      const err = Math.abs(got - c.want);
      if (err / c.tol > worst) {
        worst = err / c.tol;
        at = c;
      }
    }
    assert.ok(
      worst <= 1,
      at ? `${fn}(${at.args}) = ${f(...at.args)}, reference ${at.want} ± ${at.tol}` : "",
    );
  });
}

test("exact single-arm binomial designs match brute-force enumeration", () => {
  for (const e of ref.exactBinomial) {
    const d = power.exactBinomialDesign(e.p0, e.p1, e.alpha, e.power);
    assert.ok(d, `no design for ${e.p0} vs ${e.p1}`);
    assert.equal(d.n, e.n, `n for ${e.p0} vs ${e.p1}`);
    assert.equal(d.r, e.r, `r for ${e.p0} vs ${e.p1}`);
    assert.ok(Math.abs(d.alpha - e.alphaActual) < 1e-10);
    assert.ok(Math.abs(d.power - e.powerActual) < 1e-10);
    assert.equal(d.direction, e.p1 > e.p0 ? "atLeast" : "atMost");
  }
});

test("A'Hern's single-stage phase II design: 12 or more responders of 35", () => {
  // A'Hern RP. Stat Med 2001;20:859-66 — p0 = 0.20, p1 = 0.40, alpha 0.05, power 0.80.
  const d = power.exactBinomialDesign(0.2, 0.4, 0.05, 0.8);
  assert.deepEqual([d?.n, d?.r], [35, 12]);
});

test("Schoenfeld events: 844 events for HR 0.80 at 90% power (DAPA-HF)", () => {
  // McMurray et al. Eur J Heart Fail 2019;21:665-75 (doi:10.1002/ejhf.1432):
  // "The trial is event-driven, with a target of 844 primary outcomes."
  // The formula gives 844.1; the trial reports the rounded figure.
  const events = power.eventsLogRank(0.5, Math.log(0.8), 0.05, 2, 0.9);
  assert.equal(Math.round(events), 844);
  assert.ok(Math.abs(power.powerLogRank(events, 0.5, Math.log(0.8), 0.05, 2) - 0.9) < 1e-12);
});

test("prediction-model sample size reproduces the pmsampsize documentation example", () => {
  // pmsampsize(type = "b", csrsquared = 0.288, parameters = 24, prevalence = 0.174)
  // (Riley et al., BMJ 2020;368:m441, doi:10.1136/bmj.m441) gives 662 participants.
  const s = power.nPredictionModelBinary(0.174, 24, 0.288);
  assert.equal(Math.ceil(s.nShrinkage), 623);
  assert.equal(Math.ceil(s.nOptimism), 662);
  assert.equal(Math.ceil(s.nOverallRisk), 221);
  assert.equal(Math.ceil(s.n), 662);
  assert.ok(Math.abs(power.expectedShrinkage(s.nShrinkage, 24, 0.288) - 0.9) < 1e-6);
});

test("survey sample sizes: the textbook 385, and its finite-population version", () => {
  assert.equal(Math.ceil(power.nEstimateProportion(0.5, 0.05, 0.95)), 385);
  // Population 2000: 384.16 × 2000 / (1999 + 384.16) = 322.4
  assert.equal(Math.ceil(power.nEstimateProportion(0.5, 0.05, 0.95, 2000)), 323);
  // The margin function inverts the size function.
  for (const [p, d, pop, deff] of [
    [0.5, 0.05, null, 1],
    [0.2, 0.03, 5000, 1.5],
    [0.08, 0.02, 800, 2],
  ] as [number, number, number | null, number][]) {
    const n = power.nEstimateProportion(p, d, 0.95, pop, deff);
    assert.ok(Math.abs(power.marginEstimateProportion(n, p, 0.95, pop, deff) - d) < 1e-10);
    const m = power.nEstimateMean(12, d * 100, 0.95, pop, deff);
    assert.ok(Math.abs(power.marginEstimateMean(m, 12, 0.95, pop, deff) - d * 100) < 1e-9);
  }
});

test("diagnostic accuracy sizes follow Buderer's formula", () => {
  // Se 0.90, Sp 0.85, ±0.05, prevalence 0.20, 95% confidence.
  const s = power.nDiagnosticAccuracy(0.9, 0.85, 0.05, 0.2, 0.95);
  assert.equal(Math.ceil(s.withCondition), 139); // 1.96² × 0.9 × 0.1 / 0.05²
  assert.equal(Math.ceil(s.withoutCondition), 196); // 1.96² × 0.85 × 0.15 / 0.05²
  assert.equal(Math.ceil(s.total), 692); // 138.3 / 0.20
  assert.equal(s.drivenBy, "sensitivity");
});

test("cluster design effect", () => {
  assert.ok(Math.abs(power.designEffect(20, 0.05) - 1.95) < 1e-12);
  assert.ok(Math.abs(power.designEffect(20, 0.05, 0.5) - (1 + (1.25 * 20 - 1) * 0.05)) < 1e-12);
  assert.equal(power.designEffect(1, 0.3), 1);
});

test("odds ratio to exposure in cases, and discordant pairs", () => {
  assert.ok(Math.abs(power.exposureInCases(0.4, 2) - 0.8 / 1.4) < 1e-12);
  const d = power.discordantPairs(0.5, 0.3, 0);
  assert.ok(Math.abs(d.p10 - 0.35) < 1e-12 && Math.abs(d.p01 - 0.15) < 1e-12);
  const bounded = power.discordantPairs(0.5, 0.3, 1);
  assert.ok(bounded.p01 >= 0 && bounded.p10 >= 0);
});
