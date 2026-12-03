// The basic beacon of the paper (§4.4): the publisher reads the window, the circuit breaker
// checks the estimated entropy of the string, and the string is hashed into a seed, delayed
// by a verifiable delay function and hashed again into the value of the epoch:
//
//   s_e = H(D1 ‖ ⟨e⟩ ‖ s_{e−1} ‖ enc(b))   (y_e, π_e) = Eval(pp, s_e)   B_e = H(D2 ‖ ⟨e⟩ ‖ s_e ‖ y_e)
//
// Also the record of an epoch, its summary, and the two checks a verifier runs (BEACON.md §6).
import { u64be, toHex, fromHex, toB64, fromB64 } from './bytes.js';
import { H, sha256, DOM } from './hash.js';
import { enc, bitsToB64, bitsFromB64, bitsEqual } from './bits.js';
import { entropyRate, gate } from './entropy.js';
import { hashToGroup, encElem, decElem, verify as vdfVerify } from './vdf.js';
import { genesisSeed, epochWindow, SOFTWARE } from './params.js';
import { editDistance } from './editdistance.js';

export const RECORD_FORMAT = 'uhf-beacon-pulse/2';
export const VDF_SCHEME = 'wesolowski/rsa-2048/pm1/sha-256';

const iso = (ms) => new Date(ms).toISOString();

// Seed of the epoch: from the string when the gate is open, otherwise the chain only advances.
export async function computeSeed(e, sPrev, g, bits) {
  return g ? H(DOM.D1, u64be(e), sPrev, enc(bits)) : H(DOM.D0, u64be(e), sPrev);
}

export async function computeValue(e, s, y) {
  return H(DOM.D2, u64be(e), s, encElem(y));
}

export function gateStats(est, gt, params) {
  const ok = est && !est.undefined;
  return {
    N: est ? est.N : 0,
    k: ok ? est.k : null,
    h: ok ? est.h : null,
    sigma_h: ok ? est.sigma : null,
    E: ok ? est.E : null,
    E_minus: ok ? est.Eminus : null,
    eta: params.eta,
    margin_sigma: params.margin_sigma,
    g: gt.g,
    reason: gt.reason,
  };
}

// The string of a record.
export function recordBits(rec) {
  return bitsFromB64(rec.reading.bits, rec.reading.N);
}

// One epoch end to end. reading: { bits, stats, issues, source, readAt } as built by
// readingFromTrades; vdf(x, T) must return { y, pi, kappa, evalMs, proveMs }.
export async function runEpoch({ params, pid, e, sPrev, reading, vdf, onStep = () => {} }) {
  const [t0, t1] = epochWindow(params, e);
  const timing = { window_closed: iso(t1) };
  const bits = reading.bits;
  const est = entropyRate(bits, params.margin_sigma);
  const gt = gate({ eta: params.eta, est });
  onStep('gate', { est, gt });
  const s = await computeSeed(e, sPrev, gt.g, bits);
  onStep('seed', s);
  let vdfOut = null;
  let value = null;
  if (gt.g) {
    const x = await hashToGroup(s);
    timing.vdf_start = iso(Date.now());
    const r = await vdf(x, params.T);
    timing.vdf_end = iso(Date.now());
    value = await computeValue(e, s, r.y);
    vdfOut = { scheme: VDF_SCHEME, T: params.T, y: toB64(encElem(r.y)), pi: toB64(encElem(r.pi)), kappa: r.kappa, eval_ms: Math.round(r.evalMs), prove_ms: Math.round(r.proveMs) };
    onStep('value', value);
  }
  timing.published = iso(Date.now());
  return {
    format: RECORD_FORMAT,
    params_id: toHex(pid),
    epoch: e,
    window: { start_ms: t0, end_ms: t1, start: iso(t0), end: iso(t1) },
    reading: {
      source: reading.source || null,
      read_at: reading.readAt || null,
      N: bits.length,
      bits: bitsToB64(bits),
      digest: toHex(await sha256(enc(bits))),
      per_token: reading.stats || null,
      issues: reading.issues || [],
    },
    gate: gateStats(est, gt, params),
    seed_prev: toHex(sPrev),
    seed: toHex(s),
    vdf: vdfOut,
    value: value ? toHex(value) : null,
    timing,
    software: SOFTWARE,
  };
}

// Compact summary kept in latest.json and in the daily index.
export function summarize(rec) {
  return {
    epoch: rec.epoch,
    start: rec.window.start,
    N: rec.gate.N,
    E_minus: rec.gate.E_minus === null ? null : Math.round(rec.gate.E_minus * 10) / 10,
    g: rec.gate.g,
    value: rec.value,
    seed: rec.seed,
    published: rec.timing && rec.timing.published,
  };
}

