// "Run an epoch": the visitor's browser computes one epoch of the basic beacon from a window of
// Binance trades. Each run is a beacon of a single epoch: its parameters (markets, window length
// τ, delay T and the epoch e itself) fix everything else, so whoever replays the same window with
// the same parameters obtains the same value. A reproduction link carries the parameters and the
// value, and the page compares when it is opened.
//
// The delay is a toy one (T = 2^20 squarings, one to a few seconds) or a true one, which lasts
// Δ = Aτ on this device as Assumption 2a of the paper requires. The link of a long delay also
// carries y and π, and its reproduction checks the proof (Proposition 1 of the paper) instead of
// repeating the squarings.
import { CONFIG } from './config.js';
import { $, el, fmtInt, fmtNum, fmtMs, fmtTau, fmtDuration, fmtSci, windowLabel, hexLines, shortHex, downloadJSON, copyText, pow2 } from './dom.js';
import { step, resetRail, kv, callout } from './rail.js';
import { drawRaster, drawMatrix, gauge } from './viz.js';
import { TOKENS, makeParams, paramsId, genesisSeed, epochWindow, sameBasket, canonicalTokens } from '../core/params.js';
import { openTransport, fetchWindow, LiveCollector } from '../core/sources.js';
import { readingFromTrades } from '../core/encode.js';
import { entropyRate } from '../core/entropy.js';
import { runEpoch } from '../core/protocol.js';
import { verify as vdfVerify, decElem, proofCost } from '../core/vdf.js';
import { toHex, fromB64 } from '../core/bytes.js';
import { sha256 } from '../core/hash.js';
import { enc, bitsEqual } from '../core/bits.js';
import { editDistance } from '../core/editdistance.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Binance spot trading started in July 2017: earlier windows have no trades.
const FIRST_MS = Date.UTC(2017, 6, 1);
// Bounds accepted from a link: Binance serves at most one hour per request.
const MAX_TAU_S = 3600;
const MIN_T = 1 << 10;
const MAX_T = 2 ** 36;
// The toy delay, and the delay above which a link carries y and π.
const TOY_T = 1 << 20;
const AUDIT_T = 1 << 22;
// Address parameters of a reproduction link, besides `markets` (kept by the market picker).
const LINK_KEYS = ['e', 'tau', 'T', 'B', 'N', 'd', 'y', 'pi'];

// The parameters of a run of epoch e: a beacon whose first epoch is e, so that its previous seed
// is the genesis seed s_{e−1} = H(G0 ‖ pid) and the value depends only on the parameters and on
// the market.
async function runParams(e, { tauS, T, tokens }) {
  const params = makeParams({ startEpoch: e, tauS, T, tokens });
  const pid = await paramsId(params);
  return { params, pid, sPrev: await genesisSeed(pid) };
}

// The true delay outlasts Δ = Aτ on this device: T = A τ s for the s squarings per second
// measured here, with a margin of 5% for the error of the measurement, rounded up to three
// significant digits.
const TRUE_MARGIN = 1.05;
function trueT(tauS, speed) {
  const x = TRUE_MARGIN * CONFIG.trueA * tauS * speed;
  const p = 10 ** Math.max(0, Math.floor(Math.log10(x)) - 2);
  return Math.max(MIN_T, Math.ceil(x / p) * p);
}

// Duration of the squarings and of the proof of a delay T at s operations per second.
const delaySeconds = (T, s) => ({ evalS: T / s, proveS: proofCost(T) / s });
const tText = (T) => (Number.isInteger(Math.log2(T)) ? pow2(T) : T >= 1e6 ? fmtSci(T) : fmtInt(T));
// x to two significant digits, for ratios
const round2 = (x) => {
  const p = 10 ** Math.max(0, Math.floor(Math.log10(x)) - 1);
  return Math.round(x / p) * p;
};
const rateText = (s) => (s >= 1e6 ? `${fmtNum(s / 1e6, 1)} million` : fmtInt(s));
const durText = (ms) => (ms < 60_000 ? fmtMs(ms) : fmtDuration(ms / 1000));

// base64 in links: the URL-safe alphabet without padding
const toUrl64 = (b) => b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromUrl64 = (u) => {
  const t = u.replace(/-/g, '+').replace(/_/g, '/');
  return t + '='.repeat((4 - (t.length % 4)) % 4);
};

// The run described by the form. at: start time entered for a replay (ms), null for the latest
// closed window. delay: 'toy', 'true' or 'link' (a delay that came with a link); T is null while
// the speed that fixes the true delay is not measured yet.
function formRun(state, mode) {
  let v = $('#run-at').value;
  if (/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(v)) v += ':00';
  const t = v ? Date.parse(v + 'Z') : NaN;
  const tauS = Number($('#run-tau').value);
  const dv = $('#run-T').value;
  const delay = dv === 'toy' || dv === 'true' ? dv : 'link';
  const T = dv === 'toy' ? TOY_T : dv === 'true' ? (state.speed ? trueT(tauS, state.speed) : null) : Number(dv);
  return { mode, tauS, T, delay, tokens: state.markets.tokens, at: Number.isFinite(t) ? t : null };
}

const formEpoch = (f) => (f.mode === 'replay' && f.at !== null ? Math.floor(f.at / (f.tauS * 1000)) : null);

// x describes a pulse to reproduce: { e, tauS, T, tokens, B, N, d, y?, pi? }.
const matches = (x, r) => !!x && x.e === r.e && x.tauS === r.tauS && x.T === r.T && sameBasket(x.tokens, r.tokens);

