import test from 'node:test';
import assert from 'node:assert/strict';
import { editDistance } from '../docs/js/core/editdistance.js';
import { prng } from './helpers.mjs';

function naive(a, b) {
  const n = a.length;
  const m = b.length;
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const cur = [i];
    for (let j = 1; j <= m; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[m];
}

test('banded distance equals the full dynamic program', () => {
  const rand = prng(13);
  for (let rep = 0; rep < 300; rep++) {
    const n = Math.floor(rand() * 120);
    const a = Uint8Array.from({ length: n }, () => (rand() < 0.5 ? 1 : 0));
    const b = Array.from(a);
    const edits = Math.floor(rand() * 40);
    for (let e = 0; e < edits; e++) {
      const r = rand();
      const pos = Math.floor(rand() * (b.length + 1));
      if (r < 0.33) b.splice(pos, 0, rand() < 0.5 ? 1 : 0);
      else if (r < 0.66 && b.length) b.splice(Math.min(pos, b.length - 1), 1);
      else if (b.length) b[Math.min(pos, b.length - 1)] ^= 1;
    }
    const bb = Uint8Array.from(b);
    const res = editDistance(a, bb, 4096);
    assert.ok(res.exact);
    assert.equal(res.d, naive(a, bb), `rep ${rep}`);
  }
});

test('large strings with a few edits, and the cap', () => {
  const rand = prng(17);
  const a = Uint8Array.from({ length: 20000 }, () => (rand() < 0.5 ? 1 : 0));
  const b = Array.from(a);
  b.splice(100, 1);
  b.splice(5000, 0, 1);
  b[12000] ^= 1;
  const r = editDistance(a, Uint8Array.from(b));
  assert.ok(r.exact && r.d <= 3 && r.d >= 1);
  const c = Uint8Array.from({ length: 20000 }, () => (rand() < 0.5 ? 1 : 0));
  const far = editDistance(a, c, 256);
  assert.equal(far.exact, false);
  assert.ok(far.atLeast > 256);
});
