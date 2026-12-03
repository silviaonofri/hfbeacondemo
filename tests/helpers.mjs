import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function prng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function python(script, input) {
  return execFileSync('python3', [path.join(ROOT, 'tests', 'ref', script)], { input, maxBuffer: 1 << 28 }).toString();
}

// Two-state Markov chain bits with persistence q (q = 0.5 is i.i.d. fair).
export function markovBits(rand, N, q = 0.5, p1 = 0.5) {
  const b = new Uint8Array(N);
  b[0] = rand() < p1 ? 1 : 0;
  for (let i = 1; i < N; i++) b[i] = rand() < q ? b[i - 1] : 1 - b[i - 1];
  return b;
}

// Synthetic aggregate trades for one token: a random walk on a tick grid with many
// unchanged prices, as on a real order book.
export function syntheticTrades(rand, { startId = 1000, t0 = 1_700_000_000_000, count = 500, tick = 0.01, price = 100, decimals = 8 } = {}) {
  const out = [];
  let p = Math.round(price / tick);
  let t = t0;
  for (let i = 0; i < count; i++) {
    const r = rand();
    if (r < 0.25) p += 1;
    else if (r < 0.5) p -= 1;
    t += Math.floor(rand() * 40);
    out.push({ a: startId + i, p: (p * tick).toFixed(decimals), T: t });
  }
  return out;
}