const isoSeconds = (ms) => new Date(ms).toISOString().slice(0, 19);

function expectationOf(params, rec) {
  const x = {
    e: rec.epoch,
    tauS: params.tau_s,
    T: params.T,
    tokens: [...params.tokens],
    B: rec.value || 'refused',
    N: rec.reading.N,
    d: rec.reading.digest.slice(0, 16),
  };
  if (params.T > AUDIT_T && rec.value && rec.vdf) {
    x.y = rec.vdf.y;
    x.pi = rec.vdf.pi;
  }
  return x;
}

// The address that replays the run of x and compares with its value.
function linkOf(x) {
  const u = new URL(location.href);
  for (const k of LINK_KEYS) u.searchParams.delete(k);
  u.searchParams.set('markets', x.tokens.join(','));
  u.searchParams.set('tau', String(x.tauS));
  u.searchParams.set('e', String(x.e));
  u.searchParams.set('T', String(x.T));
  if (x.B) u.searchParams.set('B', x.B);
  if (x.N !== null && x.N !== undefined) u.searchParams.set('N', String(x.N));
  if (x.d) u.searchParams.set('d', x.d);
  if (x.y && x.pi) {
    u.searchParams.set('y', toUrl64(x.y));
    u.searchParams.set('pi', toUrl64(x.pi));
  }
  u.search = u.searchParams.toString().replace(/%2C/g, ',');
  u.hash = 'run';
  return u.href;
}

// A group element in a link, as base64 of its 256 canonical bytes; null if absent or invalid.
function elemFromLink(v) {
  if (!v || !/^[A-Za-z0-9_-]{300,400}$/.test(v)) return null;
  try {
    const b = fromUrl64(v);
    decElem(fromB64(b));
    return b;
  } catch {
    return null;
  }
}

// A reproduction link in the address: null if there is none, { bad } if it is malformed.
function linkFromAddress() {
  const q = new URLSearchParams(location.search);
  if (!q.has('e')) return null;
  const e = Number(q.get('e'));
  const tauS = Number(q.get('tau') || 300);
  const T = Number(q.get('T') || TOY_T);
  if (!Number.isSafeInteger(e) || e < 0 || !Number.isInteger(tauS) || tauS < 1 || tauS > MAX_TAU_S || !Number.isInteger(T) || T < MIN_T || T > MAX_T) {
    return { bad: 'its window or its delay is out of range' };
  }
  let tokens;
  try {
    tokens = q.get('markets') ? canonicalTokens(q.get('markets').split(',')) : [...TOKENS];
  } catch (err) {
    return { bad: err.message };
  }
  if (!tokens.length) return { bad: 'it names no market' };
  const B = (q.get('B') || '').toLowerCase();
  const d = (q.get('d') || '').toLowerCase();
  const x = {
    e, tauS, T, tokens,
    B: /^[0-9a-f]{64}$/.test(B) || B === 'refused' ? B : null,
    N: /^\d+$/.test(q.get('N') || '') ? Number(q.get('N')) : null,
    d: /^[0-9a-f]{8,64}$/.test(d) ? d : null,
  };
  const y = elemFromLink(q.get('y'));
  const pi = elemFromLink(q.get('pi'));
  if (y && pi && x.B && x.B !== 'refused') { x.y = y; x.pi = pi; }
  return x;
}

// Removes the parameters of a reproduction link from the address, once the form describes
// another run.
function stripLink() {
  try {
    const u = new URL(location.href);
    if (!LINK_KEYS.some((k) => u.searchParams.has(k))) return;
    for (const k of LINK_KEYS) u.searchParams.delete(k);
    u.search = u.searchParams.toString().replace(/%2C/g, ',');
    history.replaceState(null, '', u);
  } catch { /* the address is only a convenience */ }
}

function ensureOption(sel, value, label) {
  const v = String(value);
  if (![...sel.options].some((o) => o.value === v)) sel.append(el('option', { value: v }, label));
}

// What the delay of the form will take, and what it means.
function delayPlan(f, speed, expect) {
  const A = CONFIG.trueA;
  const need = A * f.tauS;
  if (f.T === null) return ' Measuring the speed of this device for the true delay…';
  const est = speed ? delaySeconds(f.T, speed) : null;
  const total = est ? est.evalS + est.proveS : null;
  if (f.delay === 'toy') {
    return ` Toy delay: T = ${tText(f.T)} squarings${est ? `, about ${fmtDuration(total)} on this device` : ''}. Assumption 2a of the paper asks the delay to outlast the window by the attacker's speed-up, Δ > Aτ = ${fmtDuration(need)} with A = ${A}${est ? `, about ${fmtInt(round2(need / est.evalS))} times longer` : ''}: choose the true delay to see what that takes.`;
  }
  if (f.delay === 'true') {
    return ` True delay, as Assumption 2a of the paper requires: Δ > Aτ = ${fmtDuration(need)} with A = ${A}. At the ${rateText(speed)} squarings per second measured on this device that is T = ${tText(f.T)} squarings, with a margin of 5%: ` +
      `the value is ready about ${fmtDuration(total)} after the window is read, ${fmtDuration(est.evalS)} of squarings and then about ${fmtDuration(est.proveS)} for the proof. Keep this tab open and the computer awake. ` +
      `A = ${A} protects against an adversary at most ${A} times faster than this device, while a dedicated circuit is hundreds of times faster than a browser (see Delay cost). Whoever reproduces the value checks the proof in milliseconds instead of repeating the squarings.`;
  }
  const audited = f.T > AUDIT_T && expect && expect.y && matches(expect, { ...f, e: formEpoch(f) });
  if (audited) {
    return ` Delay of the link: T = ${tText(f.T)} squarings. The link carries the output y and the proof π, so your browser checks the proof in milliseconds (Proposition 1 of the paper)${est ? ` instead of repeating the squarings, which would take about ${fmtDuration(est.evalS)} here` : ''}.`;
  }
  return ` Delay of the link: T = ${tText(f.T)} squarings${est ? `, about ${fmtDuration(total)} on this device` : ''}.`;
}

