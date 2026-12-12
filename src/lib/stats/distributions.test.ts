// Checks every distribution function against SciPy reference values
// (regenerate with: python scripts/stats_reference_distributions.py).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  betaInc,
  binomTail,
  fCdf,
  fInv,
  lgamma,
  ncfCdf,
  nctCdf,
  normCdf,
  normInv,
  tCdf,
  tInv,
} from "./distributions";

const ref = JSON.parse(
  readFileSync(new URL("./__fixtures__/distributions.json", import.meta.url), "utf8"),
) as Record<string, number[][]>;

/** Largest absolute and relative error over a set of cases. */
function worst(
  name: string,
  fn: (...args: number[]) => number,
): { abs: number; rel: number; at: number[] } {
  let abs = 0;
  let rel = 0;
  let at: number[] = [];
  for (const row of ref[name]) {
    const args = row.slice(0, -1);
    const want = row[row.length - 1];
    const got = fn(...args);
    assert.ok(Number.isFinite(got), `${name}(${args}) is not finite`);
    const e = Math.abs(got - want);
    const r = want !== 0 ? e / Math.abs(want) : e;
    if (e > abs) {
      abs = e;
      at = args;
    }
    if (r > rel) rel = r;
  }
  return { abs, rel, at };
}

test("normCdf matches SciPy", () => {
  const w = worst("normCdf", normCdf);
  assert.ok(w.rel < 1e-12, `rel ${w.rel} at ${w.at}`);
});

test("normInv matches SciPy", () => {
  const w = worst("normInv", normInv);
  assert.ok(w.abs < 1e-9, `abs ${w.abs} at ${w.at}`);
});

test("lgamma matches SciPy", () => {
  const w = worst("lgamma", lgamma);
  assert.ok(w.rel < 1e-13, `rel ${w.rel} at ${w.at}`);
});

test("betaInc matches SciPy", () => {
  const w = worst("betaInc", betaInc);
  assert.ok(w.abs < 1e-10, `abs ${w.abs} at ${w.at}`);
});

test("tCdf matches SciPy", () => {
  const w = worst("tCdf", tCdf);
  assert.ok(w.abs < 1e-10, `abs ${w.abs} at ${w.at}`);
});

test("tInv matches SciPy", () => {
  const w = worst("tInv", tInv);
  assert.ok(w.rel < 1e-9, `rel ${w.rel} at ${w.at}`);
});

test("fCdf matches SciPy", () => {
  const w = worst("fCdf", fCdf);
  assert.ok(w.abs < 1e-10, `abs ${w.abs} at ${w.at}`);
});

test("fInv matches SciPy", () => {
  const w = worst("fInv", fInv);
  assert.ok(w.rel < 1e-9, `rel ${w.rel} at ${w.at}`);
});

test("ncfCdf matches SciPy", () => {
  const w = worst("ncfCdf", ncfCdf);
  assert.ok(w.abs < 1e-10, `abs ${w.abs} at ${w.at}`);
});

test("nctCdf matches SciPy where power calculations use it", () => {
  const w = worst("nctCdf", nctCdf);
  assert.ok(w.abs < 1e-9, `abs ${w.abs} at ${w.at}`);
});

test("nctCdf stays sensible for extreme arguments", () => {
  // Far outside the range any power calculation reaches (|t| up to 40,
  // noncentrality up to 50) the series underflows and a normal approximation
  // takes over, as in R. Only coarse agreement is expected there.
  const w = worst("nctCdfWide", nctCdf);
  assert.ok(w.abs < 0.05, `abs ${w.abs} at ${w.at}`);
});

test("binomTail matches SciPy", () => {
  const w = worst("binomTail", binomTail);
  assert.ok(w.abs < 1e-11, `abs ${w.abs} at ${w.at}`);
});
