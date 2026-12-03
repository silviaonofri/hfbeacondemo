// From trades to bits (paper §2.2, BEACON.md §3).
//
// Input per token: { pred, trades }, where trades are Binance aggregate trades
// { a: aggregateId, p: priceString, T: timestampMs } ordered by `a` and lying in the
// window [t0, t1), and pred is the trade with id trades[0].a - 1 (or null).

function splitDec(s) {
  if (typeof s !== 'string' || s.length === 0 || s[0] === '-') throw new Error('bad price ' + s);
  const i = s.indexOf('.');
  let ip = i < 0 ? s : s.slice(0, i);
  let fp = i < 0 ? '' : s.slice(i + 1);
  ip = ip.replace(/^0+/, '');
  fp = fp.replace(/0+$/, '');
  return [ip, fp];
}

// Exact comparison of two non-negative decimal strings: -1, 0, 1.
export function decCmp(a, b) {
  if (a === b) return 0;
  const [ai, af] = splitDec(a);
  const [bi, bf] = splitDec(b);
  if (ai.length !== bi.length) return ai.length < bi.length ? -1 : 1;
  if (ai !== bi) return ai < bi ? -1 : 1;
  if (af === bf) return 0;
  const L = Math.max(af.length, bf.length);
  const ap = af.padEnd(L, '0');
  const bp = bf.padEnd(L, '0');
  return ap < bp ? -1 : ap > bp ? 1 : 0;
}

// Bits of one token: for every trade in the window, compare with the previous trade of
// the same token (possibly the predecessor, older than t0). Equal prices emit no bit.
export function tokenStream({ pred, trades }) {
  const T = [];
  const bits = [];
  let prev = pred ? pred.p : null;
  for (const tr of trades) {
    if (prev !== null) {
      const c = decCmp(tr.p, prev);
      if (c > 0) { bits.push(1); T.push(tr.T); }
      else if (c < 0) { bits.push(0); T.push(tr.T); }
    }
    prev = tr.p;
  }
  return { T, bits };
}

// k-way merge with the semantics of Python's heapq.merge on keys (t, bit), ties broken
// by stream index: at each step the head with the smallest (t, bit, index) is emitted.
// This reproduces the merge of the paper's analysis code (pipeline/pool_tickers.py).
export function mergeStreams(streams) {
  const k = streams.length;
  const pos = new Array(k).fill(0);
  let total = 0;
  for (const s of streams) total += s.bits.length;
  const bits = new Uint8Array(total);
  const ts = new Float64Array(total);
  const tok = new Uint16Array(total);
  for (let n = 0; n < total; n++) {
    let best = -1;
    let bt = 0;
    let bb = 0;
    for (let j = 0; j < k; j++) {
      const s = streams[j];
      const p = pos[j];
      if (p >= s.bits.length) continue;
      const t = s.T[p];
      const b = s.bits[p];
      if (best < 0 || t < bt || (t === bt && b < bb)) {
        best = j;
        bt = t;
        bb = b;
      }
    }
    bits[n] = bb;
    ts[n] = bt;
    tok[n] = best;
    pos[best]++;
  }
  return { bits, ts, tok };
}

// Sanity checks on a token's records; returns a list of human-readable issues.
export function checkTokenTrades(symbol, { pred, trades }, t0, t1) {
  const issues = [];
  for (let i = 0; i < trades.length; i++) {
    const tr = trades[i];
    if (tr.T < t0 || tr.T >= t1) issues.push(`${symbol}: trade ${tr.a} outside the window`);
    if (i > 0) {
      const g = tr.a - trades[i - 1].a;
      if (g !== 1) issues.push(`${symbol}: ${g > 1 ? g - 1 + ' missing record(s)' : 'non-increasing id'} before trade ${tr.a}`);
      if (tr.T < trades[i - 1].T) issues.push(`${symbol}: timestamps not monotone at trade ${tr.a}`);
    }
  }
  if (trades.length) {
    if (!pred) issues.push(`${symbol}: predecessor of trade ${trades[0].a} unknown (first trade emits no bit)`);
    else if (pred.a !== trades[0].a - 1) issues.push(`${symbol}: predecessor id ${pred.a} is not ${trades[0].a - 1}`);
    else if (pred.T >= t0) issues.push(`${symbol}: record ${pred.a} belongs to the window but is missing from the reading`);
  }
  return issues;
}

// Full reading of a window: per-token streams in token order, merged.
// perToken: array (same order as tokens) of { pred, trades }.
export function readingFromTrades(tokens, perToken, t0, t1) {
  const streams = perToken.map(tokenStream);
  const merged = mergeStreams(streams);
  const stats = tokens.map((symbol, j) => {
    const { pred, trades } = perToken[j];
    return {
      symbol,
      trades: trades.length,
      bits: streams[j].bits.length,
      first_id: trades.length ? trades[0].a : null,
      last_id: trades.length ? trades[trades.length - 1].a : null,
      pred_id: pred ? pred.a : null,
    };
  });
  const issues = [];
  tokens.forEach((s, j) => issues.push(...checkTokenTrades(s, perToken[j], t0, t1)));
  return { bits: merged.bits, ts: merged.ts, tok: merged.tok, stats, issues };
}