function planText(f, markets, speed, expect) {
  const w = fmtTau(f.tauS, true);
  const tauMs = f.tauS * 1000;
  let s;
  if (f.mode === 'replay') {
    if (f.at === null) {
      s = `Replays the latest closed ${w} window, read from Binance's archive of trades. Enter a start time to replay an earlier window.`;
    } else {
      const e = formEpoch(f);
      s = `Replays the ${w} window ${windowLabel(e * tauMs, (e + 1) * tauMs)}, epoch e = ${e}${f.at % tauMs ? ': the window that contains the time you entered' : ''}.`;
      if ((e + 1) * tauMs + CONFIG.rhoFinMs > Date.now()) s += ' It has not closed yet: choose an earlier time, or use the live mode.';
      else if (e * tauMs < FIRST_MS) s += ' Binance spot trading started in July 2017: choose a later time.';
    }
  } else {
    const opens = f.tauS === 60 ? 'at the start of the next minute' : `when the UTC clock reaches a multiple of ${fmtTau(f.tauS)}`;
    s = `Records the next ${w} window, which opens ${opens}, then reads it again from the archive and compares the two readings.`;
  }
  // E- <= N <= number of trades, so the 24-hour counts bound what a window can collect
  const est = markets.estimate(f.tauS);
  const rule = 'A trade gives at most one bit, and only if it moves the price, while the circuit breaker asks for E⁻ ≥ 512 bits';
  if (est && (est.records < 512 || f.tauS < 60)) {
    s += ` Over the last 24 hours these markets made about ${fmtInt(est.records)} trades per ${f.tauS === 60 ? 'minute' : fmtTau(f.tauS)}. ${rule}: ` +
      (est.records < 512 ? 'expect a refusal unless trading is busier than usual, or add markets.' : 'run it to see whether the window clears the target.');
  } else if (f.tauS < 60) {
    s += ` ${rule}: a short window needs many trades, so add markets if it is refused.`;
  }
  return s + delayPlan(f, speed, expect);
}

function showExpect(x, markets) {
  const box = $('#run-expect');
  if (!x) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  const tauMs = x.tauS * 1000;
  const k = x.tokens.length;
  const value = x.B === 'refused' ? ['expected outcome: a refusal']
    : x.B ? ['expected value ', el('span', { class: 'mono' }, shortHex(x.B, 16))]
      : ['no expected value given'];
  box.hidden = false;
  box.replaceChildren(
    el('b', {}, 'Pulse to reproduce. '),
    `Window ${windowLabel(x.e * tauMs, (x.e + 1) * tauMs)}, ${k} market${k === 1 ? '' : 's'} (${markets.label(x.tokens)}), T = ${tText(x.T)}; `,
    ...value,
    x.y ? '. Press Start: your browser reads the same window from Binance\'s archive, computes the seed and checks the proof of the link against it.'
      : ". Press Start: your browser reads the same window from Binance's archive, recomputes the value with the same parameters and compares.",
  );
}

const epochText = (e, tauS) => `${e} = ⌊t₀ / τ⌋, the number of ${fmtTau(tauS, true)} windows since 1 January 1970 UTC`;

function tokenGrid(tokens) {
  const cells = tokens.map((s) => {
    const rec = el('span', {}, '–');
    const bits = el('span', {}, '–');
    const node = el('div', { class: 'tok' }, el('span', { class: 'sym' }, s), el('div', { class: 'row' }, el('span', {}, 'records'), rec), el('div', { class: 'row' }, el('span', {}, 'bits'), bits));
    return { node, rec, bits };
  });
  return { node: el('div', { class: 'tokgrid' + (tokens.length > 24 ? ' many' : '') }, cells.map((c) => c.node)), cells };
}

function readingFacts(head, reading, t0, t1) {
  const N = reading.bits.length;
  let ones = 0;
  for (let i = 0; i < N; i++) ones += reading.bits[i];
  const records = reading.stats.reduce((s, x) => s + x.trades, 0);
  return kv([
    ...head,
    ['window', windowLabel(t0, t1)],
    ['source', reading.source],
    ['records read', fmtInt(records) + ' aggregate trades'],
    ['bits N', fmtInt(N)],
    ['upticks ▲ / downticks ▼', `${fmtInt(ones)} / ${fmtInt(N - ones)}`],
  ]);
}

