// A deterministic stand-in for Binance's public market data, for end-to-end tests:
//   REST       GET /api/v3/time, GET /api/v3/aggTrades, GET /api/v3/ticker/24hr
//   WS API     /ws-api/v3  methods `time`, `trades.aggregate`, `ticker.24hr`
//   streams    /stream?streams=<symbol>@aggTrade/...  (combined), /ws/<symbol>@aggTrade
// Trades are a pure function of (symbol, minute), so every interface returns the same
// records. DROP (0..1) makes the live streams lose that fraction of messages.
//
//   node tests/mock/binance-mock.mjs [port] [drop]      (needs the `ws` package)
import http from 'node:http';
import { createHash } from 'node:crypto';
import { WebSocketServer } from 'ws';

const PORT = Number(process.argv[2] || 9100);
const DROP = Number(process.argv[3] || 0);
const RATES = { ADAUSDT: 0.4, BCHUSDT: 0.25, BNBUSDT: 5, BTCUSDT: 30, DOGEUSDT: 1, ETHUSDT: 12, LINKUSDT: 1, SOLUSDT: 3, TRXUSDT: 0.7, XLMUSDT: 0.2, XRPUSDT: 1.5, AVAXUSDT: 1.2, LTCUSDT: 0.9, USDCUSDT: 6, ETHBTC: 0.15 };
const BASE_PRICE = { ADAUSDT: 0.35, BCHUSDT: 450, BNBUSDT: 600, BTCUSDT: 80000, DOGEUSDT: 0.12, ETHUSDT: 3000, LINKUSDT: 14, SOLUSDT: 150, TRXUSDT: 0.25, XLMUSDT: 0.1, XRPUSDT: 0.5, AVAXUSDT: 25, LTCUSDT: 90, USDCUSDT: 1, ETHBTC: 0.0375 };
const MIN = 60_000;
const ORIGIN = Math.floor((Date.now() - 6 * 3600_000) / MIN); // first minute served
const LAST = Math.floor((Date.now() + 6 * 3600_000) / MIN);

function h(...parts) {
  return createHash('sha256').update(parts.join('|')).digest();
}

// number of trades of `sym` in minute b (deterministic, roughly Poisson around the rate)
function countIn(sym, b) {
  const lam = RATES[sym] * 60;
  const u = h('n', sym, b).readUInt32BE(0) / 2 ** 32;
  return Math.max(0, Math.round(lam * (0.6 + 0.8 * u)));
}

const prefix = new Map(); // sym -> Int32Array prefix counts from ORIGIN
for (const sym of Object.keys(RATES)) {
  const n = LAST - ORIGIN + 2;
  const p = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) p[i + 1] = p[i] + countIn(sym, ORIGIN + i);
  prefix.set(sym, p);
}
const ID0 = 1_000_000;

function block(sym, b) {
  if (b < ORIGIN || b > LAST) return []; // no trades outside the twelve hours served
  const n = countIn(sym, b);
  const p = prefix.get(sym);
  const first = ID0 + p[b - ORIGIN];
  const offs = [];
  for (let k = 0; k < n; k++) offs.push(Math.floor((h('t', sym, b, k).readUInt32BE(0) / 2 ** 32) * MIN));
  offs.sort((x, y) => x - y);
  const tick = BASE_PRICE[sym] / 10000;
  return offs.map((o, k) => {
    const id = first + k;
    let level = Math.floor(Math.sin((b * 60 + o / 1000) / 900) * 40);
    let r = h('p', sym, id).readUInt8(0) % 5; // 0..4, some repeats give zero-ticks
    if (sym === 'USDCUSDT') { level = 0; r = h('p', sym, id).readUInt8(0) < 8 ? 1 : 0; } // a stablecoin pair: the price rarely moves
    return { a: id, p: (BASE_PRICE[sym] + tick * (level + r)).toFixed(8), T: b * MIN + o };
  });
}

function blockOfId(sym, id) {
  const p = prefix.get(sym);
  const target = id - ID0;
  let lo = 0;
  let hi = p.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (p[mid] <= target) lo = mid; else hi = mid - 1;
  }
  return ORIGIN + lo;
}

