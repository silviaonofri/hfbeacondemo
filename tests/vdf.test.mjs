import test from 'node:test';
import assert from 'node:assert/strict';
import { N, canon, modpow, isProbablePrime, hashToGroup, hashToPrime, evaluate, prove, verify, chooseKappa, chooseProofParams, proofCost, evalProve } from '../docs/js/core/vdf.js';
import { utf8 } from '../docs/js/core/bytes.js';
import { sha256 } from '../docs/js/core/hash.js';

test('RSA-2048 constant', () => {
  assert.equal(N.toString().length, 617);
  assert.equal(N.toString(2).length, 2048);
  assert.ok(N.toString().startsWith('2519590847565789349402718324004839857142928212620403202777713783604366202070'));
  assert.ok(N.toString().endsWith('564391212010397122822120720357'));
});

test('modpow and primality', () => {
  for (const [b, e, m] of [[3n, 200n, 1000003n], [2n, 0n, 7n], [10n, 65537n, N]]) {
    let r = 1n;
    if (m < 2000000n) { for (let i = 0n; i < e; i++) r = (r * b) % m; assert.equal(modpow(b, e, m), r); }
  }
  assert.equal(modpow(5n, 3n, 13n), 125n % 13n);
  const primes = [2n, 3n, 65537n, (1n << 127n) - 1n, (1n << 255n) - 19n, (1n << 521n) - 1n];
  const composites = [1n, 561n, 41041n, 825265n, 321197185n, ((1n << 127n) - 1n) * ((1n << 61n) - 1n), 3215031751n];
  for (const p of primes) assert.ok(isProbablePrime(p), String(p));
  for (const c of composites) assert.ok(!isProbablePrime(c), String(c));
});

test('hash to group and to prime', async () => {
  const s = await sha256(utf8('seed'));
  const x = await hashToGroup(s);
  assert.ok(x > 1n && x <= (N - 1n) / 2n);
  assert.equal(x, await hashToGroup(s));
  const { l } = await hashToPrime(x, canon(x * x), 1000);
  assert.equal(l.toString(2).length, 256);
  assert.ok(isProbablePrime(l));
});

test('evaluation, both proof algorithms, verification', async () => {
  const x = await hashToGroup(await sha256(utf8('vdf test')));
  for (const T of [1, 2, 3, 17, 64, 1000, 5003]) {
    const ref = evaluate(x, T, { kappa: 0 }).y;
    let z = x;
    for (let i = 0; i < T; i++) z = (z * z) % N;
    assert.equal(ref, canon(z));
    const longDiv = await prove(x, ref, T, null, 0);
    for (const kappa of [1, 2, 3, 5, 7, 12]) {
      if (Math.floor(T / kappa) === 0) continue;
      const { y, checkpoints } = evaluate(x, T, { kappa });
      assert.equal(y, ref);
      const { pi } = await prove(x, y, T, checkpoints, kappa);
      assert.equal(pi, longDiv.pi, `T=${T} kappa=${kappa}`);
    }
    const v = await verify(x, ref, longDiv.pi, T);
    assert.ok(v.ok, `verify T=${T}`);
    // wrong output, wrong proof, wrong delay
    assert.ok(!(await verify(x, canon(ref + 1n), longDiv.pi, T)).ok);
    assert.ok(!(await verify(x, ref, canon(longDiv.pi * 2n), T)).ok);
    assert.ok(!(await verify(x, ref, longDiv.pi, T + 1)).ok);
    // the quotient by {+1,-1}: N - y is the same class but not canonical
    assert.ok(!(await verify(x, N - ref, longDiv.pi, T)).ok);
  }
});

test('choice of kappa and evalProve', async () => {
  assert.equal(chooseKappa(1 << 20), 12);
  assert.equal(chooseKappa(1 << 24), 0);
  const x = await hashToGroup(await sha256(utf8('evalProve')));
  const r = await evalProve(x, 1 << 12);
  assert.ok((await verify(x, r.y, r.pi, 1 << 12)).ok);
});

test('proof parameters: short delays as before, long delays with sparse checkpoints', () => {
  for (const T of [1, 17, 1000, 1 << 16, 1 << 20, 1 << 21]) {
    const p = chooseProofParams(T);
    assert.deepEqual(p, { kappa: chooseKappa(T), gamma: 1 }, `T=${T}`);
  }
  for (const T of [1 << 24, 3.3e9, 2 ** 36]) {
    const { kappa, gamma } = chooseProofParams(T);
    assert.ok(kappa >= 10 && kappa <= 16 && gamma > 1, `T=${T}: kappa=${kappa} gamma=${gamma}`);
    assert.ok(Math.ceil(Math.floor(T / kappa) / gamma) <= 1 << 17, 'at most 2^17 stored checkpoints');
    assert.ok(proofCost(T) < 0.1 * T, `proof below 10% of the evaluation at T=${T}: ${proofCost(T) / T}`);
  }
});

test('the proof from sparse checkpoints equals the proof from all of them', async () => {
  for (const [T, maxCp] of [[1 << 12, 64], [10007, 50], [5000, 7], [4097, 300]]) {
    const x = await hashToGroup(await sha256(utf8('sparse ' + T)));
    const p = chooseProofParams(T, maxCp);
    assert.ok(p.gamma > 1, `T=${T} maxCp=${maxCp} gives gamma=${p.gamma}`);
    const { y, checkpoints } = evaluate(x, T, { kappa: p.kappa, gamma: p.gamma });
    assert.ok(checkpoints.length <= maxCp);
    let progress = 0;
    const sparse = await prove(x, y, T, checkpoints, p.kappa, (done, total) => { progress = done / total; }, p.gamma);
    assert.equal(progress, 1);
    const ref = await prove(x, y, T, null, 0);
    assert.equal(sparse.pi, ref.pi, `T=${T}`);
    assert.ok((await verify(x, y, sparse.pi, T)).ok);
    for (const gamma of [2, 3, 5]) {
      const kappa = 3;
      const e = evaluate(x, T, { kappa, gamma });
      assert.equal(e.y, y);
      assert.equal((await prove(x, y, T, e.checkpoints, kappa, null, gamma)).pi, ref.pi, `T=${T} kappa=3 gamma=${gamma}`);
    }
  }
  const x = await hashToGroup(await sha256(utf8('evalProve sparse')));
  const r = await evalProve(x, 3000, { kappa: 4, gamma: 6 });
  assert.equal(r.gamma, 6);
  assert.ok((await verify(x, r.y, r.pi, 3000)).ok);
});
