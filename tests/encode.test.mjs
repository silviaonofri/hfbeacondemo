import test from 'node:test';
import assert from 'node:assert/strict';
import { decCmp, tokenStream, mergeStreams, readingFromTrades } from '../docs/js/core/encode.js';
import { prng, python, syntheticTrades } from './helpers.mjs';
import { pack, unpack, enc, bitsToString } from '../docs/js/core/bits.js';
import { TOKENS } from '../docs/js/core/params.js';

test('exact decimal comparison', () => {
  const rand = prng(7);
  assert.equal(decCmp('80267.35000000', '80267.35'), 0);
  assert.equal(decCmp('0.25120000', '0.2512'), 0);
  assert.equal(decCmp('0.25120001', '0.2512'), 1);
  assert.equal(decCmp('9.9', '10.0'), -1);
  assert.equal(decCmp('0010.5', '10.50'), 0);
  for (let i = 0; i < 20000; i++) {
    const a = (rand() * 1e5).toFixed(Math.floor(rand() * 9));
    const b = rand() < 0.2 ? a : (rand() * 1e5).toFixed(Math.floor(rand() * 9));
    const want = Math.sign(Number(a) - Number(b));
    assert.equal(decCmp(a, b), want, `${a} vs ${b}`);
  }
});

test('heap merge matches the heapq.merge of the paper\'s analysis code, including ties', () => {
  const rand = prng(11);
  for (let rep = 0; rep < 30; rep++) {
    const k = 1 + Math.floor(rand() * 11);
    const streams = [];
    for (let j = 0; j < k; j++) {
      const n = Math.floor(rand() * 60);
      const T = [];
      const bits = [];
      let t = 1000;
      for (let i = 0; i < n; i++) {
        t += rand() < 0.4 ? 0 : Math.floor(rand() * 3); // many equal timestamps
        T.push(t);
        bits.push(rand() < 0.5 ? 1 : 0);
      }
      streams.push({ T, bits });
    }
    const js = bitsToString(mergeStreams(streams).bits);
    const py = python('merge_ref.py', JSON.stringify({ streams: streams.map((s) => s.T.map((t, i) => [t, s.bits[i]])) })).trim();
    assert.equal(js, py, `rep ${rep}`);
  }
});

test('aggregate trades give the same bits as raw trades', () => {
  const rand = prng(5);
  // raw trades: taker orders that fill one or more price levels at one instant
  const raw = [];
  let id = 1;
  let t = 1000;
  let p = 10000;
  for (let o = 0; o < 400; o++) {
    t += 1 + Math.floor(rand() * 20);
    const dir = rand() < 0.5 ? 1 : -1;
    const levels = 1 + Math.floor(rand() * 3);
    for (let L = 0; L < levels; L++) {
      const fills = 1 + Math.floor(rand() * 4);
      for (let f = 0; f < fills; f++) raw.push({ id: id++, p: (p / 100).toFixed(8), T: t, order: o });
      if (L < levels - 1) p += dir;
    }
    if (rand() < 0.3) p += rand() < 0.5 ? 1 : -1;
  }
  // Binance rule: same taker order, same price, same time -> one aggregate trade
  const agg = [];
  for (const r of raw) {
    const last = agg[agg.length - 1];
    if (last && last.order === r.order && last.p === r.p && last.T === r.T) continue;
    agg.push({ a: agg.length + 1, p: r.p, T: r.T, order: r.order });
  }
  const sRaw = tokenStream({ pred: null, trades: raw.map((r) => ({ a: r.id, p: r.p, T: r.T })) });
  const sAgg = tokenStream({ pred: null, trades: agg });
  assert.deepEqual(sAgg.bits, sRaw.bits);
  assert.deepEqual(sAgg.T, sRaw.T);
  assert.ok(sAgg.bits.length > 100);
});

test('pack / unpack / enc are injective and reject padding', () => {
  const rand = prng(3);
  for (let N = 0; N < 70; N++) {
    const b = Uint8Array.from({ length: N }, () => (rand() < 0.5 ? 1 : 0));
    assert.deepEqual(unpack(pack(b), N), b);
    assert.equal(enc(b).length, 8 + Math.ceil(N / 8));
  }
  assert.throws(() => unpack(new Uint8Array([0b10000001]), 7));
  // 0 and 00 differ only through the length prefix
  assert.notDeepEqual(enc(new Uint8Array([0])), enc(new Uint8Array([0, 0])));
});

test('window reading: predecessor, window bounds, statistics', () => {
  const rand = prng(9);
  const t0 = 1_700_000_100_000;
  const t1 = t0 + 300_000;
  const perToken = TOKENS.map((s, j) => {
    const all = syntheticTrades(rand, { startId: 10_000 * (j + 1), t0: t0 - 2000, count: 3000 });
    const inWin = all.filter((x) => x.T >= t0 && x.T < t1);
    const pred = all[all.indexOf(inWin[0]) - 1];
    return { pred, trades: inWin };
  });
  const r = readingFromTrades(TOKENS, perToken, t0, t1);
  assert.deepEqual(r.issues, []);
  assert.equal(r.bits.length, r.stats.reduce((s, x) => s + x.bits, 0));
  for (let i = 1; i < r.ts.length; i++) assert.ok(r.ts[i] >= r.ts[i - 1]);
  // dropping one record is reported as an issue
  const broken = perToken.map((x) => ({ ...x, trades: [...x.trades] }));
  broken[3].trades.splice(10, 1);
  const r2 = readingFromTrades(TOKENS, broken, t0, t1);
  assert.ok(r2.issues.some((s) => s.includes('missing record')));
});
