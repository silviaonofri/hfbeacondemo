// Wesolowski VDF in the group Z_N^* / {+1,-1}, N = RSA-2048 challenge number (BEACON.md §5).
// Pure BigInt: runs unchanged in browsers, Web Workers and Node.
import { H, DOM } from './hash.js';
import { concat, u8, u32be, u64be, bigToBytes, bytesToBig } from './bytes.js';

// RSA-2048 from the RSA Factoring Challenge (617 digits); its factorization is unknown.
export const N = BigInt(
  '25195908475657893494027183240048398571429282126204032027777137836043662020707595556264018525880784406918290641249515082189298559149176184502808489120072844992687392807287776735971418347270261896375014971824691165077613379859095700097330459748808428401797429100642458691817195118746121515172654632282216869987549182422433637259085141865462043576798423387184774447920739934236584823824281198163815010674810451660377306056201619676256133844143603833904414952634432190114657544454178424020924616515723350778707749817125772467962926386356373289912154831438167899885040445364023527381951378636564391212010397122822120720357'
);
export const ELEM_BYTES = 256;
const NHALF = (N - 1n) >> 1n;

if (N.toString(2).length !== 2048) throw new Error('RSA-2048 constant corrupted');

const now = () => (globalThis.performance ? performance.now() : Date.now());

// Canonical representative of the class {z, -z}: min(z, N - z).
export function canon(z) {
  let v = z % N;
  if (v < 0n) v += N;
  return v > NHALF ? N - v : v;
}

export function encElem(z) {
  return bigToBytes(canon(z), ELEM_BYTES);
}

export function decElem(bytes) {
  if (bytes.length !== ELEM_BYTES) throw new Error('group element must be 256 bytes');
  const z = bytesToBig(bytes);
  if (z === 0n || z > NHALF) throw new Error('non-canonical group element');
  return z;
}

export function modpow(b, e, m) {
  let base = b % m;
  if (base < 0n) base += m;
  let result = 1n;
  const s = e.toString(2);
  for (let i = 0; i < s.length; i++) {
    result = (result * result) % m;
    if (s.charCodeAt(i) === 49) result = (result * base) % m;
  }
  return result;
}

function sieve(limit) {
  const isC = new Uint8Array(limit + 1);
  const ps = [];
  for (let i = 2; i <= limit; i++) {
    if (!isC[i]) {
      ps.push(i);
      for (let j = i * i; j <= limit; j += i) isC[j] = 1;
    }
  }
  return ps;
}
const SMALL_PRIMES = sieve(2000).map(BigInt);
const MR_BASES = SMALL_PRIMES.slice(0, 20);

// Deterministic function of n (fixed bases), so prover and verifier agree on l.
export function isProbablePrime(n) {
  if (n < 2n) return false;
  for (const p of SMALL_PRIMES) {
    if (n === p) return true;
    if (n % p === 0n) return false;
  }
  let d = n - 1n;
  let s = 0;
  while ((d & 1n) === 0n) { d >>= 1n; s++; }
  outer: for (const a of MR_BASES) {
    let x = modpow(a, d, n);
    if (x === 1n || x === n - 1n) continue;
    for (let r = 1; r < s; r++) {
      x = (x * x) % n;
      if (x === n - 1n) continue outer;
    }
    return false;
  }
  return true;
}

// x = HG(s): 9 SHA-256 blocks (2304 bits) reduced mod N, then canonicalized.
export async function hashToGroup(seed) {
  const blocks = [];
  for (let u = 0; u < 9; u++) blocks.push(await H(DOM.HG, seed, u8(u)));
  const x = canon(bytesToBig(concat(...blocks)) % N);
  if (x <= 1n) throw new Error('degenerate group element');
  return x;
}

// Fiat-Shamir challenge: first 256-bit prime of the form H(HP||<T>||x||y||<c>) | 2^255 | 1.
export async function hashToPrime(x, y, T) {
  const xb = encElem(x);
  const yb = encElem(y);
  const Tb = u64be(T);
  for (let c = 0; c < 1 << 16; c++) {
    const L = bytesToBig(await H(DOM.HP, Tb, xb, yb, u32be(c))) | (1n << 255n) | 1n;
    if (isProbablePrime(L)) return { l: L, c };
  }
  throw new Error('no prime found');
}

