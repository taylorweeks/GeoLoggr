// Statistics building blocks. Pure functions, no dependencies.

// log Γ(x), Lanczos approximation
function logGamma(x) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.001208650973866179, -0.000005395239384953];
  let y = x, sum = 1.000000000190015;
  const tmp = x + 5.5 - (x + 0.5) * Math.log(x + 5.5);
  for (const k of c) sum += k / ++y;
  return -tmp + Math.log(2.5066282746310005 * sum / x);
}

// regularised incomplete beta I_x(a, b), continued fraction
function incompleteBeta(x, a, b) {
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
  const n = y.length, all = [...X, y], size = X.length;
  const dot = (a, b) => { let s = 0; for (let i = 0; i < n; i++) s += a[i] * b[i]; return s; };
  const M = all.map(() => new Float64Array(size + 1));
  for (let a = 0; a <= size; a++) for (let b = 0; b <= a; b++) M[a][b] = M[b][a] = dot(all[a], all[b]);
  // Works through the columns one at a time (the sweep operator). M[j][j] is what the earlier columns leave unexplained of
  // column j; if that is nothing, it is a combination of them and is left out. In the end the kept part of M is the
  // inverse of X'X, and its last column the coefficients.
  const total = M.map((row, j) => row[j]), kept = [];
  for (let c = 0; c < size; c++) {
    const d = M[c][c];
    if (!(total[c] > 0 && d > 1e-8 * total[c])) continue;
    kept.push(c);
    for (let j = 0; j <= size; j++) if (j !== c) M[c][j] /= d;
    for (let r = 0; r <= size; r++) {
      const f = M[r][c];
      if (r === c || !f) continue;
      for (let j = 0; j <= size; j++) if (j !== c) M[r][j] -= f * M[c][j];
      M[r][c] = -f / d;
    }
    M[c][c] = 1 / d;
  }
  const beta = kept.map((j) => M[j][size]), cols = kept.map((j) => X[j]), k = kept.length, scores = new Map();
  for (let i = 0; i < n; i++) {
    let e = y[i], s = scores.get(cluster[i]);
    for (let j = 0; j < k; j++) e -= beta[j] * cols[j][i];
    if (!s) scores.set(cluster[i], s = new Float64Array(k));
    for (let j = 0; j < k; j++) s[j] += e * cols[j][i];
  }
  const G = scores.size, adj = G > 1 && n > k ? (G / (G - 1)) * ((n - 1) / (n - k)) : NaN, coef = X.map(() => null);
  kept.forEach((c, j) => {
    let v = 0;
    for (const s of scores.values()) { let u = 0; for (let m = 0; m < k; m++) u += M[c][kept[m]] * s[m]; v += u * u; }
    coef[c] = { beta: beta[j], se: Math.sqrt(v * adj) };
  });
  return { coef, df: G - 1, n };
}