// head: the rows shown above the facts of the reading (epoch, markets)
function showReading(so, head, grid, raster, reading, t0, t1, extra = []) {
  reading.stats.forEach((st, j) => {
    grid.cells[j].rec.textContent = fmtInt(st.trades);
    grid.cells[j].bits.textContent = fmtInt(st.bits);
  });
  so.fill(readingFacts(head, reading, t0, t1), grid.node, raster,
    el('p', { class: 'muted small-print' }, 'One cell per bit, row by row in reading order: upticks (1) and downticks (0) in two colours, with a shade that changes with the market.'),
    ...extra);
  if (reading.issues.length) {
    so.add(callout(`${reading.issues.length} irregularit${reading.issues.length > 1 ? 'ies' : 'y'} in the records: ${reading.issues.slice(0, 4).join('; ')}${reading.issues.length > 4 ? '; …' : ''}`, 'bad'));
  }
  requestAnimationFrame(() => drawRaster(raster, reading.bits, reading.tok));
}

function showValue(sb, value) {
  const m = el('canvas', { class: 'matrix', width: 16, height: 16, 'aria-label': '256-bit value as a grid' });
  sb.fill(el('div', { class: 'pulse-body' }, m, el('div', { class: 'hexval' }, hexLines(value).map((l) => el('span', {}, l)))));
  drawMatrix(m, value);
}

// Steps 2-5, shared by both modes. With audit = { y, pi } (from a link) the delay is not
// evaluated: the proof is checked against the seed of this reading (Proposition 1 of the paper).
// Returns { record, audit: null | { ok, ms } }.
async function pipeline(state, ctl, { params, pid, e, sPrev, reading, audit = null }) {
  const digest = toHex(await sha256(enc(reading.bits)));
  const sg = step('gate');
  const ss = step('seed');
  const sd = step('delay');
  const sb = step('value');
  sg.state('running');
  let vdfIn = null;
  let vdfOut = null;
  let checked = null;
  const record = await runEpoch({
    params, pid, e, sPrev, reading,
    vdf: async (x, T) => {
      vdfIn = { x, T };
      if (audit) {
        sd.state('running', 'verifying');
        const ver = await vdfVerify(x, audit.y, audit.pi, T);
        checked = { ok: ver.ok, ms: ver.ms };
        return { y: audit.y, pi: audit.pi, kappa: null, evalMs: 0, proveMs: 0 };
      }
      sd.state('running', 'squaring');
      const bar = el('div');
      const prog = el('div', { class: 'progress' }, bar);
      const line = el('p', { class: 'muted num' }, 'starting…');
      sd.fill(kv([['x = HG(s_e)', shortHex(x.toString(16).padStart(512, '0'), 32)], ['T', `${tText(T)} squarings`]]), prog, line);
      const t0 = performance.now();
      let tp = 0;
      const r = await state.vdf.evalProve(x, T, (p) => {
        if (p.phase === 'eval') {
          bar.style.width = (100 * p.done) / p.total + '%';
          const dt = (performance.now() - t0) / 1000;
          const rate = p.done / Math.max(dt, 1e-3);
          line.textContent = `${fmtInt(p.done)} / ${fmtInt(p.total)} squarings · ${fmtInt(rate)} per second · ${fmtDuration(Math.max(0, (p.total - p.done) / rate))} left`;
        } else if (p.phase === 'prove') {
          if (!tp) tp = performance.now();
          sd.state('running', 'proving');
          if (p.gamma > 1 || p.done > 0) {
            bar.style.width = (100 * p.done) / p.total + '%';
            const dt = (performance.now() - tp) / 1000;
            const left = p.done > 0 ? (dt / p.done) * (p.total - p.done) : null;
            line.textContent = `computing the proof π = x^⌊2^T/ℓ⌋ from the stored checkpoints: ${fmtInt(p.done)} / ${fmtInt(p.total)}${left !== null ? ` · ${fmtDuration(left)} left` : ''}`;
          } else {
            line.textContent = 'computing the proof π = x^⌊2^T/ℓ⌋ from the stored checkpoints…';
          }
        }
      });
      if (ctl.cancelled) throw new Error('cancelled');
      vdfOut = r;
      return r;
    },
    onStep: (name, data) => {
      if (name === 'gate') {
        const { est, gt } = data;
        const g = el('div', { class: 'gauge-wrap' });
        sg.fill(kv([
          ['N, k', est && !est.undefined ? `${fmtInt(est.N)} bits, blocks of k = ${est.k}` : '–'],
          ['rate ĥ ± std. error', est && !est.undefined ? `${fmtNum(est.h, 4)} ± ${fmtNum(est.sigma, 4)} bits per bit` : '–'],
          ['estimate E = Nĥ', est && !est.undefined ? `${fmtNum(est.E, 1)} bits` : '–'],
          ['bound E⁻ = E − 3Nσ', est && !est.undefined ? `${fmtNum(est.Eminus, 1)} bits` : '–'],
        ]), g, gt.g ? callout('The window clears the target: the epoch produces a value.', 'ok') : callout(`The circuit breaker fires (${gt.reason}). The epoch is a refusal and produces no value.`, 'bad'));
        gauge(g, est && !est.undefined ? est.Eminus : 0, params.eta);
        sg.state(gt.g ? 'done' : 'fail', gt.g ? 'open' : 'refused');
        ss.state('running');
        if (!gt.g) {
          sd.fill(callout('Skipped: no delay function is evaluated for a refused window.'));
          sd.state('skip');
          sb.fill(callout('Skipped: a refused window has no value. In a chain of epochs the seed would still advance, with D0, so that the next epoch is well defined.'));
          sb.state('skip');
        }
      } else if (name === 'seed') {
        ss.fill(kv([
          ['pid = H(PP ‖ params)', toHex(pid)],
          ['s_{e−1} = H(G0 ‖ pid)', toHex(sPrev)],
          ['fingerprint SHA-256(enc b)', digest],
          ['s_e', toHex(data)],
        ]), el('p', { class: 'muted small-print' }, 'Each run is a beacon of one epoch whose parameters start at e, so the previous seed is the genesis seed of the parameters: the seed depends only on them and on your reading.'));
        ss.state('done');
      } else if (name === 'value') {
        sb.state('running');
      }
    },
  });

  if (record.gate.g && checked) {
    const est = state.speed ? delaySeconds(vdfIn.T, state.speed) : null;
    sd.fill(kv([
      ['x = HG(s_e)', shortHex(vdfIn.x.toString(16).padStart(512, '0'), 32)],
      ['T', `${tText(vdfIn.T)} squarings`],
      ['y and π', 'from the link'],
      ['verification', `${fmtMs(checked.ms)}, ${checked.ok ? 'accepted' : 'REJECTED'}`],
    ]), checked.ok
      ? callout(`Not evaluated: the link carries the output y and the proof π, so your browser checks Vf(pp, s_e, y, π) = 1 in ${fmtMs(checked.ms)} instead of repeating ${tText(vdfIn.T)} squarings${est ? `, which would take about ${fmtDuration(est.evalS)} on this device` : ''}.`, 'ok')
      : callout('The proof of the link does not verify for the seed of your reading: your reading of the window is not the one the value was computed from, or the link was altered.', 'bad'));
    sd.state(checked.ok ? 'done' : 'fail', checked.ok ? 'proof verified' : 'proof rejected');
    if (checked.ok) {
      showValue(sb, record.value);
      sb.state('done');
    } else {
      sb.fill(callout('No value: without a valid proof, H(D2 ‖ ⟨e⟩ ‖ s_e ‖ y) means nothing.', 'bad'));
      sb.state('fail', 'no value');
    }
  } else if (record.gate.g && vdfOut) {
    const ver = await vdfVerify(vdfIn.x, vdfOut.y, vdfOut.pi, vdfIn.T);
    sd.fill(kv([
      ['x = HG(s_e)', shortHex(vdfIn.x.toString(16).padStart(512, '0'), 32)],
      ['T', `${tText(vdfIn.T)} squarings`],
      ['evaluation', `${durText(vdfOut.evalMs)} (${fmtInt(vdfIn.T / (vdfOut.evalMs / 1000))} squarings per second)`],
      ['proof', `${durText(vdfOut.proveMs)} with κ = ${vdfOut.kappa}${vdfOut.gamma > 1 ? `, one checkpoint stored in ${vdfOut.gamma}` : ''}`],
      ['verification', `${fmtMs(ver.ms)}, ${ver.ok ? 'accepted' : 'REJECTED'}`],
      ['y', shortHex(vdfOut.y.toString(16).padStart(512, '0'), 32)],
      ['π', shortHex(vdfOut.pi.toString(16).padStart(512, '0'), 32)],
    ]), callout(`Evaluation is sequential; verification took ${fmtMs(ver.ms)}, about ${fmtInt(vdfOut.evalMs / Math.max(ver.ms, 0.01))} times less. This is the asymmetry that lets every verifier check the delay without repeating it.`));
    sd.state(ver.ok ? 'done' : 'fail');
    showValue(sb, record.value);
    sb.state('done');
  }
  return { record, audit: checked };
}

