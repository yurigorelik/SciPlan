"""Whole-calculation references for src/lib/stats/calculator.ts.

Each case is a calculator state plus the group sizes an independent
implementation arrives at: integer searches over statsmodels / SciPy power
functions, or the textbook closed-form formula evaluated directly.

Run:  python scripts/stats_reference_calculator.py
Writes src/lib/stats/__fixtures__/calculator.json
"""
import json
import math
import pathlib

from scipy import stats
from statsmodels.stats.power import FTestAnovaPower, TTestIndPower, TTestPower
from statsmodels.stats.proportion import power_proportions_2indep

cases = []
z = stats.norm.ppf


def ceil(x):
    return int(math.ceil(x - 1e-9))


def inflate(n, dropout):
    return ceil(n / (1 - dropout)) if dropout > 0 else n


def shares(a, b):
    m = min(a, b)
    return a / m, b / m


def search(reaches):
    """Smallest integer u >= 2 with reaches(u)."""
    lo, hi = 1, 2
    while not reaches(hi):
        lo, hi = hi, hi * 2
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if reaches(mid):
            hi = mid
        else:
            lo = mid
    return hi


def common(alpha=0.05, power=80, sides=2, dropout=0, ratio=(1, 1), **extra):
    c = {"alpha": str(alpha), "power": str(power), "sides": str(sides), "dropout": str(dropout), "ratioIdx": str(ratio[0]), "ratioRef": str(ratio[1])}
    c.update({k: str(v) for k, v in extra.items()})
    return c


def add(name, method, inputs, com, analysed, hypothesis="superiority", recruit=None, source="", extra=None):
    case = {
        "name": name,
        "state": {"method": method, "hypothesis": hypothesis, "common": com, "inputs": {method: {k: str(v) for k, v in inputs.items()}}},
        "analysed": analysed,
        "source": source,
    }
    if recruit is not None:
        case["recruit"] = recruit
    if extra:
        case.update(extra)
    cases.append(case)


ind, one, anova = TTestIndPower(), TTestPower(), FTestAnovaPower()

# ── two means ───────────────────────────────────────────────────────────
for diff, sd, alpha, power, sides, ratio, dropout in [
    (5, 10, 0.05, 80, 2, (1, 1), 0),
    (5, 10, 0.05, 95, 2, (1, 1), 0),
    (8, 10, 0.05, 80, 2, (1, 1), 0),
    (2, 10, 0.05, 80, 2, (1, 1), 0),
    (10, 30, 0.05, 90, 2, (1, 1), 15),
    (5, 12, 0.05, 80, 2, (2, 1), 10),
    (5, 12, 0.01, 90, 2, (1, 3), 0),
    (4, 9, 0.05, 85, 1, (3, 2), 20),
    (1.5, 1.2, 0.05, 90, 2, (1, 1), 0),
]:
    sI, sR = shares(*ratio)
    u = search(lambda u: ind.power(effect_size=diff / sd, nobs1=sR * u, alpha=alpha, ratio=sI / sR, alternative="two-sided" if sides == 2 else "larger") >= power / 100)
    n = [ceil(sI * u), ceil(sR * u)]
    add(f"two means d={diff/sd:.3f} a={alpha} p={power} sides={sides} ratio={ratio}", "twoMeans", {"diff": diff, "sd": sd}, common(alpha, power, sides, dropout, ratio), n, recruit=[inflate(x, dropout / 100) for x in n], source="statsmodels TTestIndPower, integer search")

# Multi-arm with Bonferroni: 3 arms => alpha/2 per comparison.
u = search(lambda u: ind.power(effect_size=0.5, nobs1=u, alpha=0.025, ratio=1) >= 0.8)
add("three arms, Bonferroni", "twoMeans", {"diff": 5, "sd": 10}, common(arms=3, adjustArms="yes"), [u, u, u], source="statsmodels TTestIndPower at alpha/2")

