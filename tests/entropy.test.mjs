import test from 'node:test';
import assert from 'node:assert/strict';
import { entropyRate, blockLength, gate } from '../docs/js/core/entropy.js';
import { prng, python, markovBits } from './helpers.mjs';
import { bitsToString } from '../docs/js/core/bits.js';

test('block length equals the floating-point formula of the paper pipeline', () => {
  for (let N = 4; N < 1 << 20; N++) {
    assert.equal(blockLength(N), Math.trunc(Math.log(N) / Math.log(2) / 2));
  }
});

test('estimator matches entropy_rate of the paper\'s analysis code (Algorithm 1)', () => {
  const rand = prng(42);
  const cases = [];
  for (const N of [4, 5, 7, 16, 17, 100, 255, 256, 257, 1000, 1023, 1024, 4096, 7672, 12000]) {
    for (const q of [0.5, 0.3, 0.7, 0.9]) cases.push(markovBits(rand, N, q));
  }
  cases.push(new Uint8Array(500).fill(1));
  cases.push(Uint8Array.from({ length: 600 }, (_, i) => i % 2));
  const out = python('entropy_ref.py', cases.map((b) => bitsToString(b)).join('\n') + '\n').trim().split('\n');
  assert.equal(out.length, cases.length);
  cases.forEach((b, i) => {
    const [hp, sp] = out[i].split(' ').map(Number);
    const r = entropyRate(b);
    assert.ok(Math.abs(r.h - hp) <= 1e-12 * Math.max(1, hp), `h mismatch case ${i}: ${r.h} vs ${hp}`);
    assert.ok(Math.abs(r.sigma - sp) <= 1e-9 * Math.max(1e-6, sp) + 1e-15, `sigma mismatch case ${i}: ${r.sigma} vs ${sp}`);
    assert.ok(Math.abs(r.Eminus - b.length * (hp - 3 * sp)) < 1e-6);
  });
});

test('undefined below four bits and gate logic', () => {
  assert.equal(entropyRate(new Uint8Array(3)).undefined, true);
  const est = entropyRate(markovBits(prng(1), 2000));
  assert.ok(est.Eminus > 512);
  assert.deepEqual(gate({ eta: 512, est }), { g: 1, reason: null });
  assert.equal(gate({ eta: Math.ceil(est.Eminus) + 1, est }).g, 0);
  const low = entropyRate(new Uint8Array(4000).fill(1));
  assert.equal(low.h, 0);
  assert.match(gate({ eta: 512, est: low }).reason, /< η = 512/);
  assert.match(gate({ eta: 512, est: entropyRate(new Uint8Array(3)) }).reason, /too short/);
});