// Number of checkpoints vs. final-product cost: minimize floor(T/k) + 2^(k+1)
// under a memory cap; 0 means "use long division" (no memory, ~1.5 T operations).
export function chooseKappa(T, maxCheckpoints = 1 << 17) {
  let best = 0;
  let bestCost = Infinity;
  for (let k = 1; k <= 20; k++) {
    const m = Math.floor(T / k);
    if (m > maxCheckpoints) continue;
    const cost = m + 2 ** (k + 1);
    if (cost < bestCost) { bestCost = cost; best = k; }
  }
  return best === 0 || bestCost > 1.5 * T ? 0 : best;
}

// Parameters of the proof for any T: digits in base 2^kappa and one checkpoint stored every
// gamma, at most maxCheckpoints in all. While every checkpoint fits, gamma = 1 and kappa is the
// one of chooseKappa, so that short delays are proved exactly as before. For a long delay the
// proof costs about floor(T/kappa) + gamma 2^(kappa+1) multiplications (BEACON.md §5), a few per
// cent of the evaluation. kappa = 0 means long division.
export function chooseProofParams(T, maxCheckpoints = 1 << 17) {
  const k1 = chooseKappa(T, maxCheckpoints);
  if (k1 > 0) return { kappa: k1, gamma: 1 };
  let best = { kappa: 0, gamma: 1 };
  let bestCost = Infinity;
  for (let k = 1; k <= 20; k++) {
    const m = Math.floor(T / k);
    if (m === 0) continue;
    const gamma = Math.ceil(m / maxCheckpoints);
    const cost = m + gamma * (2 ** (k + 1) + k);
    if (cost < bestCost) { bestCost = cost; best = { kappa: k, gamma }; }
  }
  return bestCost > 1.5 * T ? { kappa: 0, gamma: 1 } : best;
}

// Group operations of the proof chosen by chooseProofParams (to estimate its duration).
export function proofCost(T, maxCheckpoints = 1 << 17) {
  const { kappa, gamma } = chooseProofParams(T, maxCheckpoints);
  if (kappa === 0) return 1.5 * T;
  return Math.floor(T / kappa) + gamma * (2 ** (kappa + 1) + kappa);
}

// y = x^(2^T); when kappa > 0 stores the checkpoints C_i = x^(2^(kappa*i)) for i < floor(T/kappa)
// with i a multiple of gamma (all of them when gamma = 1), at position i/gamma.
export function evaluate(x, T, { kappa = 0, gamma = 1, onProgress = null, progressEvery = 1 << 13 } = {}) {
  const m = kappa > 0 ? Math.floor(T / kappa) : 0;
  const stored = kappa > 0 ? Math.ceil(m / gamma) : 0;
  const cps = kappa > 0 ? new Array(stored) : null;
  const step = kappa * gamma;
  let z = x;
  let nextCp = 0;
  for (let t = 0; t < T; t++) {
    if (t === nextCp && cps) {
      const j = t / step;
      if (j < stored) cps[j] = z;
      nextCp += step;
    }
    z = (z * z) % N;
    if (onProgress && (t + 1) % progressEvery === 0) onProgress(t + 1, T);
  }
  if (onProgress) onProgress(T, T);
  return { y: canon(z), checkpoints: cps };
}

// pi = prod_i C_i^{d_i}, d_i = floor(2^k (2^(T-k(i+1)) mod l) / l), grouped by digit value.
function proveFromCheckpoints(l, T, C, kappa) {
  const m = C.length;
  const K = BigInt(kappa);
  const B = 1 << kappa;
  const Y = new Array(B).fill(1n);
  let r = (1n << BigInt(T - kappa * m)) % l;
  for (let i = m - 1; i >= 0; i--) {
    const t = r << K;
    const d = Number(t / l);
    r = t % l;
    if (d !== 0) Y[d] = (Y[d] * C[i]) % N;
  }
  let S = 1n;
  let R = 1n;
  for (let d = B - 1; d >= 1; d--) {
    if (Y[d] !== 1n) S = (S * Y[d]) % N;
    if (S !== 1n) R = (R * S) % N;
  }
  return R;
}