# Cluster randomised: design effect 1 + (m-1)*icc, whole clusters.
u = search(lambda u: ind.power(effect_size=0.4, nobs1=u, alpha=0.05, ratio=1) >= 0.9)
deff = 1 + (20 - 1) * 0.05
clusters = ceil(u * deff / 20)
add("cluster trial m=20 icc=0.05", "twoMeans", {"diff": 4, "sd": 10}, common(power=90, dropout=10, cluster="yes", clusterSize=20, icc=0.05), [clusters * 20] * 2,
    recruit=[inflate(clusters * 20, 0.1)] * 2, source="t-test size x design effect, rounded up to whole clusters", extra={"clusters": [clusters, clusters]})

# Non-inferiority and equivalence for means: noncentral t, integer search.
def ni_power(n, dist, sd, a1):
    df = 2 * n - 2
    return stats.nct.sf(stats.t.ppf(1 - a1, df), df, dist / (sd * math.sqrt(2 / n)))

for margin, true, sd, alpha, power in [(5, 0, 10, 0.05, 80), (3, 0, 10, 0.05, 90), (4, -1, 10, 0.05, 90), (6, 1, 12, 0.1, 80)]:
    u = search(lambda u: ni_power(u, margin + true, sd, alpha / 2) >= power / 100)
    add(f"non-inferiority means margin={margin} true={true}", "twoMeans", {"margin": margin, "trueDiff": true, "sd": sd}, common(alpha, power), [u, u], hypothesis="noninferiority", source="SciPy noncentral t, one-sided alpha/2")

def tost_power(n, margin, true, sd, a1):
    df = 2 * n - 2
    se = sd * math.sqrt(2 / n)
    crit = stats.t.ppf(1 - a1, df)
    return max(0.0, stats.nct.sf(crit, df, (true + margin) / se) + stats.nct.cdf(-crit, df, (true - margin) / se) - 1)

for margin, true, sd, alpha, power in [(5, 0, 10, 0.05, 80), (5, 1, 10, 0.05, 90), (3, 0, 8, 0.1, 80)]:
    u = search(lambda u: tost_power(u, margin, true, sd, alpha / 2) >= power / 100)
    add(f"equivalence means margin={margin} true={true}", "twoMeans", {"margin": margin, "trueDiff": true, "sd": sd}, common(alpha, power), [u, u], hypothesis="equivalence", source="SciPy noncentral t (TOST)")

# ── two proportions ─────────────────────────────────────────────────────
def prop_power(nR, nI, pR, pI, alpha, sides):
    return power_proportions_2indep(pR - pI, pI, nR, ratio=nI / nR, alpha=alpha / sides, alternative="larger" if pR > pI else "smaller", return_results=False)

for pR, pI, alpha, power, sides, ratio, dropout in [
    (30, 20, 0.05, 80, 2, (1, 1), 0),
    (30, 20, 0.05, 90, 2, (1, 1), 10),
    (10, 5, 0.05, 80, 2, (1, 1), 0),
    (50, 65, 0.01, 90, 2, (2, 1), 0),
    (8, 4, 0.05, 80, 1, (1, 2), 5),
    (40, 25, 0.05, 85, 2, (3, 1), 0),
]:
    sI, sR = shares(*ratio)
    u = search(lambda u: prop_power(sR * u, sI * u, pR / 100, pI / 100, alpha, sides) >= power / 100)
    n = [ceil(sI * u), ceil(sR * u)]
    add(f"two proportions {pR}% vs {pI}% ratio={ratio}", "twoProportions", {"pRef": pR, "pIdx": pI}, common(alpha, power, sides, dropout, ratio), n, recruit=[inflate(x, dropout / 100) for x in n], source="statsmodels power_proportions_2indep, integer search")

# Relative risk and odds ratio entry give the same answer as the equivalent percentages.
u = search(lambda u: prop_power(u, u, 0.2, 0.3, 0.05, 2) >= 0.8)
add("two proportions by relative risk 1.5", "twoProportions", {"pRef": 20, "effectAs": "rr", "rr": 1.5}, common(), [u, u], source="statsmodels, 20% vs 30%")
p_or = 2 * 0.2 / (1 + 0.2 * (2 - 1))
u = search(lambda u: prop_power(u, u, 0.2, p_or, 0.05, 2) >= 0.8)
add("two proportions by odds ratio 2", "twoProportions", {"pRef": 20, "effectAs": "or", "or": 2}, common(), [u, u], source="statsmodels, 20% vs 33.3%")

