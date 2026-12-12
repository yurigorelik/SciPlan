// Probability distributions used by the power and sample-size calculations.
//
// Pure TypeScript with no dependencies, so the same code runs in the browser
// (instant feedback while typing) and on the server (plan text for the AI).
// Every function here is checked against SciPy in distributions.test.ts.

const LN_SQRT_PI = 0.5723649429247001;
const LN_SQRT_2PI = 0.9189385332046727;
const FPMIN = 1e-300;
const EPS = 1e-16;

/** ln Γ(x) for x > 0. Lanczos (g = 7) below 15, Stirling series above. */
export function lgamma(x: number): number {
  if (!(x > 0)) return NaN;
  if (x >= 15) {
    const r = 1 / (x * x);
    return (
      (x - 0.5) * Math.log(x) -
      x +
      LN_SQRT_2PI +
      (1 / 12 - r * (1 / 360 - r * (1 / 1260 - r * (1 / 1680 - r / 1188)))) / x
    );
  }
  if (x < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
  }
  const c = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
  ];
  const y = x - 1;
  let a = c[0];
  for (let i = 1; i < 9; i++) a += c[i] / (y + i);
  const t = y + 7.5;
  return LN_SQRT_2PI + (y + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Regularized lower incomplete gamma P(a, x), series expansion (x < a + 1). */
function gammaPSeries(a: number, x: number): number {
  let term = 1 / a;
  let sum = term;
  for (let n = 1; n < 10000; n++) {
    term *= x / (a + n);
    sum += term;
    if (Math.abs(term) < Math.abs(sum) * EPS) break;
  }
  return sum * Math.exp(-x + a * Math.log(x) - lgamma(a));
}

/** Regularized upper incomplete gamma Q(a, x), continued fraction (x >= a + 1). */
function gammaQFraction(a: number, x: number): number {
  let b = x + 1 - a;
  let c = 1 / FPMIN;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 10000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = b + an / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return Math.exp(-x + a * Math.log(x) - lgamma(a)) * h;
}

/** Complementary error function for u >= 0. */
function erfcPos(u: number): number {
  const x = u * u;
  if (x === 0) return 1;
  return x < 1.5 ? 1 - gammaPSeries(0.5, x) : gammaQFraction(0.5, x);
}

/** Standard normal cumulative distribution function Φ(z). */
export function normCdf(z: number): number {
  if (z === Infinity) return 1;
  if (z === -Infinity) return 0;
  const half = 0.5 * erfcPos(Math.abs(z) / Math.SQRT2);
  return z < 0 ? half : 1 - half;
}

/** Standard normal density φ(z). */
export function normPdf(z: number): number {
  return Math.exp(-0.5 * z * z - LN_SQRT_2PI);
}

/**
 * Standard normal quantile Φ⁻¹(p). Acklam's rational approximation followed
 * by one Halley step against the accurate CDF, giving full double precision.
 */
export function normInv(p: number): number {
  if (!(p > 0 && p < 1)) {
    if (p === 0) return -Infinity;
    if (p === 1) return Infinity;
    return NaN;
  }
  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.38357751867269e2, -3.066479806614716e1, 2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996,
    3.754408661907416,
  ];
  const pLow = 0.02425;
  let x: number;
  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    x =
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p <= 1 - pLow) {
    const q = p - 0.5;
    const r = q * q;
    x =
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) *
        q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    x =
      -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  // Halley refinement.
  const e = normCdf(x) - p;
  const u = e / normPdf(x);
  return x - u / (1 + (x * u) / 2);
}

