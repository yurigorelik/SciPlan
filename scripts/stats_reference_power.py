"""Reference values for src/lib/stats/power.ts.

Three independent kinds of reference are used:
  * statsmodels / SciPy power functions (t-tests, ANOVA, two proportions);
  * Monte Carlo simulation of the actual statistical test (non-inferiority,
    equivalence, McNemar, log-rank, event rates), with a fixed seed;
  * brute-force exact enumeration (single-arm binomial designs).

Run:  python scripts/stats_reference_power.py
Writes src/lib/stats/__fixtures__/power.json
"""
import itertools
import json
import math
import pathlib

import numpy as np
from scipy import integrate, stats
from statsmodels.stats.power import FTestAnovaPower, TTestIndPower, TTestPower
from statsmodels.stats.proportion import power_proportions_2indep

rng = np.random.default_rng(20261212)
cases = []


def add(fn, args, want, tol, source):
    want = float(want)
    if not math.isfinite(want):
        return
    cases.append({"fn": fn, "args": [float(a) if not isinstance(a, bool) else a for a in args], "want": want, "tol": tol, "source": source})


# ── t-tests: statsmodels ────────────────────────────────────────────────
ind = TTestIndPower()
for n1, ratio, d, alpha, sides in itertools.product(
    [3, 8, 17, 64, 191, 393, 2500], [1, 0.5, 2, 3], [0.1, 0.2, 0.333, 0.5, 0.8, 1.2], [0.05, 0.01, 0.025], [1, 2]
):
    want = ind.power(effect_size=d, nobs1=n1, alpha=alpha, ratio=ratio, alternative="two-sided" if sides == 2 else "larger")
    add("powerTwoMeans", [n1, n1 * ratio, d, 1.0, alpha, sides], want, 1e-7, "statsmodels TTestIndPower")

one = TTestPower()
for n, d, alpha, sides in itertools.product([4, 10, 34, 90, 500, 4000], [0.05, 0.2, 0.5, 0.9], [0.05, 0.01], [1, 2]):
    want = one.power(effect_size=d, nobs=n, alpha=alpha, alternative="two-sided" if sides == 2 else "larger")
    add("powerOneMean", [n, d * 3.0, 3.0, alpha, sides], want, 1e-7, "statsmodels TTestPower")

# ── ANOVA and regression: statsmodels / SciPy noncentral F ──────────────
anova = FTestAnovaPower()
for n, k, f, alpha in itertools.product([5, 14, 22, 53, 200, 1000], [3, 4, 5, 8], [0.1, 0.25, 0.4], [0.05, 0.01]):
    want = anova.power(effect_size=f, nobs=n * k, alpha=alpha, k_groups=k)
    add("powerAnova", [n, k, f, alpha], want, 1e-7, "statsmodels FTestAnovaPower")

for n, tested, extra, f2, alpha in itertools.product([20, 55, 77, 120, 400, 2000], [1, 3, 8], [0, 4], [0.02, 0.15, 0.35], [0.05, 0.01]):
    total = tested + extra
    df2 = n - total - 1
    if df2 <= 0:
        continue
    want = stats.ncf.sf(stats.f.ppf(1 - alpha, tested, df2), tested, df2, f2 * n)
    add("powerRegression", [n, tested, total, f2, alpha], want, 1e-7, "SciPy noncentral F, lambda = f2*N")

# ── two proportions: statsmodels (pooled variance under H0) ─────────────
for n1, ratio, pA, pB, alpha, sides in itertools.product(
    [20, 60, 150, 400, 2000], [1, 0.5, 2, 4], [0.05, 0.2, 0.5, 0.85], [0.1, 0.3, 0.6, 0.9], [0.05, 0.01], [1, 2]
):
    if pA == pB:
        continue
    want = power_proportions_2indep(
        pA - pB, pB, n1, ratio=ratio, alpha=alpha / sides, alternative="larger" if pA > pB else "smaller", return_results=False
    )
    add("powerTwoProportions", [n1, n1 * ratio, pA, pB, alpha, sides, False], want, 1e-9, "statsmodels power_proportions_2indep")

# Fleiss continuity correction: the corrected size must reproduce the power of the uncorrected one.
for n, k, pA, pB in itertools.product([40, 150, 600], [1, 2, 0.5], [0.1, 0.4, 0.7], [0.2, 0.55, 0.9]):
    if pA == pB:
        continue
    want = power_proportions_2indep(pA - pB, pB, n, ratio=k, alpha=0.025, alternative="larger" if pA > pB else "smaller", return_results=False)
    n_cc = n / 4 * (1 + math.sqrt(1 + 2 * (k + 1) / (n * k * abs(pA - pB)))) ** 2
    add("powerTwoProportions", [n_cc, n_cc * k, pA, pB, 0.05, 2, True], want, 1e-9, "Fleiss continuity-corrected size from the uncorrected size")