# Fleiss continuity correction, closed form.
for pR, pI, k in [(0.3, 0.2, 1), (0.1, 0.05, 1), (0.5, 0.65, 2)]:
    za, zb = z(0.975), z(0.8)
    pbar = (pR + k * pI) / (1 + k)
    n = (za * math.sqrt(pbar * (1 - pbar) * (1 + 1 / k)) + zb * math.sqrt(pR * (1 - pR) + pI * (1 - pI) / k)) ** 2 / (pR - pI) ** 2
    ncc = n / 4 * (1 + math.sqrt(1 + 2 * (k + 1) / (n * k * abs(pR - pI)))) ** 2
    # The calculator sizes on a common multiplier u: reference = u, index = k*u.
    add(f"continuity-corrected {pR} vs {pI} k={k}", "twoProportions", {"pRef": pR * 100, "pIdx": pI * 100, "continuity": "yes"}, common(ratio=(k, 1)), [ceil(k * ceil(ncc)), ceil(ncc)], source="Fleiss, Levin & Paik closed form with continuity correction")

# Non-inferiority (risk difference), closed form with unpooled variance.
for pR, pI, margin, alpha, power, good in [(80, 80, 10, 0.05, 80, True), (85, 85, 7.5, 0.05, 90, True), (10, 10, 5, 0.05, 80, False), (70, 72, 10, 0.05, 90, True)]:
    a, b, m = pR / 100, pI / 100, margin / 100
    dist = m + ((b - a) if good else (a - b))
    n = (z(1 - alpha / 2) + z(power / 100)) ** 2 * (a * (1 - a) + b * (1 - b)) / dist**2
    add(f"non-inferiority proportions {pR}% margin {margin}", "twoProportions", {"pRef": pR, "pIdx": pI, "margin": margin, "outcomeIs": "good" if good else "bad"}, common(alpha, power), [ceil(n), ceil(n)], hypothesis="noninferiority", source="closed form, unpooled variance, one-sided alpha/2")

# ── case-control ────────────────────────────────────────────────────────
for p0, odds, ratio, power in [(20, 2, (1, 1), 80), (20, 2, (1, 2), 80), (40, 2, (1, 1), 80), (10, 3, (1, 4), 90), (30, 0.5, (1, 1), 80)]:
    pc = p0 / 100
    p1 = odds * pc / (1 + pc * (odds - 1))
    sI, sR = shares(*ratio)
    u = search(lambda u: prop_power(sR * u, sI * u, pc, p1, 0.05, 2) >= power / 100)
    add(f"case-control OR={odds} exposure={p0}% controls per case={ratio[1]}", "caseControl", {"pRef": p0, "or": odds}, common(power=power, ratio=ratio), [ceil(sI * u), ceil(sR * u)], source="statsmodels power_proportions_2indep with exposure in cases from the odds ratio")

# ── time to event ───────────────────────────────────────────────────────
def tte(hr, p_ref, alpha, power, sides, ratio):
    sI, sR = shares(*ratio)
    pi = sI / (sI + sR)
    p_idx = 1 - (1 - p_ref) ** hr
    # Events are whole: the requirement is rounded up, and the sample is the
    # smallest expected to deliver at least that many.
    events = ceil((z(1 - alpha / sides) + z(power)) ** 2 / (pi * (1 - pi) * math.log(hr) ** 2))
    u = events / (sI * p_idx + sR * p_ref)
    n = [ceil(sI * u), ceil(sR * u)]
    assert n[0] * p_idx + n[1] * p_ref >= events - 1e-9
    return events, n

