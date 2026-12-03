import test from 'node:test';
import assert from 'node:assert/strict';
import { TOKENS, canonicalTokens, sameBasket, makeParams, paramsId } from '../docs/js/core/params.js';
import { mergeStreams } from '../docs/js/core/encode.js';
import { toHex } from '../docs/js/core/bytes.js';

test('baskets are sorted, deduplicated and validated', () => {
  assert.deepEqual(canonicalTokens(['ethusdt', 'BTCUSDT', 'ETHUSDT ']), ['BTCUSDT', 'ETHUSDT']);
  assert.deepEqual(canonicalTokens([...TOKENS].reverse()), [...TOKENS]);
  assert.throws(() => canonicalTokens(['BTC-USDT']));
  assert.ok(sameBasket(['ETHUSDT', 'BTCUSDT'], ['BTCUSDT', 'ETHUSDT']));
  assert.ok(!sameBasket(['ETHUSDT'], ['BTCUSDT', 'ETHUSDT']));
});

test('the order in which markets are chosen does not change the beacon', async () => {
  const a = makeParams({ startEpoch: 1, tokens: ['XRPUSDT', 'BTCUSDT', 'ETHUSDT'] });
  const b = makeParams({ startEpoch: 1, tokens: ['ETHUSDT', 'XRPUSDT', 'BTCUSDT'] });
  assert.equal(toHex(await paramsId(a)), toHex(await paramsId(b)));
  // the default basket is already in canonical order, so existing chains keep their params_id
  assert.deepEqual(makeParams({ startEpoch: 1 }).tokens, [...TOKENS]);
});

test('merge handles more than 255 markets', () => {
  const streams = Array.from({ length: 300 }, (_, j) => ({ T: [j, j + 1000], bits: [j % 2, 1 - (j % 2)] }));
  const m = mergeStreams(streams);
  assert.equal(m.bits.length, 600);
  assert.equal(m.tok[299], 299);
  assert.equal(Math.max(...m.tok), 299);
});
