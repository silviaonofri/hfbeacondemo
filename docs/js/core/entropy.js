// Block entropy-rate estimator with delta-method (Basharin) standard error.
// Port of the estimator of the paper (Section 2.3, Algorithm 1), entropy_rate() of its analysis code.

const LN2 = Math.log(2);

// k = floor(log2(N)/2), computed exactly: floor(log2 N) = bitlength(N) - 1.
export function blockLength(N) {
  let fl = 0;
  let x = N;
  while (x > 1) { x = Math.floor(x / 2); fl++; }
  return Math.floor(fl / 2);
}

// Returns { N, k, h, sigma, E, Eminus } or { N, undefined: true } when N < 4 or k < 1.
export function entropyRate(bits, margin = 3) {
  const N = bits.length;
  if (N < 4) return { N, undefined: true };
  const k = blockLength(N);
  if (k < 1) return { N, undefined: true };
  const c = N - k + 1;
  const mask = (1 << k) - 1;
  const count = new Uint32Array(1 << k);
  let idx = 0;
  for (let i = 0; i < k - 1; i++) idx = (idx << 1) | bits[i];
  for (let i = k - 1; i < N; i++) {
    idx = ((idx << 1) | bits[i]) & mask;
    count[idx]++;
  }
  let H = 0;
  let S = 0;
  for (let w = 0; w < count.length; w++) {
    const cw = count[w];
    if (cw > 0) {
      const p = cw / c;
      const lp = Math.log(p);
      H -= p * lp;
      S += p * lp * lp;
    }
  }
  const V = Math.max((S - H * H) / c, 0);
  const h = H / k / LN2;
  const sigma = Math.sqrt(V) / k / LN2;
  return { N, k, h, sigma, E: N * h, Eminus: N * (h - margin * sigma) };
}

// The circuit breaker (paper §3): g = 1 iff the bound E⁻ = N(ĥ − 3σ̂) reaches η.
export function gate({ eta, est }) {
  const ok = !!est && !est.undefined && est.Eminus >= eta;
  let reason = null;
  if (!ok) reason = est && !est.undefined ? `E⁻ = ${est.Eminus.toFixed(1)} < η = ${eta}` : 'string too short to estimate entropy';
  return { g: ok ? 1 : 0, reason };
}