function aggTrades({ symbol, fromId, startTime, endTime, limit = 500 }) {
  if (!RATES[symbol]) throw Object.assign(new Error('Invalid symbol.'), { code: -1121 });
  limit = Math.min(Number(limit) || 500, 1000);
  const now = Date.now();
  const out = [];
  if (fromId !== undefined && fromId !== null) {
    for (let b = blockOfId(symbol, Number(fromId)); b <= LAST && out.length < limit; b++) {
      for (const t of block(symbol, b)) {
        if (t.a < Number(fromId) || t.T > now) continue;
        out.push(t);
        if (out.length >= limit) break;
      }
      if (b * MIN > now) break;
    }
    return out;
  }
  const s = startTime !== undefined ? Number(startTime) : now - 3600_000;
  const e = endTime !== undefined ? Number(endTime) : now;
  if (startTime === undefined && endTime === undefined) {
    // most recent trades
    const all = [];
    for (let b = Math.floor(now / MIN) - 2; b <= Math.floor(now / MIN); b++) all.push(...block(symbol, b).filter((t) => t.T <= now));
    return all.slice(-limit);
  }
  for (let b = Math.floor(s / MIN); b <= Math.floor(e / MIN) && out.length < limit; b++) {
    for (const t of block(symbol, b)) {
      if (t.T < s || t.T > e || t.T > now) continue;
      out.push(t);
      if (out.length >= limit) break;
    }
  }
  return out;
}

// 24-hour statistics (type MINI) of every symbol, plus one that stopped trading.
function ticker24hr() {
  const now = Date.now();
  const rows = Object.keys(RATES).map((s) => ({ symbol: s, count: Math.round(RATES[s] * 86400), lastPrice: BASE_PRICE[s].toFixed(8), openTime: now - 86400000, closeTime: now }));
  rows.push({ symbol: 'OLDUSDT', count: 0, lastPrice: '0', openTime: now - 9e8, closeTime: now - 8e8 });
  return rows;
}

const full = (t) => ({ a: t.a, p: t.p, q: '0.01000000', f: t.a * 2, l: t.a * 2, T: t.T, m: false, M: true });

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  try {
    if (url.pathname === '/api/v3/time') return send(200, { serverTime: Date.now() });
    if (url.pathname === '/api/v3/ticker/24hr') return send(200, ticker24hr());
    if (url.pathname === '/api/v3/aggTrades') {
      const q = Object.fromEntries(url.searchParams);
      return send(200, aggTrades(q).map(full));
    }
    send(404, { code: -1, msg: 'not found' });
  } catch (err) {
    send(400, { code: err.code || -1, msg: err.message });
  }
});

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req)));

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/ws-api/v3')) {
    let weight = 2;
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      try {
        let result;
        if (m.method === 'time') result = { serverTime: Date.now() };
        else if (m.method === 'trades.aggregate') { weight += 4; result = aggTrades(m.params || {}).map(full); }
        else if (m.method === 'ticker.24hr') {
          weight += 80;
          result = ticker24hr();
        }
        else throw new Error('Unknown method.');
        ws.send(JSON.stringify({ id: m.id, status: 200, result, rateLimits: [{ rateLimitType: 'REQUEST_WEIGHT', interval: 'MINUTE', intervalNum: 1, limit: 6000, count: weight }] }));
      } catch (err) {
        ws.send(JSON.stringify({ id: m.id, status: 400, error: { code: err.code || -1, msg: err.message } }));
      }
    });
    return;
  }
  // market streams
  let syms = [];
  let combined = false;
  if (url.pathname === '/stream') { combined = true; syms = (url.searchParams.get('streams') || '').split('/').map((s) => s.split('@')[0].toUpperCase()); }
  else if (url.pathname.startsWith('/ws/')) syms = [url.pathname.slice(4).split('@')[0].toUpperCase()];
  syms = syms.filter((s) => RATES[s]);
  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const sym of syms) {
      for (let b = Math.floor(last / MIN); b <= Math.floor(now / MIN); b++) {
        for (const t of block(sym, b)) {
          if (t.T <= last || t.T > now) continue;
          if (DROP > 0 && Math.random() < DROP) continue;
          const data = { e: 'aggTrade', E: now, s: sym, ...full(t) };
          ws.send(JSON.stringify(combined ? { stream: sym.toLowerCase() + '@aggTrade', data } : data));
        }
      }
    }
    last = now;
  }, 50);
  ws.on('close', () => clearInterval(timer));
});

server.listen(PORT, () => console.log(`mock Binance on http://localhost:${PORT} (drop ${DROP})`));
