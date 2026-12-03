// The example pulse of the website (docs/example/pulse.json) is a run of the demo: its parameters
// are those that the Run form builds for its window, and the record passes every check.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';
import { makeParams, paramsId, genesisSeed, TOKENS } from '../docs/js/core/params.js';
import { checkRecord } from '../docs/js/core/protocol.js';
import { canonicalJSON, toHex } from '../docs/js/core/bytes.js';

const { params, record } = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'example', 'pulse.json'), 'utf8'));

test('the example has the parameters of a run of its epoch', async () => {
  const mine = makeParams({ startEpoch: record.epoch, tauS: params.tau_s, T: params.T, tokens: [...TOKENS].reverse() });
  assert.equal(canonicalJSON(mine), canonicalJSON(params));
  const pid = await paramsId(params);
  assert.equal(record.params_id, toHex(pid));
  assert.equal(record.seed_prev, toHex(await genesisSeed(pid)));
});

test('the example record passes every check', async () => {
  const pid = await paramsId(params);
  const r = await checkRecord(record, { params, pid, prevSeedHex: null });
  assert.ok(r.ok, JSON.stringify(r.checks.filter((c) => c.status !== 'pass')));
  assert.equal(r.checks.filter((c) => c.status === 'pass').length, 8);
});

test('a forged value is rejected', async () => {
  const pid = await paramsId(params);
  const forged = { ...record, value: record.value.replace(/^./, (c) => (c === '0' ? '1' : '0')) };
  const r = await checkRecord(forged, { params, pid, prevSeedHex: null });
  assert.equal(r.ok, false);
  assert.equal(r.checks.find((c) => c.name === 'value').status, 'fail');
});
