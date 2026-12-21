// Statistics building blocks. Pure functions, no dependencies.

// log Γ(x), Lanczos approximation
export function logGamma(x) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.001208650973866179, -0.000005395239384953];
  let y = x, sum = 1.000000000190015;
  const tmp = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  for (const k of c) sum += k / ++y;
  return -tmp + Math.log(2.5066282746310005 * sum / x);
}

// regularised incomplete beta I_x(a, b), continued fraction
export function incompleteBeta(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x > (a + 1) / (a + b + 2)) return 1 - incompleteBeta(1 - x, b, a);
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x)) / a;
  const tiny = 1e-300;
  let c = 1, d = 1 - (a + b) * x / (a + 1);
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let f = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let k = m * (b - m) * x / ((a + m2 - 1) * (a + m2));
    d = 1 + k * d; if (Math.abs(d) < tiny) d = tiny;
    c = 1 + k / c; if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d; f *= d * c;
    k = -(a + m) * (a + b + m) * x / ((a + m2) * (a + m2 + 1));
    d = 1 + k * d; if (Math.abs(d) < tiny) d = tiny;
    c = 1 + k / c; if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const step = d * c;
    f *= step;
    if (Math.abs(step - 1) < 1e-12) break;
  }
  return front * f;
}

// two-sided p-value of a t statistic
export function tTestP(t, df) {
  if (!Number.isFinite(t) || !(df > 0)) return null;
  return incompleteBeta(df / (df + t * t), df / 2, 0.5);
}

// two-sided p-value of a z statistic (a t with effectively infinite degrees of freedom)
export const zTestP = (z) => tTestP(z, 1e7);

// critical t for a 95% interval
const critCache = new Map();
export function tCrit(df) {
  const key = Math.min(Math.round(df), 2000);
  if (key < 1) return Infinity;
  if (!critCache.has(key)) {
    let lo = 1.9, hi = 13;
    for (let i = 0; i < 50; i++) { const mid = (lo + hi) / 2; if (tTestP(mid, key) > 0.05) lo = mid; else hi = mid; }
    critCache.set(key, (lo + hi) / 2);
  }
  return critCache.get(key);
}

// Benjamini–Hochberg: turns p-values into q-values, the false-discovery rate if you act on that result.
// Nulls (rows that were not tested) stay null.
export function falseDiscovery(ps) {
  const order = ps.map((p, i) => [p, i]).filter(([p]) => p != null).sort((a, b) => b[0] - a[0]);
  const q = ps.map(() => null);
  let min = 1;
  order.forEach(([p, i], k) => { min = Math.min(min, p * order.length / (order.length - k)); q[i] = min; });
  return q;
}

// Least squares with standard errors that allow games in the same cluster (session) to be alike.
// X: array of columns, y: values, cluster: integer per row. Columns that add nothing are dropped (coefficient null).
export function clusteredRegression(X, y, cluster) {
  const n = y.length;
  let k = X.length;
  const dot = (a, b) => { let s = 0; for (let i = 0; i < n; i++) s += a[i] * b[i]; return s; };
  // pick columns that are not a combination of the earlier ones (Gram–Schmidt)
  const kept = [], ortho = [];
  for (let j = 0; j < k; j++) {
    const v = Float64Array.from(X[j]);
    const size = dot(v, v);
    for (const o of ortho) { const f = dot(v, o.v) / o.n; for (let i = 0; i < n; i++) v[i] -= f * o.v[i]; }
    const left = dot(v, v);
    if (size > 0 && left > 1e-8 * size) { kept.push(j); ortho.push({ v, n: left }); }
  }
  const cols = kept.map((j) => X[j]);
  k = cols.length;
  const inv = invert(cols.map((a) => cols.map((b) => dot(a, b))));
  const xy = cols.map((a) => dot(a, y));
  const beta = inv.map((row) => row.reduce((s, v, j) => s + v * xy[j], 0));
  const scores = new Map();
  for (let i = 0; i < n; i++) {
    let e = y[i];
    for (let j = 0; j < k; j++) e -= beta[j] * cols[j][i];
    let s = scores.get(cluster[i]);
    if (!s) scores.set(cluster[i], s = new Float64Array(k));
    for (let j = 0; j < k; j++) s[j] += e * cols[j][i];
  }
  const G = scores.size;
  const adj = G > 1 && n > k ? (G / (G - 1)) * ((n - 1) / (n - k)) : NaN;
  const se = beta.map((_, j) => {
    let v = 0;
    for (const s of scores.values()) { let u = 0; for (let m = 0; m < k; m++) u += inv[j][m] * s[m]; v += u * u; }
    return Math.sqrt(v * adj);
  });
  const out = X.map(() => null);
  kept.forEach((j, i) => { out[j] = { beta: beta[i], se: se[i] }; });
  return { coef: out, df: G - 1, n };
}

function invert(A) {
  const n = A.length;
  const M = A.map((row, i) => [...row, ...row.map((_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c];
    for (let j = 0; j < 2 * n; j++) M[c][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c];
      if (f) for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[c][j];
    }
  }
  return M.map((row) => row.slice(n));
}
