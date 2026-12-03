// Readers of Binance spot aggregate trades.
//
// * RestTransport: GET /api/v3/aggTrades. Works from Node (publisher); browsers are blocked
//   because Binance sends no CORS headers.
// * WsApiTransport: WebSocket API method `trades.aggregate`, same data and parameters,
//   usable from browsers (WebSockets are not subject to CORS) and from Node >= 22.
// * LiveCollector: market streams `<symbol>@aggTrade`, for the live mode of the website.

export const DEFAULT_ENDPOINTS = Object.freeze({
  rest: ['https://data-api.binance.vision', 'https://api.binance.com'],
  wsapi: ['wss://ws-api.binance.com:443/ws-api/v3', 'wss://ws-api.binance.com:9443/ws-api/v3'],
  stream: ['wss://data-stream.binance.vision', 'wss://stream.binance.com:9443'],
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slim = (x) => ({ a: x.a, p: x.p, T: x.T });

export class SourceBlockedError extends Error {}

export class RestTransport {
  constructor(base, { fetchImpl = globalThis.fetch, retries = 4 } = {}) {
    this.base = base.replace(/\/$/, '');
    this.fetch = fetchImpl;
    this.retries = retries;
    this.name = 'REST ' + this.base;
  }
  async get(path, params) {
    const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
    const url = `${this.base}${path}${qs ? '?' + qs : ''}`;
    let lastErr = null;
    for (let attempt = 0; attempt <= this.retries; attempt++) {
      if (this.used >= 4800) { await sleep(61_000 - (Date.now() % 60_000)); this.used = 0; }
      let res;
      try {
        res = await this.fetch(url, { headers: { accept: 'application/json' } });
      } catch (err) {
        lastErr = err;
        await sleep(500 * 2 ** attempt);
        continue;
      }
      const used = Number(res.headers.get('x-mbx-used-weight-1m'));
      if (Number.isFinite(used)) this.used = used;
      if (res.ok) return res.json();
      if (res.status === 451 || res.status === 403) throw new SourceBlockedError(`${this.base} answered ${res.status} (restricted location?)`);
      if (res.status === 429 || res.status === 418 || res.status >= 500) {
        const ra = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 1000 * 2 ** attempt);
        lastErr = new Error(`${url} -> HTTP ${res.status}`);
        continue;
      }
      throw new Error(`${url} -> HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    throw lastErr || new Error('request failed');
  }
  async aggTrades(params) {
    return (await this.get('/api/v3/aggTrades', params)).map(slim);
  }
  async serverTime() {
    return (await this.get('/api/v3/time', {})).serverTime;
  }
  close() {}
}

export class WsApiTransport {
  constructor(ws, url) {
    this.ws = ws;
    this.url = url;
    this.name = 'WebSocket API ' + url;
    this.nextId = 1;
    this.pending = new Map();
    this.weight = null;
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; }
      if (m.rateLimits) for (const r of m.rateLimits) if (r.rateLimitType === 'REQUEST_WEIGHT') this.weight = r;
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.status === 200) p.resolve(m.result);
      else p.reject(Object.assign(new Error(`${m.status}: ${m.error ? m.error.msg : 'error'}`), { status: m.status, retryAfter: m.error && m.error.data && m.error.data.retryAfter }));
    };
    ws.onclose = () => {
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('WebSocket API connection closed')); }
      this.pending.clear();
      this.closed = true;
    };
  }
  static connect(url, { WebSocketImpl = globalThis.WebSocket, timeoutMs = 10000 } = {}) {
    return new Promise((resolve, reject) => {
      let ws;
      try { ws = new WebSocketImpl(url); } catch (err) { reject(err); return; }
      const timer = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('timeout connecting to ' + url)); }, timeoutMs);
      ws.onopen = () => { clearTimeout(timer); resolve(new WsApiTransport(ws, url)); };
      ws.onerror = () => { clearTimeout(timer); reject(new SourceBlockedError('cannot connect to ' + url)); };
    });
  }
  // Binance allows 6000 units of request weight per minute and per IP address. Large
  // baskets stay below it by pausing until the next minute when the budget is spent.
  async pace() {
    const w = this.weight;
    if (!w || w.count < (this.weightBudget || 4800)) return;
    const wait = 61_000 - (Date.now() % 60_000);
    if (this.onWait) this.onWait(wait);
    await sleep(wait);
    this.weight = null;
  }
  async call(method, params, timeoutMs = 20000) {
    if (this.closed) throw new Error('WebSocket API connection closed');
    await this.pace();
    if (this.closed) throw new Error('WebSocket API connection closed');
    const id = 'q' + this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(method + ' timed out')); }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  // 24-hour statistics of every symbol (about 1 MB), used to list the markets.
  async markets() {
    const now = Date.now();
    const rows = await this.call('ticker.24hr', { type: 'MINI' }, 60_000);
    return rows
      .filter((r) => r.count > 0 && r.closeTime > now - 3_600_000)
      .map((r) => ({ symbol: r.symbol, count: r.count, last: r.lastPrice }));
  }
  async aggTrades(params) {
    for (let attempt = 0; ; attempt++) {
      try {
        return (await this.call('trades.aggregate', params)).map(slim);
      } catch (err) {
        if ((err.status === 429 || err.status >= 500) && attempt < 4) { await sleep(1000 * 2 ** attempt); continue; }
        throw err;
      }
    }
  }
  async serverTime() {
    return (await this.call('time', {})).serverTime;
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

// Connect to the first endpoint that answers. kind: 'rest' | 'wsapi'.
export async function openTransport(kind, endpoints, opts = {}) {
  const errors = [];
  for (const url of endpoints) {
    try {
      const tr = kind === 'rest' ? new RestTransport(url, opts) : await WsApiTransport.connect(url, opts);
      await tr.serverTime();
      return tr;
    } catch (err) {
      errors.push(`${url}: ${err.message}`);
    }
  }
  throw new SourceBlockedError('no Binance endpoint reachable. ' + errors.join(' | '));
}

// All aggregate trades of one token with t0 <= T < t1, plus the predecessor of the first.
export async function fetchTokenWindow(tr, symbol, t0, t1, onPage = () => {}) {
  try {
    return await fetchTokenWindowRaw(tr, symbol, t0, t1, onPage);
  } catch (err) {
    throw new Error(`${symbol}: ${err.message}`);
  }
}

async function fetchTokenWindowRaw(tr, symbol, t0, t1, onPage) {
  const trades = [];
  let page = await tr.aggTrades({ symbol, startTime: t0, endTime: t1 - 1, limit: 1000 });
  onPage(page.length);
  for (const x of page) if (x.T >= t0 && x.T < t1) trades.push(x);
  let more = page.length === 1000;
  while (more) {
    const last = trades[trades.length - 1];
    page = await tr.aggTrades({ symbol, fromId: last.a + 1, limit: 1000 });
    onPage(page.length);
    for (const x of page) {
      if (x.T >= t1) { more = false; break; }
      trades.push(x);
    }
    if (page.length < 1000) more = false;
  }
  let pred = null;
  if (trades.length && trades[0].a > 0) {
    const pr = await tr.aggTrades({ symbol, fromId: trades[0].a - 1, limit: 1 });
    onPage(pr.length);
    if (pr.length && pr[0].a === trades[0].a - 1) pred = pr[0];
  }
  return { pred, trades };
}

// All tokens, at most `concurrency` in flight; returns per-token results in token order.
export async function fetchWindow(tr, tokens, t0, t1, { concurrency = 6, onToken = () => {} } = {}) {
  const out = new Array(tokens.length);
  let next = 0;
  async function worker() {
    while (next < tokens.length) {
      const j = next++;
      let records = 0;
      out[j] = await fetchTokenWindow(tr, tokens[j], t0, t1, (k) => { records += k; onToken(j, { records, done: false }); });
      onToken(j, { records: out[j].trades.length, done: true });
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tokens.length) }, worker));
  return out;
}

// Live reading of a window from the market streams (paper §4.2, Phase 1).
export class LiveCollector {
  constructor({ tokens, t0, t1, streamBase, WebSocketImpl = globalThis.WebSocket, onTrade = () => {}, onStatus = () => {} }) {
    Object.assign(this, { tokens, t0, t1, streamBase: streamBase.replace(/\/$/, ''), WebSocketImpl, onTrade, onStatus });
    this.index = new Map(tokens.map((s, j) => [s, j]));
    this.lastBefore = tokens.map(() => null);
    this.trades = tokens.map(() => []);
    this.lastSeenId = tokens.map(() => null);
    this.missing = tokens.map(() => 0);
    this.messages = 0;
    this.reconnects = 0;
    this.stopped = false;
  }
  // One combined stream per group of at most 200 markets, which keeps every URL short.
  urls() {
    const out = [];
    for (let i = 0; i < this.tokens.length; i += 200) {
      out.push(`${this.streamBase}/stream?streams=` + this.tokens.slice(i, i + 200).map((s) => s.toLowerCase() + '@aggTrade').join('/'));
    }
    return out;
  }
  start() {
    this.sockets = [];
    return Promise.all(this.urls().map((url) => new Promise((resolve, reject) => {
      let opened = false;
      const open = () => {
        const ws = new this.WebSocketImpl(url);
        this.sockets.push(ws);
        ws.onopen = () => {
          this.onStatus({ connected: true, reconnects: this.reconnects });
          if (!opened) { opened = true; resolve(); }
        };
        ws.onmessage = (ev) => this.handle(ev.data);
        ws.onerror = () => { if (!opened) { opened = true; reject(new SourceBlockedError('cannot connect to ' + this.streamBase)); } };
        ws.onclose = () => {
          this.onStatus({ connected: false, reconnects: this.reconnects });
          if (!this.stopped && opened) { this.reconnects++; setTimeout(open, 500); }
        };
      };
      open();
    }))).catch((err) => { this.stop(); throw err; });
  }
  handle(raw) {
    let m;
    try { m = JSON.parse(typeof raw === 'string' ? raw : String(raw)); } catch { return; }
    const d = m.data || m;
    if (!d || d.e !== 'aggTrade') return;
    const j = this.index.get(d.s);
    if (j === undefined) return;
    this.messages++;
    const tr = { a: d.a, p: d.p, T: d.T };
    const seen = this.lastSeenId[j];
    if (seen !== null) {
      if (tr.a <= seen) return; // duplicate after a reconnect
      if (tr.a > seen + 1 && tr.T >= this.t0 && tr.T < this.t1) this.missing[j] += tr.a - seen - 1;
    }
    this.lastSeenId[j] = tr.a;
    if (tr.T < this.t0) { this.lastBefore[j] = tr; return; }
    if (tr.T >= this.t1) return;
    this.trades[j].push(tr);
    this.onTrade(j, tr);
  }
  stop() {
    this.stopped = true;
    for (const ws of this.sockets || []) { try { ws.close(); } catch { /* already closed */ } }
  }
  // predFetcher(symbol, id) -> trade with that id, used when the stream did not deliver the
  // predecessor of the first trade of the window (quiet token, or late connection).
  async finalize(predFetcher = null) {
    const perToken = [];
    for (let j = 0; j < this.tokens.length; j++) {
      const trades = this.trades[j];
      let pred = null;
      if (trades.length) {
        const lb = this.lastBefore[j];
        if (lb && lb.a === trades[0].a - 1) pred = lb;
        else if (predFetcher) {
          try { pred = await predFetcher(this.tokens[j], trades[0].a - 1); } catch { pred = null; }
        }
      }
      perToken.push({ pred, trades });
    }
    return { perToken, missing: [...this.missing], messages: this.messages, reconnects: this.reconnects };
  }
}
