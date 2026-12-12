"""Reference values for src/lib/stats/distributions.ts, computed with SciPy.

Run:  python scripts/stats_reference_distributions.py
Writes src/lib/stats/__fixtures__/distributions.json
"""
import json
import pathlib

import numpy as np
from scipy import special, stats

out = {}

out["normCdf"] = [[z, float(stats.norm.cdf(z))] for z in np.round(np.linspace(-8, 8, 161), 6).tolist()]
ps = [1e-10, 1e-6, 1e-4, 0.001, 0.005, 0.01, 0.02, 0.025, 0.05, 0.1, 0.2, 0.3, 0.5, 0.7, 0.8, 0.9, 0.95, 0.975, 0.99, 0.995, 0.999, 1 - 1e-6]
out["normInv"] = [[p, float(stats.norm.ppf(p))] for p in ps]
out["lgamma"] = [[x, float(special.gammaln(x))] for x in [0.1, 0.5, 1, 1.5, 2, 3.7, 10, 14.9, 15, 15.1, 50, 123.4, 1e3, 1e4, 1e5, 1e6]]

beta_cases = []
for a in [0.5, 1, 2.5, 10, 50, 500, 5000, 1e5]:
    for b in [0.5, 1, 3, 20, 250, 5000]:
        for x in [0.001, 0.01, 0.1, 0.3, 0.5, 0.7, 0.9, 0.99, 0.999]:
            beta_cases.append([x, a, b, float(special.betainc(a, b, x))])
out["betaInc"] = beta_cases

t_cases = []
for df in [1, 2, 3, 5, 10, 30, 100, 1000, 1e5]:
    for t in [-30, -5, -2, -1, -0.1, 0, 0.5, 1, 1.96, 2.5, 4, 10, 50]:
        t_cases.append([t, df, float(stats.t.cdf(t, df))])
out["tCdf"] = t_cases

tinv_cases = []
for df in [1, 2, 3, 5, 10, 30, 100, 1000, 1e5]:
    for p in [1e-6, 0.001, 0.01, 0.025, 0.05, 0.2, 0.5, 0.8, 0.9, 0.95, 0.975, 0.99, 0.995, 0.9995, 1 - 1e-6]:
        tinv_cases.append([p, df, float(stats.t.ppf(p, df))])
out["tInv"] = tinv_cases

f_cases = []
finv_cases = []
for d1 in [1, 2, 3, 5, 10, 40]:
    for d2 in [2, 5, 10, 30, 120, 1000, 1e5]:
        for f in [0.01, 0.2, 0.8, 1, 1.5, 3, 5, 10, 40]:
            f_cases.append([f, d1, d2, float(stats.f.cdf(f, d1, d2))])
        for p in [0.01, 0.1, 0.5, 0.9, 0.95, 0.975, 0.99, 0.999]:
            finv_cases.append([p, d1, d2, float(stats.f.ppf(p, d1, d2))])
out["fCdf"] = f_cases
out["fInv"] = finv_cases

ncf_cases = []
for d1 in [1, 2, 3, 5, 10]:
    for d2 in [4, 10, 30, 120, 1000, 20000]:
        for lam in [0.5, 2, 7.85, 12, 20, 50, 200, 2000]:
            for f in [0.5, 1, 2, 3.5, 5, 10, 30]:
                ncf_cases.append([f, d1, d2, lam, float(stats.ncf.cdf(f, d1, d2, lam))])
out["ncfCdf"] = ncf_cases

# Noncentral t. "nctCdf" covers the range power calculations actually use
# (t at a critical value, moderate noncentrality); "nctCdfWide" covers extreme
# arguments, where only a coarse agreement is required.
nct_cases = []
nct_wide = []
for df in [1, 2, 3, 5, 10, 18, 30, 62, 100, 380, 1000, 20000, 399999, 1e6]:
    crit = [float(stats.t.ppf(1 - a, df)) for a in [0.1, 0.05, 0.025, 0.0125, 0.005, 0.0005]]
    for ncp in [-6, -3, -1, 0.5, 1, 2, 2.8, 3.24, 4, 6, 10, 20]:
        for t in crit + [-c for c in crit] + [0, 0.5, 1, 3, 5]:
            nct_cases.append([t, df, ncp, float(stats.nct.cdf(t, df, ncp))])
    for ncp in [-6, 2.8, 10, 20, 35, 50]:
        for t in [-10, 12, 40]:
            nct_wide.append([t, df, ncp, float(stats.nct.cdf(t, df, ncp))])
out["nctCdf"] = nct_cases
out["nctCdfWide"] = nct_wide

binom_cases = []
for n in [5, 12, 35, 100, 400, 2000]:
    for p in [0.01, 0.05, 0.2, 0.4, 0.5, 0.75, 0.95]:
        for frac in [0, 0.05, 0.2, 0.4, 0.5, 0.6, 0.9, 1.0]:
            r = int(round(frac * n))
            binom_cases.append([r, n, p, float(stats.binom.sf(r - 1, n, p))])
out["binomTail"] = binom_cases

# SciPy returns NaN for a few extreme noncentral cases; keep only finite references.
dropped = {}
for key, rows in out.items():
    kept = [r for r in rows if np.isfinite(r[-1])]
    if len(kept) != len(rows):
        dropped[key] = len(rows) - len(kept)
    out[key] = kept
print("dropped non-finite reference values:", dropped)

path = pathlib.Path(__file__).resolve().parent.parent / "src/lib/stats/__fixtures__/distributions.json"
path.write_text(json.dumps(out))
print("wrote", path, {k: len(v) for k, v in out.items()})