const edits = (d) => (!d.exact ? 'many edits' : d.d === 1 ? '1 edit' : `${d.d} edits`);
const valueText = (B) => (B === 'refused' ? 'refusal (no value)' : B);

function linkNode(link, note) {
  return el('div', { class: 'repro' },
    el('p', {}, el('b', {}, 'Reproduction link. '), note),
    el('a', { href: link, class: 'mono' }, link));
}

export function initRun(state) {
  // each mode remembers its own window length: five minutes for replays, one minute live
  const ui = { mode: 'replay', running: false, cancel: null, result: null, expect: null, tau: { replay: '300', live: '60' }, triedList: false };
  const tauSel = $('#run-tau');
  const TSel = $('#run-T');
  const atIn = $('#run-at');
  const err = $('#run-error');
  const showError = (msg) => { err.textContent = msg; err.hidden = !msg; };

  // The form is the run. A pulse to reproduce stays expected as long as the form describes its run.
  const sync = () => {
    const f = formRun(state, ui.mode);
    $('#f-at').hidden = f.mode !== 'replay';
    const opt = TSel.querySelector('option[value="true"]');
    opt.textContent = `True · Δ > ${CONFIG.trueA}τ = ${fmtDuration(CONFIG.trueA * f.tauS)}`;
    if (ui.expect && !matches(ui.expect, { ...f, e: formEpoch(f) })) {
      ui.expect = null;
      stripLink();
    }
    showExpect(ui.expect, state.markets);
    $('#run-plan').textContent = planText(f, state.markets, state.speed, ui.expect);
    if (f.T === null && !ui.running) state.measureSpeed().catch(() => {});
    // for short windows the plan quotes the expected number of trades, from the 24-hour counts
    if (f.tauS < 60 && !state.markets.universe && !ui.triedList) {
      ui.triedList = true;
      state.markets.loadUniverse().catch(() => {});
    }
  };
  const setTau = (v) => {
    tauSel.value = String(v);
    tauSel.dispatchEvent(new Event('change'));
  };
  const setMode = (m) => {
    if (ui.running) return;
    ui.mode = m;
    $('#mode-replay').setAttribute('aria-pressed', String(m === 'replay'));
    $('#mode-live').setAttribute('aria-pressed', String(m === 'live'));
    setTau(ui.tau[m]);
  };
  $('#mode-replay').onclick = () => setMode('replay');
  $('#mode-live').onclick = () => setMode('live');
  tauSel.addEventListener('change', () => { ui.tau[ui.mode] = tauSel.value; sync(); });
  TSel.addEventListener('change', sync);
  atIn.addEventListener('input', sync);
  atIn.addEventListener('change', sync);
  $('#run-latest').onclick = () => { atIn.value = ''; sync(); };
  state.markets.onChange(sync);
  document.addEventListener('speed', sync);
  // the delay of the form, for the Delay cost section
  state.runT = () => formRun(state, ui.mode).T;

  // Puts the run of x in the form (a replay of its window with its parameters) and expects its value.
  function applyRun(x, { remember = true } = {}) {
    ui.expect = null;
    setMode('replay');
    ensureOption(tauSel, x.tauS, fmtTau(x.tauS));
    ui.tau.replay = String(x.tauS);
    setTau(x.tauS);
    if (x.T === TOY_T) TSel.value = 'toy';
    else {
      ensureOption(TSel, x.T, `T = ${tText(x.T)} squarings, from the link`);
      TSel.value = String(x.T);
    }
    TSel.dispatchEvent(new Event('change'));
    atIn.value = isoSeconds(x.e * x.tauS * 1000);
    if (!sameBasket(state.markets.tokens, x.tokens)) state.markets.set(x.tokens, { remember });
    ui.expect = x;
    sync();
  }

  setMode('replay');
  const fromLink = linkFromAddress();
  if (fromLink && fromLink.bad) {
    showError(`The reproduction link in the address cannot be used: ${fromLink.bad}.`);
    stripLink();
  } else if (fromLink) {
    applyRun(fromLink, { remember: false });
  }

  // The example: a pulse computed once from real data, whose window anybody can replay.
  $('#run-example').onclick = async () => {
    if (ui.running) return;
    try {
      const res = await fetch(CONFIG.example, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { params, record } = await res.json();
      const x = expectationOf(params, record);
      applyRun(x);
      try { history.replaceState(null, '', linkOf(x)); } catch { /* the address is only a convenience */ }
      showError('');
    } catch (e) {
      showError('The example could not be loaded: ' + e.message);
    }
  };

  async function start() {
    if (ui.running) return;
    ui.running = true;
    ui.result = null;
    $('#run-start').disabled = true;
    $('#run-cancel').hidden = false;
    $('#run-download').hidden = true;
    $('#run-copy').hidden = true;
    showError('');
    resetRail();
    const ctl = { cancelled: false, cleanups: [] };
    ui.cancel = () => {
      ctl.cancelled = true;
      for (const f of ctl.cleanups) { try { f(); } catch { /* ignore */ } }
      state.vdf.cancel();
      showError('Cancelled.');
    };
    try {
      // the true delay depends on the speed of this device
      if (TSel.value === 'true' && !state.speed) {
        step('observe').state('running', 'measuring');
        await state.measureSpeed(1000);
      }
      const res = ui.mode === 'replay' ? await runReplay(state, ctl, ui) : await runLive(state, ctl);
      if (res && res.valid !== false) {
        ui.result = res;
        $('#run-download').hidden = false;
        $('#run-copy').hidden = false;
      }
    } catch (e) {
      if (!ctl.cancelled) {
        showError(e.message);
        for (const li of document.querySelectorAll('.step[data-state="running"]')) { li.dataset.state = 'fail'; }
      }
    } finally {
      for (const f of ctl.cleanups) { try { f(); } catch { /* ignore */ } }
      ui.running = false;
      $('#run-start').disabled = false;
      $('#run-cancel').hidden = true;
    }
  }
  $('#run-start').onclick = start;
  $('#run-cancel').onclick = () => ui.cancel && ui.cancel();
  $('#run-download').onclick = () => {
    const r = ui.result;
    if (!r) return;
    downloadJSON({
      note: 'Computed in a browser by the UHF Beacon demo. params_id = H(PP || params) and seed_prev = H(G0 || params_id), so the record depends only on params and on the market; the link replays the window and compares.',
      params: r.params,
      record: r.record,
      link: r.link,
    }, `uhf-beacon-${r.record.epoch}-${r.params.tau_s}s.json`);
  };
  $('#run-copy').onclick = (ev) => ui.result && copyText(ui.result.link, ev.currentTarget);
}

async function connect(ctl) {
  try {
    const tr = await openTransport('wsapi', CONFIG.endpoints.wsapi);
    ctl.cleanups.push(() => tr.close());
    return tr;
  } catch (err) {
    throw new Error("Your browser could not reach Binance's public WebSocket API. It may be blocked on this network or unavailable in your country. (" + err.message + ')');
  }
}

async function runReplay(state, ctl, ui) {
  const so = step('observe');
  so.state('running', 'connecting');
  const tr = await connect(ctl);
  const serverNow = await tr.serverTime();
  const f = formRun(state, 'replay');
  if (f.T === null) throw new Error('The speed of this device, which fixes the true delay, could not be measured.');
  const tauMs = f.tauS * 1000;
  const e = f.at === null ? Math.floor((serverNow - CONFIG.rhoFinMs) / tauMs) - 1 : formEpoch(f);
  if ((e + 1) * tauMs + CONFIG.rhoFinMs > serverNow) {
    throw new Error(`The window ${windowLabel(e * tauMs, (e + 1) * tauMs)} has not closed yet, or closed less than ${CONFIG.rhoFinMs / 1000} s ago, so its records may not be final. Choose an earlier start time, or record it with the live mode.`);
  }
  if (e * tauMs < FIRST_MS) throw new Error('Binance spot trading started in July 2017: choose a later window.');
  const expect = matches(ui.expect, { ...f, e }) ? ui.expect : null;
  const audit = expect && expect.y && expect.pi ? { y: decElem(fromB64(expect.y)), pi: decElem(fromB64(expect.pi)) } : null;
  const { params, pid, sPrev } = await runParams(e, f);
  const [t0, t1] = epochWindow(params, e);
  const grid = tokenGrid(params.tokens);
  const raster = el('canvas', { class: 'bitraster', height: 40 });
  const status = el('p', { class: 'muted small-print' }, '');
  tr.onWait = (ms) => { so.state('running', 'pausing'); status.textContent = `Binance's rate limit for this browser is used up for this minute; continuing in ${Math.ceil(ms / 1000)} s.`; };
  const head = [['epoch e', epochText(e, f.tauS)], ['markets', `${params.tokens.length} (${state.markets.label(params.tokens)})`]];
  so.fill(kv([...head, ['window', windowLabel(t0, t1)], ['source', tr.name]]), status, grid.node);
  so.state('running', 'downloading');
  const perToken = await fetchWindow(tr, params.tokens, t0, t1, {
    onToken: (j, info) => { grid.cells[j].rec.textContent = fmtInt(info.records) + (info.done ? '' : '…'); so.state('running', 'downloading'); },
  });
  if (ctl.cancelled) return null;
  const reading = { ...readingFromTrades(params.tokens, perToken, t0, t1), source: tr.name, readAt: new Date().toISOString() };
  showReading(so, head, grid, raster, reading, t0, t1);
  so.state('done', `${fmtInt(reading.bits.length)} bits`);

  const { record, audit: checked } = await pipeline(state, ctl, { params, pid, e, sPrev, reading, audit });
  // a record whose proof came from the link is valid only if the proof verified
  const valid = !checked || checked.ok;
  const x = expectationOf(params, record);
  const link = linkOf(x);

  // Step 6: compare with the pulse of the link, if any, and give the link of this run.
  const chk = step('check');
  const rows = [['your value B_e', valid ? valueText(x.B) : 'none: the proof of the link does not verify']];
  let verdict = null;
  if (expect && expect.B) {
    rows.push(['value of the link', valueText(expect.B)]);
    const same = valid && expect.B === x.B;
    const sameReading = expect.d ? record.reading.digest.startsWith(expect.d) && (expect.N === null || expect.N === x.N) : null;
    if (same) {
      verdict = checked
        ? callout(`Reproduced without repeating the delay: your reading gives the same seed, the proof π of the link verifies for it, and B_e = H(D2 ‖ ⟨e⟩ ‖ s_e ‖ y_e) is the value of the link (Proposition 1 of the paper). Checking took ${fmtMs(checked.ms)}.`, 'ok')
        : callout('Reproduced bit for bit: same window and parameters, the same reading, hence the same seed, delay output and value. Nobody had to be trusted for it, since the value is a function of the parameters and of the market.', 'ok');
    } else if (sameReading === false) {
      verdict = callout(`Your reading of the window differs from the one behind the link (${fmtInt(x.N)} bits against ${expect.N === null ? 'an unknown number' : fmtInt(expect.N)}, different fingerprints), so every hash downstream differs completely. Two readings of a closed window from the archive normally coincide; when two honest readings differ (ε > 0 in Assumption 4 of the paper), the basic beacon cannot be reproduced.`, 'bad');
    } else {
      verdict = callout(checked
        ? 'Same reading, but the proof or the value in the link was not computed from this window with these parameters.'
        : 'Same reading, different value: the value in the link was not computed from this window with these parameters.', 'bad');
    }
    chk.state(same ? 'done' : 'warn', same ? 'identical' : 'differs');
  }
  chk.fill(kv(rows), verdict, valid ? linkNode(link, x.y
    ? "It carries the parameters, your value, and the output y and the proof π of the delay: whoever opens it replays the same window and checks the proof in milliseconds instead of repeating the squarings."
    : "It carries the parameters and your value: whoever opens it replays the same window and compares. A closed window reads the same from Binance's archive in every browser, so they should obtain your value bit for bit.") : null);
  if (!verdict) chk.state('done', 'link ready');
  return { params, record, link, valid };
}

async function runLive(state, ctl) {
  const so = step('observe');
  so.state('running', 'connecting');
  const tr = await connect(ctl);
  const offset = (await tr.serverTime()) - Date.now();
  const now = () => Date.now() + offset;
  const f = formRun(state, 'live');
  if (f.T === null) throw new Error('The speed of this device, which fixes the true delay, could not be measured.');
  const tauMs = f.tauS * 1000;
  const t0 = Math.ceil((now() + 5000) / tauMs) * tauMs;
  const t1 = t0 + tauMs;
  const e = t0 / tauMs;
  const { params, pid, sPrev } = await runParams(e, f);
  tr.onWait = () => { so.state('running', 'pausing'); };

  const grid = tokenGrid(params.tokens);
  const raster = el('canvas', { class: 'bitraster', height: 40 });
  const status = el('p', { class: 'num' }, '');
  const g = el('div', { class: 'gauge-wrap' });
  const counts = params.tokens.map(() => 0);
  let collector = null;
  let lastErr = null;
  for (const base of CONFIG.endpoints.stream) {
    try {
      collector = new LiveCollector({ tokens: params.tokens, t0, t1, streamBase: base, onTrade: (j) => { counts[j]++; } });
      await collector.start();
      break;
    } catch (err) { collector = null; lastErr = err; }
  }
  if (!collector) throw new Error('Could not open the live market streams: ' + (lastErr ? lastErr.message : 'unknown error'));
  ctl.cleanups.push(() => collector.stop());
  const head = [['epoch e', epochText(e, f.tauS)], ['markets', `${params.tokens.length} (${state.markets.label(params.tokens)})`]];
  so.fill(kv([...head, ['window', windowLabel(t0, t1)], ['source', `live market streams, ${collector.streamBase}`]]), status, grid.node, el('p', { class: 'muted' }, 'Entropy bound E⁻ of the bits received so far:'), g, raster);
  gauge(g, 0, params.eta);

  let lastDraw = 0;
  while (now() < t1 + 2500) {
    if (ctl.cancelled) return null;
    const t = now();
    if (t < t0) {
      so.state('running', 'waiting');
      status.textContent = `The window opens in ${Math.ceil((t0 - t) / 1000)} s. Connected; ${fmtInt(collector.messages)} trades seen so far.`;
    } else {
      so.state('running', 'recording');
      const left = Math.max(0, Math.ceil((t1 - t) / 1000));
      status.textContent = t < t1 ? `Recording: ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left` : 'Window closed, waiting for late messages…';
      counts.forEach((c, j) => { grid.cells[j].rec.textContent = fmtInt(c); });
      if (t - lastDraw > 1000) {
        lastDraw = t;
        const cut = Math.min(t - 1500, t1);
        const snap = params.tokens.map((_, j) => {
          const trades = collector.trades[j].filter((x) => x.T < cut);
          const lb = collector.lastBefore[j];
          return { pred: lb && trades.length && lb.a === trades[0].a - 1 ? lb : null, trades };
        });
        if (cut > t0) {
          const part = readingFromTrades(params.tokens, snap, t0, cut);
          part.stats.forEach((st, j) => { grid.cells[j].bits.textContent = fmtInt(st.bits); });
          const est = entropyRate(part.bits, params.margin_sigma);
          gauge(g, est.undefined ? 0 : est.Eminus, params.eta);
          drawRaster(raster, part.bits, part.tok);
        }
      }
    }
    await sleep(250);
  }
  collector.stop();
  const fin = await collector.finalize((symbol, id) => tr.aggTrades({ symbol, fromId: id, limit: 1 }).then((r) => (r[0] && r[0].a === id ? r[0] : null)));
  const reading = { ...readingFromTrades(params.tokens, fin.perToken, t0, t1), source: `live market streams (${collector.streamBase})`, readAt: new Date().toISOString() };
  const missing = fin.missing.reduce((a, b) => a + b, 0);
  const est = entropyRate(reading.bits, params.margin_sigma);
  gauge(g, est.undefined ? 0 : est.Eminus, params.eta);
  status.textContent = `${fmtInt(fin.messages)} stream messages, ${fin.reconnects} reconnection${fin.reconnects === 1 ? '' : 's'}, ${missing} record${missing === 1 ? '' : 's'} missing from the stream.`;
  showReading(so, head, grid, raster, reading, t0, t1, [status]);
  so.state('done', `${fmtInt(reading.bits.length)} bits`);

  const { record } = await pipeline(state, ctl, { params, pid, e, sPrev, reading });
  const link = linkOf(expectationOf(params, record));

  // Step 6: read the same window again from the archive and compare the two readings.
  const chk = step('check');
  chk.state('running', 're-reading');
  while (now() < t1 + CONFIG.rhoFinMs) { if (ctl.cancelled) return { params, record, link }; await sleep(300); }
  const again = readingFromTrades(params.tokens, await fetchWindow(tr, params.tokens, t0, t1), t0, t1);
  const same = bitsEqual(reading.bits, again.bits);
  const d = same ? { d: 0, exact: true } : editDistance(reading.bits, again.bits);
  const [hLive, hArch] = await Promise.all([sha256(enc(reading.bits)), sha256(enc(again.bits))]);
  chk.fill(
    kv([
      ['live reading', `${fmtInt(reading.bits.length)} bits, fingerprint ${toHex(hLive)}`],
      ['archive reading', `${fmtInt(again.bits.length)} bits, fingerprint ${toHex(hArch)}`],
      ['edit distance', d.exact ? `${d.d}` : `more than ${d.atLeast - 1}`],
    ]),
    same
      ? callout('The live reading and the archive agree bit for bit (ε = 0 on this window), so whoever replays the window from the archive recomputes your value exactly. Watch a few windows: dropped messages, reconnections or late records make the readings differ.', 'ok')
      : callout(`The two honest readings differ by ${edits(d)}, so their seeds, delay outputs and values have nothing in common. Whoever replays the window from the archive obtains another value although you were honest: the basic beacon can be audited only when honest readings coincide (ε = 0; Propositions 1 and 2 of the paper).`, 'bad'),
    linkNode(link, `It replays the window from the archive with the same parameters and compares with your value, so it reproduces your value exactly when the two readings above coincide${same ? ', as they do here' : ', which they do not here'}.`),
  );
  chk.state(same ? 'done' : 'warn', same ? 'identical' : 'readings differ');
  return { params, record, link };
}
