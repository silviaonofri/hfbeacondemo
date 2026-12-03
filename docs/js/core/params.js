// Public parameters of a beacon instance (BEACON.md §2).
import { canonicalJSON, utf8 } from './bytes.js';
import { H, DOM } from './hash.js';

export const TOKENS = Object.freeze([
  'ADAUSDT', 'BCHUSDT', 'BNBUSDT', 'BTCUSDT', 'DOGEUSDT', 'ETHUSDT',
  'LINKUSDT', 'SOLUSDT', 'TRXUSDT', 'XLMUSDT', 'XRPUSDT',
]);

// A basket is a set of Binance spot symbols. Its canonical form is sorted and without
// repetitions, which fixes the token order used to break ties in the merge (the paper's
// pipeline reads one file per ticker in sorted order).
export const SYMBOL_RE = /^[A-Z0-9]{2,20}$/;

export function canonicalTokens(list) {
  const out = [...new Set(list.map((s) => String(s).trim().toUpperCase()).filter(Boolean))];
  for (const s of out) if (!SYMBOL_RE.test(s)) throw new Error(`"${s}" is not a Binance symbol`);
  return out.sort();
}

export function sameBasket(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  const x = [...a].sort();
  const y = [...b].sort();
  return x.every((s, i) => s === y[i]);
}

export const SPEC_VERSION = 2;
export const SOFTWARE = 'uhf-beacon-pilot/0.2.0';

// The parameters fix everything a pulse depends on besides the market, so anybody holding
// them recomputes the same chain: there is no key and no registry in the basic version.
export function makeParams({ startEpoch, tauS = 300, T = 1 << 20, tokens = TOKENS }) {
  return {
    beacon: 'uhf-beacon-pilot',
    spec: SPEC_VERSION,
    protocol: 'basic: hash, delay, hash',
    venue: 'binance-spot',
    records: 'aggTrades',
    ts_unit: 'ms',
    tokens: canonicalTokens(tokens),
    tau_s: tauS,
    encoding: 'sign(p_i/p_{i-1}-1), equal prices skipped',
    merge: 'heapq.merge on (t, bit), ties by token order',
    estimator: 'block entropy, k=floor(floor(log2 N)/2), Basharin s.e.',
    eta: 512,
    margin_sigma: 3,
    lambda: 256,
    hash: 'SHA-256',
    vdf: 'Wesolowski, Z_N*/{+1,-1}, N = RSA-2048, 256-bit prime challenge',
    T,
    start_epoch: startEpoch,
  };
}

export async function paramsId(params) {
  return H(DOM.PP, utf8(canonicalJSON(params)));
}

export async function genesisSeed(pid) {
  return H(DOM.G0, pid);
}

export function epochWindow(params, e) {
  const ms = params.tau_s * 1000;
  return [e * ms, (e + 1) * ms];
}

export function epochOf(params, tMs) {
  return Math.floor(tMs / (params.tau_s * 1000));
}