// Check 1, the record against itself (no market data): window, link to the previous seed,
// circuit breaker on the published string, seed, proof of the delay function, value.
// prevSeedHex is the seed of pulse e−1 (null if not available); at start_epoch the genesis
// seed is used.
export async function checkRecord(rec, { params, pid, prevSeedHex = null }) {
  const checks = [];
  const add = (name, status, detail = '') => checks.push({ name, status, detail });
  let fatal = false;
  if (rec.format !== RECORD_FORMAT) { add('format', 'fail', `${rec.format}, expected ${RECORD_FORMAT}`); fatal = true; }
  if (rec.params_id !== toHex(pid)) { add('parameters', 'fail', 'params_id differs from params.json'); fatal = true; }
  else add('parameters', 'pass', 'params_id = H(PP ‖ params)');
  if (fatal) return { ok: false, checks, bits: null, vdf: null };
  const [t0, t1] = epochWindow(params, rec.epoch);
  add('window', rec.window.start_ms === t0 && rec.window.end_ms === t1 ? 'pass' : 'fail', `[${iso(t0).slice(0, 10)} ${iso(t0).slice(11, 19)}, ${iso(t1).slice(11, 19)}) UTC = [eτ, (e+1)τ)`);

  // chain link
  const sPrev = fromHex(rec.seed_prev);
  if (rec.epoch === params.start_epoch) {
    const g0 = toHex(await genesisSeed(pid));
    add('chain link', g0 === rec.seed_prev ? 'pass' : 'fail', 'first epoch: s_{e₀−1} = H(G0 ‖ pid)');
  } else if (prevSeedHex) {
    add('chain link', prevSeedHex === rec.seed_prev ? 'pass' : 'fail', 's_{e−1} equals the seed of pulse e−1');
  } else add('chain link', 'skip', 'pulse e−1 not available');

  // the published string
  let bits = null;
  try {
    bits = recordBits(rec);
    const digest = toHex(await sha256(enc(bits)));
    add('string', digest === rec.reading.digest ? 'pass' : 'fail', `${bits.length} bits, SHA-256(enc b) = ${digest.slice(0, 16)}…`);
  } catch (err) {
    add('string', 'fail', 'undecodable: ' + err.message);
    return { ok: false, checks, bits: null, vdf: null };
  }
  const est = entropyRate(bits, params.margin_sigma);
  const gt = gate({ eta: params.eta, est });
  add('gate', gt.g === rec.gate.g ? 'pass' : 'fail', !est.undefined ? `E⁻ = ${est.Eminus.toFixed(1)} ${est.Eminus >= params.eta ? '≥' : '<'} η = ${params.eta}, so g = ${gt.g}` : `g = ${gt.g}`);
  const s = await computeSeed(rec.epoch, sPrev, gt.g, bits);
  add('seed', toHex(s) === rec.seed ? 'pass' : 'fail', gt.g ? 's_e = H(D1 ‖ ⟨e⟩ ‖ s_{e−1} ‖ enc(b))' : 's_e = H(D0 ‖ ⟨e⟩ ‖ s_{e−1})');
  let vdfRes = null;
  if (gt.g) {
    if (!rec.vdf || rec.vdf.T !== params.T) add('delay function', 'fail', 'missing VDF output or wrong T');
    else {
      try {
        const x = await hashToGroup(s);
        const y = decElem(fromB64(rec.vdf.y));
        const pi = decElem(fromB64(rec.vdf.pi));
        vdfRes = await vdfVerify(x, y, pi, params.T);
        add('delay function', vdfRes.ok ? 'pass' : 'fail', `Wesolowski proof for T = 2^${Math.log2(params.T)} squarings, checked in ${vdfRes.ms.toFixed(1)} ms`);
        const B = await computeValue(rec.epoch, s, y);
        add('value', toHex(B) === rec.value ? 'pass' : 'fail', 'B_e = H(D2 ‖ ⟨e⟩ ‖ s_e ‖ y_e)');
      } catch (err) {
        add('delay function', 'fail', err.message);
      }
    }
  } else add('value', rec.value === null ? 'pass' : 'fail', 'refusal: no value is published when g = 0');
  const ok = checks.every((c) => c.status !== 'fail');
  return { ok, checks, bits, vdf: vdfRes };
}

// Check 2, the audit of the basic version (paper, Proposition 1). The verifier reads
// the window itself, obtaining b_V, forms s_V = H(D1 ‖ ⟨e⟩ ‖ s_{e−1} ‖ enc(b_V)) and answers
// yes iff Vf(pp, s_V, y_e, π_e) = 1 and B_e = H(D2 ‖ ⟨e⟩ ‖ s_V ‖ y_e). For a refusal it
// answers yes iff its own reading fails the circuit breaker too. The edit distance between
// b_V and the published string explains a negative answer: when two honest readings may
// differ (ε > 0), an honest publisher can be told no (Proposition 2).
export async function auditWithReading(rec, bV, { params }) {
  const sPrev = fromHex(rec.seed_prev);
  const estV = entropyRate(bV, params.margin_sigma);
  const gV = gate({ eta: params.eta, est: estV });
  const published = recordBits(rec);
  const same = bitsEqual(bV, published);
  const distance = same ? { d: 0, exact: true } : editDistance(bV, published);
  const digestV = toHex(await sha256(enc(bV)));
  let vdfOk = null;
  let valueOk = null;
  let accept;
  if (rec.gate.g) {
    const sV = await computeSeed(rec.epoch, sPrev, 1, bV);
    const y = decElem(fromB64(rec.vdf.y));
    const pi = decElem(fromB64(rec.vdf.pi));
    vdfOk = (await vdfVerify(await hashToGroup(sV), y, pi, params.T)).ok;
    valueOk = toHex(await computeValue(rec.epoch, sV, y)) === rec.value;
    accept = vdfOk && valueOk;
  } else {
    accept = gV.g === 0;
  }
  return { accept, same, distance, digestV, estV, gV, vdfOk, valueOk };
}