/** Continued fraction for the incomplete beta function (modified Lentz). */
function betaFraction(x: number, a: number, b: number): number {
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 20000; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

/** Regularized incomplete beta function I_x(a, b). */
export function betaInc(x: number, a: number, b: number): number {
  if (!(x > 0)) return 0;
  if (x >= 1) return 1;
  const lnFront =
    lgamma(a + b) -
    lgamma(a) -
    lgamma(b) +
    a * Math.log(x) +
    b * Math.log1p(-x);
  const front = Math.exp(lnFront);
  if (x < (a + 1) / (a + b + 2)) {
    return (front * betaFraction(x, a, b)) / a;
  }
  return 1 - (front * betaFraction(1 - x, b, a)) / b;
}

/** Find x in [lo, hi] with f(x) = target, for f increasing. Bisection. */
function solveIncreasing(
  f: (x: number) => number,
  target: number,
  lo: number,
  hi: number,
): number {
  for (let i = 0; i < 200; i++) {
    const mid = 0.5 * (lo + hi);
    if (mid === lo || mid === hi) break;
    if (f(mid) < target) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/** Student t cumulative distribution function. */
export function tCdf(t: number, df: number): number {
  if (t === 0) return 0.5;
  const tail = 0.5 * betaInc(df / (df + t * t), df / 2, 0.5);
  return t > 0 ? 1 - tail : tail;
}

/** Student t quantile. */
export function tInv(p: number, df: number): number {
  if (!(p > 0 && p < 1)) return p === 0 ? -Infinity : p === 1 ? Infinity : NaN;
  if (p === 0.5) return 0;
  if (p < 0.5) return -tInv(1 - p, df);
  // Upper-tail probability q = 1 - p = I_x(df/2, 1/2) / 2 with x = df/(df+t²).
  // Solving for x keeps full accuracy far into the tail.
  const q = 1 - p;
  const x = solveIncreasing((v) => betaInc(v, df / 2, 0.5), 2 * q, 0, 1);
  return Math.sqrt((df * (1 - x)) / x);
}

/** F cumulative distribution function. */
export function fCdf(f: number, d1: number, d2: number): number {
  if (!(f > 0)) return 0;
  return betaInc((d1 * f) / (d1 * f + d2), d1 / 2, d2 / 2);
}

/** F quantile. */
export function fInv(p: number, d1: number, d2: number): number {
  if (!(p > 0)) return 0;
  if (p >= 1) return Infinity;
  const x = solveIncreasing((v) => betaInc(v, d1 / 2, d2 / 2), p, 0, 1);
  return (d2 * x) / (d1 * (1 - x));
}

/**
 * Noncentral F cumulative distribution function: a Poisson-weighted sum of
 * central incomplete beta functions, summed outward from the largest weight.
 */
export function ncfCdf(
  f: number,
  d1: number,
  d2: number,
  lambda: number,
): number {
  if (!(f > 0)) return 0;
  const x = (d1 * f) / (d1 * f + d2);
  if (!(lambda > 0)) return betaInc(x, d1 / 2, d2 / 2);
  const half = lambda / 2;
  const lnHalf = Math.log(half);
  const weight = (j: number) => Math.exp(-half + j * lnHalf - lgamma(j + 1));
  const mode = Math.floor(half);
  let sum = 0;
  for (let j = mode; j < mode + 100000; j++) {
    const w = weight(j);
    sum += w * betaInc(x, d1 / 2 + j, d2 / 2);
    if (w < 1e-17 && j > mode) break;
  }
  for (let j = mode - 1; j >= 0; j--) {
    const w = weight(j);
    sum += w * betaInc(x, d1 / 2 + j, d2 / 2);
    if (w < 1e-17) break;
  }
  return Math.min(1, Math.max(0, sum));
}

/**
 * Noncentral t cumulative distribution function (Lenth 1989, algorithm
 * AS 243, with the large-df / large-ncp normal approximation used by R).
 */
export function nctCdf(t: number, df: number, ncp: number): number {
  if (ncp === 0) return tCdf(t, df);
  let negdel = false;
  let tt = t;
  let del = ncp;
  if (t < 0) {
    if (ncp > 40) return 0;
    negdel = true;
    tt = -t;
    del = -ncp;
  }
  if (df > 4e5 || del * del > 2 * Math.LN2 * 1021) {
    const s = 1 / (4 * df);
    const v = normCdf((tt * (1 - s) - del) / Math.sqrt(1 + tt * tt * 2 * s));
    return negdel ? 1 - v : v;
  }
  const t2 = tt * tt;
  const x = t2 / (t2 + df);
  let tnc = 0;
  if (x > 0) {
    const lambda = del * del;
    let p = 0.5 * Math.exp(-0.5 * lambda);
    let q = Math.sqrt(2 / Math.PI) * p * del;
    let s = 0.5 - p;
    if (s < 1e-7) s = -0.5 * Math.expm1(-0.5 * lambda);
    let a = 0.5;
    const b = 0.5 * df;
    const rxb = Math.pow(df / (t2 + df), b);
    const albeta = LN_SQRT_PI + lgamma(b) - lgamma(0.5 + b);
    let xodd = betaInc(x, a, b);
    let godd = 2 * rxb * Math.exp(a * Math.log(x) - albeta);
    const bx = b * x;
    let xeven = bx < Number.EPSILON ? bx : 1 - rxb;
    let geven = bx * rxb;
    tnc = p * xodd + q * xeven;
    for (let it = 1; it <= 2000; it++) {
      a += 1;
      xodd -= godd;
      xeven -= geven;
      godd *= (x * (a + b - 1)) / a;
      geven *= (x * (a + b - 0.5)) / (a + 0.5);
      p *= lambda / (2 * it);
      q *= lambda / (2 * it + 1);
      tnc += p * xodd + q * xeven;
      s -= p;
      if (s < -1e-10) break;
      if (s <= 0 && it > 1) break;
      if (Math.abs(2 * s * (xodd - godd)) < 1e-13) break;
    }
  }
  tnc += normCdf(-del);
  tnc = Math.min(1, Math.max(0, tnc));
  return negdel ? 1 - tnc : tnc;
}

/** Binomial upper tail P(X >= r) for X ~ Binomial(n, p). */
export function binomTail(r: number, n: number, p: number): number {
  if (r <= 0) return 1;
  if (r > n) return 0;
  return betaInc(p, r, n - r + 1);
}