# ── correlation (Fisher z) ──────────────────────────────────────────────
for n, r, alpha, sides in itertools.product([10, 29, 85, 400], [0.1, 0.3, -0.5, 0.7], [0.05, 0.01], [1, 2]):
    want = stats.norm.cdf(abs(math.atanh(r)) * math.sqrt(n - 3) - stats.norm.ppf(1 - alpha / sides))
    add("powerCorrelation", [n, r, alpha, sides], want, 1e-9, "Fisher z formula in SciPy")

# ── simulations ────────────────────────────────────────────────────────
REPS = 40000


def sim_two_means(nA, nB, mA, mB, sd):
    a = rng.normal(mA, sd, size=(REPS, nA))
    b = rng.normal(mB, sd, size=(REPS, nB))
    diff = b.mean(axis=1) - a.mean(axis=1)
    sp2 = ((nA - 1) * a.var(axis=1, ddof=1) + (nB - 1) * b.var(axis=1, ddof=1)) / (nA + nB - 2)
    se = np.sqrt(sp2 * (1 / nA + 1 / nB))
    return diff, se, nA + nB - 2


# Non-inferiority for means: H0 diff <= -margin, one-sided alpha.
for nA, nB, margin, true, sd, alpha in [(50, 50, 5, 0, 10, 0.025), (120, 60, 4, -1, 10, 0.025), (30, 30, 8, 2, 12, 0.05), (200, 200, 3, 0, 12, 0.025)]:
    diff, se, df = sim_two_means(nA, nB, 0, true, sd)
    want = np.mean((diff + margin) / se > stats.t.ppf(1 - alpha, df))
    add("powerTwoMeansNonInferiority", [nA, nB, margin + true, sd, alpha], want, 0.012, f"simulation, {REPS} trials")

# Equivalence for means (TOST).
for nA, nB, margin, true, sd, alpha in [(40, 40, 6, 0, 8, 0.05), (90, 90, 4, 1, 9, 0.05), (150, 75, 3, 0, 8, 0.025), (25, 25, 10, -2, 10, 0.05)]:
    diff, se, df = sim_two_means(nA, nB, 0, true, sd)
    crit = stats.t.ppf(1 - alpha, df)
    want = np.mean(((diff + margin) / se > crit) & ((diff - margin) / se < -crit))
    add("powerTwoMeansEquivalence", [nA, nB, margin, true, sd, alpha], want, 0.012, f"simulation, {REPS} trials")


def sim_two_props(nA, nB, pA, pB):
    a = rng.binomial(nA, pA, size=REPS) / nA
    b = rng.binomial(nB, pB, size=REPS) / nB
    se = np.sqrt(a * (1 - a) / nA + b * (1 - b) / nB)
    return b - a, np.where(se > 0, se, np.nan)


# Non-inferiority for proportions (higher is better): H0 pB - pA <= -margin.
for nA, nB, pA, pB, margin, alpha in [(300, 300, 0.8, 0.8, 0.1, 0.025), (500, 250, 0.6, 0.62, 0.1, 0.025), (150, 150, 0.9, 0.88, 0.12, 0.05)]:
    d, se = sim_two_props(nA, nB, pA, pB)
    want = np.nanmean((d + margin) / se > stats.norm.ppf(1 - alpha))
    add("powerTwoProportionsNonInferiority", [nA, nB, pA, pB, margin + (pB - pA), alpha], want, 0.02, f"simulation, {REPS} trials")

# Equivalence for proportions (TOST).
for nA, nB, pA, pB, margin, alpha in [(400, 400, 0.5, 0.5, 0.1, 0.025), (300, 300, 0.75, 0.77, 0.12, 0.05), (700, 350, 0.3, 0.3, 0.1, 0.05)]:
    d, se = sim_two_props(nA, nB, pA, pB)
    z = stats.norm.ppf(1 - alpha)
    want = np.nanmean(((d + margin) / se > z) & ((d - margin) / se < -z))
    add("powerTwoProportionsEquivalence", [nA, nB, pA, pB, margin, alpha], want, 0.02, f"simulation, {REPS} trials")

# McNemar's test (asymptotic, no continuity correction).
for n, p10, p01, alpha in [(100, 0.25, 0.10, 0.05), (250, 0.15, 0.07, 0.05), (60, 0.4, 0.15, 0.01), (500, 0.08, 0.04, 0.05)]:
    counts = rng.multinomial(n, [p10, p01, 1 - p10 - p01], size=REPS)
    b, c = counts[:, 0].astype(float), counts[:, 1].astype(float)
    with np.errstate(divide="ignore", invalid="ignore"):
        chi = np.where(b + c > 0, (b - c) ** 2 / (b + c), 0.0)
    # The formula gives the power in the hypothesised direction only.
    want = np.mean((chi > stats.chi2.ppf(1 - alpha, 1)) & (b > c))
    add("powerPairedProportions", [n, p10, p01, alpha, 2], want, 0.02, f"simulation, {REPS} trials")