for hr, p_ref, alpha, power, sides, ratio in [(0.8, 15, 0.05, 90, 2, (1, 1)), (0.7, 40, 0.05, 80, 2, (1, 1)), (0.75, 30, 0.05, 90, 2, (2, 1)), (1.5, 20, 0.05, 80, 2, (1, 1))]:
    events, n = tte(hr, p_ref / 100, alpha, power / 100, sides, ratio)
    add(f"time to event HR={hr} control events={p_ref}% ratio={ratio}", "timeToEvent", {"hr": hr, "eventInput": "percent", "pEventRef": p_ref}, common(alpha, power, sides, 0, ratio), n, source="Schoenfeld formula, exponential model for the event proportion", extra={"events": events})

# Median-survival entry: exponential model, uniform accrual.
def p_event(h, a, f):
    return 1 - (math.exp(-h * f) - math.exp(-h * (a + f))) / (h * a)
hr, median, accrual, follow = 0.7, 12.0, 24.0, 12.0
h0 = math.log(2) / median
pr, pidx = p_event(h0, accrual, follow), p_event(h0 * hr, accrual, follow)
ev = ceil((z(0.975) + z(0.8)) ** 2 / (0.25 * math.log(hr) ** 2))
u = ceil(ev / (pr + pidx))
add("time to event from median survival", "timeToEvent", {"hr": hr, "eventInput": "median", "medianRef": median, "accrual": accrual, "followUp": follow}, common(), [u, u], source="Schoenfeld formula, exponential survival, uniform accrual", extra={"events": ev})

# Non-inferiority on the hazard ratio.
ev = ceil((z(0.975) + z(0.9)) ** 2 / (0.25 * math.log(1.3) ** 2))
u = ceil(ev / (2 * 0.25))
add("time to event non-inferiority margin 1.3", "timeToEvent", {"hrMargin": 1.3, "hrTrue": 1, "eventInput": "percent", "pEventRef": 25}, common(power=90), [u, u], hypothesis="noninferiority", source="Schoenfeld formula against the margin", extra={"events": ev})

# ── rates ───────────────────────────────────────────────────────────────
for r0, rr, t, k, power in [(1.2, 0.7, 1, 0.5, 80), (0.4, 0.75, 2, 0, 90), (2.0, 1.3, 1, 0.3, 80)]:
    r1 = r0 * rr
    n = (z(0.975) + z(power / 100)) ** 2 * ((1 / (r0 * t) + k) + (1 / (r1 * t) + k)) / math.log(rr) ** 2
    add(f"rates {r0} x {rr} dispersion {k}", "twoRates", {"rateRef": r0, "rateRatio": rr, "time": t, "dispersion": k}, common(power=power), [ceil(n), ceil(n)], source="closed form on the log rate ratio (Zhu & Lakkis, true-rates variance)")

# ── ANOVA, paired, one-sample, correlation, regression ──────────────────
for k, f, alpha, power in [(3, 0.25, 0.05, 80), (4, 0.25, 0.05, 80), (3, 0.4, 0.05, 80), (5, 0.1, 0.01, 90)]:
    n = search(lambda n: anova.power(effect_size=f, nobs=n * k, alpha=alpha, k_groups=k) >= power / 100)
    add(f"anova k={k} f={f}", "anova", {"effectInput": "f", "groups": k, "f": f}, common(alpha, power), [n] * k, source="statsmodels FTestAnovaPower, integer search")

means, sd = [50, 55, 60], 12
mbar = sum(means) / 3
f = math.sqrt(sum((m - mbar) ** 2 for m in means) / 3) / sd
n = search(lambda n: anova.power(effect_size=f, nobs=n * 3, alpha=0.05, k_groups=3) >= 0.8)
add("anova from means 50,55,60 sd 12", "anova", {"effectInput": "means", "means": "50, 55, 60", "sd": sd}, common(), [n] * 3, source="statsmodels FTestAnovaPower with f from the means")