// The same product with one checkpoint in gamma: C_{a gamma + b} = C'_a^(2^(kappa b)), so
// pi = prod_b P_b^(2^(kappa b)) with P_b = prod_a C'_a^{d_{a gamma + b}}, by Horner's rule in b.
// The digits d_i = floor(2^kappa r_i / l), r_i = 2^(T-kappa(i+1)) mod l, are recomputed in each
// pass, multiplying r_i by 2^(kappa gamma) mod l to go from i to i - gamma.
function proveFromSparseCheckpoints(l, T, C, kappa, gamma, onProgress = null) {
  const m = Math.floor(T / kappa);
  const K = BigInt(kappa);
  const B = 1 << kappa;
  const jump = modpow(2n, BigInt(kappa * gamma), l);
  let acc = 1n;
  for (let b = gamma - 1; b >= 0; b--) {
    for (let s = 0; s < kappa; s++) acc = (acc * acc) % N;
    const aMax = Math.floor((m - 1 - b) / gamma);
    if (aMax >= 0) {
      const Y = new Array(B).fill(1n);
      let r = modpow(2n, BigInt(T - kappa * (aMax * gamma + b + 1)), l);
      for (let a = aMax; a >= 0; a--) {
        const d = Number((r << K) / l);
        if (d !== 0) Y[d] = (Y[d] * C[a]) % N;
        r = (r * jump) % l;
      }
      let S = 1n;
      let R = 1n;
      for (let d = B - 1; d >= 1; d--) {
        if (Y[d] !== 1n) S = (S * Y[d]) % N;
        if (S !== 1n) R = (R * S) % N;
      }
      acc = (acc * R) % N;
    }
    if (onProgress) onProgress(gamma - b, gamma);
  }
  return acc;
}

// Long division of 2^T by l: invariant pi = x^floor(2^i / l), r = 2^i mod l.
function proveLongDivision(x, l, T, onProgress, progressEvery = 1 << 13) {
  let pi = 1n;
  let r = 1n;
  for (let i = 0; i < T; i++) {
    r <<= 1n;
    pi = (pi * pi) % N;
    if (r >= l) { r -= l; pi = (pi * x) % N; }
    if (onProgress && (i + 1) % progressEvery === 0) onProgress(i + 1, T);
  }
  return pi;
}

export async function prove(x, y, T, checkpoints, kappa, onProgress = null, gamma = 1) {
  const { l } = await hashToPrime(x, y, T);
  let pi;
  if (!checkpoints || kappa === 0) pi = proveLongDivision(x, l, T, onProgress);
  else if (gamma > 1) pi = proveFromSparseCheckpoints(l, T, checkpoints, kappa, gamma, onProgress);
  else pi = proveFromCheckpoints(l, T, checkpoints, kappa);
  return { pi: canon(pi), l };
}

export async function evalProve(x, T, { kappa, gamma = 1, onEval = null, onProve = null } = {}) {
  const p = kappa === undefined ? chooseProofParams(T) : { kappa, gamma };
  const t0 = now();
  const { y, checkpoints } = evaluate(x, T, { kappa: p.kappa, gamma: p.gamma, onProgress: onEval });
  const t1 = now();
  const { pi, l } = await prove(x, y, T, checkpoints, p.kappa, onProve, p.gamma);
  const t2 = now();
  return { y, pi, l, kappa: p.kappa, gamma: p.gamma, evalMs: t1 - t0, proveMs: t2 - t1 };
}

// Accept iff |pi^l * x^(2^T mod l)| = y, with y and pi canonical.
export async function verify(x, y, pi, T) {
  const t0 = now();
  if (y <= 0n || y > NHALF || pi <= 0n || pi > NHALF) return { ok: false, reason: 'non-canonical element', ms: now() - t0 };
  const { l } = await hashToPrime(x, y, T);
  const r = modpow(2n, BigInt(T), l);
  const lhs = canon((modpow(pi, l, N) * modpow(x, r, N)) % N);
  return { ok: lhs === y, l, ms: now() - t0, reason: lhs === y ? null : 'proof equation fails' };
}

// Modular squarings per second on this device.
export function benchSquarings(ms = 600) {
  let z = canon(0x1234567890abcdefn ** 40n);
  let n = 0;
  const t0 = now();
  let t = t0;
  while (t - t0 < ms) {
    for (let i = 0; i < 512; i++) z = (z * z) % N;
    n += 512;
    t = now();
  }
  return n / ((t - t0) / 1000);
}
