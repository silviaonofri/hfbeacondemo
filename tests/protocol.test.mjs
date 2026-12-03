import test from 'node:test';
import assert from 'node:assert/strict';
import { makeParams, paramsId, genesisSeed, TOKENS, epochWindow } from '../docs/js/core/params.js';
import { runEpoch, checkRecord, auditWithReading, recordBits, computeSeed } from '../docs/js/core/protocol.js';
import { evalProve } from '../docs/js/core/vdf.js';
import { readingFromTrades } from '../docs/js/core/encode.js';
import { prng, syntheticTrades, markovBits } from './helpers.mjs';
import { fromHex, toHex } from '../docs/js/core/bytes.js';
import { bitsToB64, enc } from '../docs/js/core/bits.js';
import { sha256 } from '../docs/js/core/hash.js';

const T = 1 << 10;

async function setup() {
  const e0 = 5_000_000;
  const params = makeParams({ startEpoch: e0, T });
  const pid = await paramsId(params);
  return { params, pid, e0 };
}

function syntheticReading(seed, params, e) {
  const rand = prng(seed);
  const [t0, t1] = epochWindow(params, e);
  const perToken = TOKENS.map((s, j) => {
    const all = syntheticTrades(rand, { startId: 1e6 * (j + 1), t0: t0 - 1000, count: 2500 });
    const inWin = all.filter((x) => x.T >= t0 && x.T < t1);
    return { pred: all[all.indexOf(inWin[0]) - 1], trades: inWin };
  });
  return { ...readingFromTrades(TOKENS, perToken, t0, t1), source: 'synthetic', readAt: new Date().toISOString() };
}

const vdf = (x, TT) => evalProve(x, TT);

async function chain(ctx, epochs) {
  const recs = [];
  let sPrev = await genesisSeed(ctx.pid);
  for (const e of epochs) {
    const rec = await runEpoch({ params: ctx.params, pid: ctx.pid, e, sPrev, reading: syntheticReading(e, ctx.params, e), vdf });
    recs.push(rec);
    sPrev = fromHex(rec.seed);
  }
  return recs;
}

test('a chain of epochs passes both checks, and anybody recomputes it', async () => {
  const ctx = await setup();
  const recs = await chain(ctx, [ctx.e0, ctx.e0 + 1, ctx.e0 + 2]);
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i];
    assert.equal(rec.format, 'uhf-beacon-pulse/2');
    assert.equal(rec.gate.g, 1);
    assert.ok(rec.gate.E_minus > 512);
    assert.match(rec.value, /^[0-9a-f]{64}$/);
    assert.equal(rec.commitments, undefined);
    const c = await checkRecord(rec, { params: ctx.params, pid: ctx.pid, prevSeedHex: i ? recs[i - 1].seed : null });
    assert.ok(c.ok, JSON.stringify(c.checks));
    // the verifier reads the same string: the audit of Proposition 1 of the paper says yes
    const a = await auditWithReading(rec, recordBits(rec), { params: ctx.params });
    assert.ok(a.accept && a.same && a.vdfOk && a.valueOk);
  }
  // no key, no registry: the same parameters and the same market give the same chain
  const fresh = makeParams({ startEpoch: ctx.e0, T });
  const again = await chain({ params: fresh, pid: await paramsId(fresh) }, [ctx.e0, ctx.e0 + 1, ctx.e0 + 2]);
  assert.deepEqual(again.map((r) => r.value), recs.map((r) => r.value));
});

test('tampering with a record is detected by the check of the record', async () => {
  const ctx = await setup();
  const [rec, next] = await chain(ctx, [ctx.e0, ctx.e0 + 1]);
  const check = (r, prev = null) => checkRecord(r, { params: ctx.params, pid: ctx.pid, prevSeedHex: prev });
  assert.ok((await check(rec)).ok);
  // value replaced
  const r1 = structuredClone(rec);
  r1.value = '00'.repeat(32);
  assert.equal((await check(r1)).ok, false);
  // string replaced (digest updated too): the seed no longer matches
  const r2 = structuredClone(rec);
  const other = markovBits(prng(9), rec.reading.N);
  r2.reading.bits = bitsToB64(other);
  r2.reading.digest = toHex(await sha256(enc(other)));
  const c2 = await check(r2);
  assert.equal(c2.ok, false);
  assert.equal(c2.checks.find((c) => c.name === 'seed').status, 'fail');
  // wrong previous seed
  assert.equal((await check(next, '22'.repeat(32))).ok, false);
  assert.equal((await check(next, rec.seed)).ok, true);
  // VDF output replaced
  const r4 = structuredClone(rec);
  r4.vdf.pi = r4.vdf.y;
  assert.equal((await check(r4)).ok, false);
  // a record of another chain
  const r5 = structuredClone(rec);
  r5.params_id = 'ab'.repeat(32);
  assert.equal((await check(r5)).ok, false);
});

test('a reading that differs by one record is told no, even from an honest publisher', async () => {
  const ctx = await setup();
  const [rec] = await chain(ctx, [ctx.e0]);
  const b = recordBits(rec);
  const bV = new Uint8Array([...b.slice(0, 100), ...b.slice(101)]); // the verifier's feed dropped one bit
  const a = await auditWithReading(rec, bV, { params: ctx.params });
  assert.equal(a.accept, false);
  assert.equal(a.same, false);
  assert.deepEqual([a.distance.exact, a.distance.d], [true, 1]);
  assert.equal(a.vdfOk, false);
});

test('a low-entropy window gives a refusal that audits', async () => {
  const ctx = await setup();
  const e = ctx.e0;
  const bits = markovBits(prng(2), 400); // a thin window: at most 400 bits < eta = 512
  const sPrev = await genesisSeed(ctx.pid);
  const rec = await runEpoch({ params: ctx.params, pid: ctx.pid, e, sPrev, reading: { bits, stats: [], issues: [] }, vdf });
  assert.equal(rec.gate.g, 0);
  assert.equal(rec.value, null);
  assert.equal(rec.vdf, null);
  assert.equal(rec.seed, toHex(await computeSeed(e, sPrev, 0, bits)));
  const c = await checkRecord(rec, { params: ctx.params, pid: ctx.pid });
  assert.ok(c.ok, JSON.stringify(c.checks));
  // the verifier's reading is thin too: yes; a rich reading would have opened the gate: no
  assert.equal((await auditWithReading(rec, bits, { params: ctx.params })).accept, true);
  assert.equal((await auditWithReading(rec, markovBits(prng(5), 3000), { params: ctx.params })).accept, false);
});
