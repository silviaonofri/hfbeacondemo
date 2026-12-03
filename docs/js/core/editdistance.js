// Edit (Levenshtein) distance between bit strings, the metric d of Assumption 4 of the paper.
// Banded dynamic programming with doubling band (Ukkonen): O((n+m) w), exact when d <= w.

function banded(a, b, w) {
  const n = a.length;
  const m = b.length;
  if (Math.abs(n - m) > w) return Infinity;
  const W = 2 * w + 1;
  const INF = 0x3fffffff;
  let prev = new Int32Array(W).fill(INF);
  let cur = new Int32Array(W).fill(INF);
  for (let j = 0; j <= Math.min(m, w); j++) prev[j + w] = j;
  for (let i = 1; i <= n; i++) {
    cur.fill(INF);
    const jlo = Math.max(0, i - w);
    const jhi = Math.min(m, i + w);
    const ai = a[i - 1];
    for (let j = jlo; j <= jhi; j++) {
      const k = j - i + w;
      let v;
      if (j === 0) v = i;
      else {
        v = prev[k] + (ai === b[j - 1] ? 0 : 1);
        if (k + 1 < W) { const del = prev[k + 1] + 1; if (del < v) v = del; }
        if (k > 0) { const ins = cur[k - 1] + 1; if (ins < v) v = ins; }
      }
      cur[k] = v;
    }
    const t = prev; prev = cur; cur = t;
  }
  return prev[m - n + w];
}

// Returns { d, exact: true } or, when the distance exceeds maxBand, { d: null, exact: false,
// atLeast } with a lower bound on the distance.
export function editDistance(a, b, maxBand = 4096) {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0) return { d: Math.max(n, m), exact: true };
  if (Math.abs(n - m) > maxBand) return { d: null, exact: false, atLeast: Math.abs(n - m) };
  let w = Math.max(16, Math.abs(n - m));
  for (;;) {
    const D = banded(a, b, w);
    if (D <= w) return { d: D, exact: true };
    if (w >= maxBand) return { d: null, exact: false, atLeast: w + 1 };
    w = Math.min(2 * w, maxBand);
  }
}