for diff, sdd, alpha, power, sides in [(5, 10, 0.05, 80, 2), (4, 10, 0.05, 90, 2), (2, 5, 0.01, 80, 1)]:
    n = search(lambda n: one.power(effect_size=diff / sdd, nobs=n, alpha=alpha, alternative="two-sided" if sides == 2 else "larger") >= power / 100)
    add(f"paired means d={diff/sdd}", "pairedMeans", {"diff": diff, "sdInput": "sdDiff", "sdDiff": sdd}, common(alpha, power, sides), [n], source="statsmodels TTestPower, integer search")
    add(f"one mean d={diff/sdd}", "oneMean", {"diff": diff, "sd": sdd}, common(alpha, power, sides), [n], source="statsmodels TTestPower, integer search")

sd_diff = 12 * math.sqrt(2 * (1 - 0.6))
n = search(lambda n: one.power(effect_size=4 / sd_diff, nobs=n, alpha=0.05) >= 0.8)
add("paired means from sd and correlation", "pairedMeans", {"diff": 4, "sdInput": "sdCorr", "sd": 12, "corr": 0.6}, common(), [n], source="statsmodels TTestPower with SD of differences = SD*sqrt(2(1-r))")

for r, alpha, power, sides in [(0.3, 0.05, 80, 2), (0.5, 0.05, 90, 2), (-0.2, 0.01, 80, 2), (0.1, 0.05, 80, 1)]:
    n = ((z(1 - alpha / sides) + z(power / 100)) / math.atanh(abs(r))) ** 2 + 3
    add(f"correlation r={r}", "correlation", {"r": r}, common(alpha, power, sides), [ceil(n)], source="Fisher z closed form")

for tested, others, r2, r2o, alpha, power in [(3, 0, 0.15 / 1.15 * 100, 0, 0.05, 80), (5, 0, 0.15 / 1.15 * 100, 0, 0.05, 80), (2, 3, 5, 20, 0.05, 90), (1, 4, 2, 10, 0.01, 80)]:
    f2 = (r2 / 100) / (1 - r2 / 100 - r2o / 100)
    total = tested + others
    def reaches(n):
        df2 = n - total - 1
        return df2 > 0 and stats.ncf.sf(stats.f.ppf(1 - alpha, tested, df2), tested, df2, f2 * n) >= power / 100
    n = search(reaches)
    add(f"regression tested={tested} others={others} f2={f2:.3f}", "regression", {"tested": tested, "others": others, "r2": r2, "r2Others": r2o}, common(alpha, power), [n], source="SciPy noncentral F, integer search")

# ── paired proportions (McNemar, Connor 1987) ───────────────────────────
for p1, p2, corr, alpha, power in [(40, 25, 0, 0.05, 80), (30, 20, 0.3, 0.05, 90), (60, 75, 0, 0.01, 80)]:
    a, b = p1 / 100, p2 / 100
    p11 = a * b + corr * math.sqrt(a * (1 - a) * b * (1 - b))
    p10, p01 = a - p11, b - p11
    disc, delta = p10 + p01, abs(p10 - p01)
    n = (z(1 - alpha / 2) * math.sqrt(disc) + z(power / 100) * math.sqrt(disc - delta**2)) ** 2 / delta**2
    add(f"paired proportions {p1}% vs {p2}% corr={corr}", "pairedProportions", {"p1": p1, "p2": p2, "corr": corr}, common(alpha, power), [ceil(n)], source="Connor (1987) closed form")

# ── single-arm exact binomial, including a large design ─────────────────
for p0, p1, alpha_one, power in [(20, 40, 0.05, 80), (10, 30, 0.05, 90), (50, 55, 0.025, 90), (30, 20, 0.05, 80)]:
    found = None
    for n in range(1, 4000):
        if p1 > p0:
            r = int(stats.binom.isf(alpha_one, n, p0 / 100)) + 1
            while stats.binom.sf(r - 2, n, p0 / 100) <= alpha_one:
                r -= 1
            pw = stats.binom.sf(r - 1, n, p1 / 100)
        else:
            r = int(stats.binom.ppf(alpha_one, n, p0 / 100))
            while stats.binom.cdf(r, n, p0 / 100) > alpha_one:
                r -= 1
            pw = stats.binom.cdf(r, n, p1 / 100)
        if pw >= power / 100:
            found = (n, r)
            break
    add(f"single arm {p0}% vs {p1}% one-sided {alpha_one}", "oneProportion", {"p0": p0, "p1": p1}, common(alpha_one, power, 1), [found[0]], source="brute-force exact binomial search", extra={"rule": found[1]})