# Log-rank test: exponential survival, administrative censoring at a fixed time.
def sim_logrank(nA, nB, hazA, hr, censor_time, alpha, reps=4000):
    reject = 0
    events = 0
    for _ in range(reps):
        tA = rng.exponential(1 / hazA, nA)
        tB = rng.exponential(1 / (hazA * hr), nB)
        t = np.concatenate([tA, tB])
        g = np.concatenate([np.zeros(nA), np.ones(nB)])
        e = t <= censor_time
        t = np.minimum(t, censor_time)
        events += e.sum()
        order = np.argsort(t, kind="stable")
        t, g, e = t[order], g[order], e[order]
        at_risk = np.arange(len(t), 0, -1)
        risk_b = np.cumsum(g[::-1])[::-1]
        exp_b = (risk_b / at_risk)[e]
        var = (risk_b * (at_risk - risk_b) / at_risk**2)[e]
        zstat = (g[e].sum() - exp_b.sum()) / math.sqrt(var.sum())
        if abs(zstat) > stats.norm.ppf(1 - alpha / 2):
            reject += 1
    return reject / reps, events / reps


for nA, nB, hazA, hr, censor_time in [(300, 300, 0.2, 0.7, 4.0), (500, 250, 0.1, 0.65, 6.0), (200, 200, 0.3, 1.5, 3.0)]:
    want, mean_events = sim_logrank(nA, nB, hazA, hr, censor_time, 0.05)
    add("powerLogRank", [mean_events, nA / (nA + nB), math.log(hr), 0.05, 2], want, 0.03, "simulation of the log-rank test, 4000 trials")

# Probability of an event with uniform accrual and exponential hazard: numerical integration.
for hazard, accrual, follow in [(0.1, 12, 24), (0.03, 24, 12), (0.5, 6, 6), (0.2, 0, 10)]:
    if accrual > 0:
        want = integrate.quad(lambda u: 1 - math.exp(-hazard * (follow + u)), 0, accrual)[0] / accrual
    else:
        want = 1 - math.exp(-hazard * follow)
    add("eventProbabilityExponential", [hazard, accrual, follow], want, 1e-9, "numerical integration over entry times")

# Event rates: Poisson and negative-binomial counts, Wald test on the log rate ratio.
for nA, nB, rA, rB, time, disp in [(150, 150, 1.0, 0.7, 1.0, 0.0), (300, 300, 0.4, 0.3, 2.0, 0.0), (200, 200, 1.2, 0.84, 1.0, 0.5), (400, 200, 0.8, 0.56, 1.0, 0.8)]:
    def draw(n, rate):
        mu = rate * time
        if disp > 0:
            lam = rng.gamma(1 / disp, disp * mu, size=(REPS, n))
            return rng.poisson(lam).sum(axis=1)
        return rng.poisson(mu * n, size=REPS)

    a, b = draw(nA, rA).astype(float), draw(nB, rB).astype(float)
    ok = (a > 0) & (b > 0)
    mA, mB = a / nA, b / nB
    var = (1 / np.where(ok, mA, 1) + disp) / nA + (1 / np.where(ok, mB, 1) + disp) / nB
    zstat = np.log(np.where(ok, mB, 1) / np.where(ok, mA, 1)) / np.sqrt(var)
    direction = -1 if rB < rA else 1
    want = np.mean(ok & (direction * zstat > stats.norm.ppf(0.975)))
    add("powerTwoRates", [nA, nB, rA, rB, time, disp, 0.05, 2], want, 0.02, f"simulation, {REPS} trials")

# ── exact single-arm binomial designs: brute force ─────────────────────
exact = []
for p0, p1, alpha, power in [(0.2, 0.4, 0.05, 0.8), (0.1, 0.3, 0.05, 0.9), (0.05, 0.2, 0.05, 0.8), (0.3, 0.5, 0.025, 0.9), (0.6, 0.8, 0.05, 0.8), (0.5, 0.3, 0.05, 0.8), (0.4, 0.2, 0.025, 0.9), (0.15, 0.25, 0.05, 0.8)]:
    found = None
    for n in range(1, 3000):
        if p1 > p0:
            r = next(r for r in range(0, n + 2) if stats.binom.sf(r - 1, n, p0) <= alpha)
            pw = stats.binom.sf(r - 1, n, p1)
            a = stats.binom.sf(r - 1, n, p0)
        else:
            r = max((r for r in range(-1, n + 1) if stats.binom.cdf(r, n, p0) <= alpha))
            pw = stats.binom.cdf(r, n, p1)
            a = stats.binom.cdf(r, n, p0)
        if pw >= power:
            found = {"p0": p0, "p1": p1, "alpha": alpha, "power": power, "n": n, "r": int(r), "alphaActual": float(a), "powerActual": float(pw)}
            break
    exact.append(found)

path = pathlib.Path(__file__).resolve().parent.parent / "src/lib/stats/__fixtures__/power.json"
path.write_text(json.dumps({"cases": cases, "exactBinomial": exact}, indent=0))
by_fn = {}
for c in cases:
    by_fn[c["fn"]] = by_fn.get(c["fn"], 0) + 1
print("wrote", path)
print(by_fn)
print("exact:", [(e["p0"], e["p1"], e["n"], e["r"]) for e in exact])