# ── estimation, diagnostic accuracy, prediction model ───────────────────
for p, margin, conf, pop, deff, dropout in [(50, 5, 95, None, 1, 0), (20, 5, 95, None, 1, 20), (50, 5, 95, 2000, 1, 0), (30, 3, 99, None, 1.5, 0), (10, 2, 90, 5000, 2, 10)]:
    zc = z(1 - (1 - conf / 100) / 2)
    n0 = zc**2 * (p / 100) * (1 - p / 100) / (margin / 100) ** 2
    n = n0 * pop / (pop - 1 + n0) if pop else n0
    n *= deff
    inputs = {"p": p, "margin": margin, "deff": deff}
    if pop:
        inputs["population"] = pop
    add(f"estimate proportion {p}% +-{margin} conf={conf} pop={pop} deff={deff}", "estimateProportion", inputs, common(dropout=dropout, conf=conf), [ceil(n)], recruit=[inflate(ceil(n), dropout / 100)], source="Cochran formula with finite-population correction and design effect")

for sd, margin, conf, pop, deff in [(12, 2, 95, None, 1), (15, 1, 95, 3000, 1), (8, 0.5, 90, None, 2)]:
    zc = z(1 - (1 - conf / 100) / 2)
    n0 = (zc * sd / margin) ** 2
    n = n0 * pop / (pop - 1 + n0) if pop else n0
    n *= deff
    inputs = {"sd": sd, "margin": margin, "deff": deff}
    if pop:
        inputs["population"] = pop
    add(f"estimate mean sd={sd} +-{margin}", "estimateMean", inputs, common(conf=conf), [ceil(n)], source="normal-approximation precision formula")

for se, sp, margin, prev, conf in [(90, 85, 5, 20, 95), (80, 95, 5, 50, 95), (95, 90, 3, 10, 95), (70, 70, 7.5, 30, 90)]:
    zc = z(1 - (1 - conf / 100) / 2)
    a = zc**2 * (se / 100) * (1 - se / 100) / (margin / 100) ** 2
    b = zc**2 * (sp / 100) * (1 - sp / 100) / (margin / 100) ** 2
    total = ceil(max(a / (prev / 100), b / (1 - prev / 100)))
    add(f"diagnostic se={se} sp={sp} +-{margin} prev={prev}", "diagnostic", {"se": se, "sp": sp, "margin": margin, "prev": prev}, common(conf=conf), None, source="Buderer (1996) formula", extra={"total": total, "needSe": ceil(a), "needSp": ceil(b)})

for prev, params, r2 in [(17.4, 24, 0.288), (10, 10, None), (30, 15, 0.2), (5, 8, None)]:
    ph = prev / 100
    max_r2 = 1 - (ph**ph * (1 - ph) ** (1 - ph)) ** 2
    r = r2 if r2 is not None else 0.15 * max_r2
    crit = lambda s: params / ((s - 1) * math.log(1 - r / s))
    n = max(crit(0.9), crit(r / (r + 0.05 * max_r2)), (1.96 / 0.05) ** 2 * ph * (1 - ph))
    inputs = {"prev": prev, "params": params}
    if r2 is not None:
        inputs.update({"r2Input": "known", "r2": r2})
    add(f"prediction model prev={prev}% params={params} r2={r2}", "predictionModel", inputs, common(), None, source="Riley et al. criteria (pmsampsize)", extra={"total": ceil(n)})

path = pathlib.Path(__file__).resolve().parent.parent / "src/lib/stats/__fixtures__/calculator.json"
path.write_text(json.dumps(cases, indent=1))
print("wrote", path, len(cases), "cases")
for c in cases:
    print(f"  {c['name']}: {c.get('analysed') or c.get('total')}")
