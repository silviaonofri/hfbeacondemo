// The basket of markets used by the visitor's runs: the paper's eleven markets by default, or any
// set of Binance spot markets. It is part of the parameters of a run, hence of its value.
import { CONFIG } from './config.js';
import { $, el, fmtInt, fmtNum, fmtTau } from './dom.js';
import { TOKENS, canonicalTokens, sameBasket, SYMBOL_RE } from '../core/params.js';
import { openTransport } from '../core/sources.js';
import { quoteOf, mostTraded } from '../core/symbols.js';

const STORE_KEY = 'uhf-beacon.markets';
const FILTERS = ['USDT', 'USDC', 'FDUSD', 'BTC', 'ETH', 'BNB', 'EUR', 'TRY', 'all'];

const PRESETS = [
  { id: 'paper', label: 'Paper basket', tokens: () => [...TOKENS] },
  { id: 'btc', label: 'BTC only', tokens: () => ['BTCUSDT'] },
  { id: 'eth', label: 'ETH only', tokens: () => ['ETHUSDT'] },
  { id: 'btceth', label: 'BTC + ETH', tokens: () => ['BTCUSDT', 'ETHUSDT'] },
  { id: 'majors', label: 'Majors', tokens: () => ['BNBUSDT', 'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT'] },
  {
    id: 'top20', label: '20 most traded USDT pairs', needsList: true,
    tokens: (list) => mostTraded(list, 20, 'USDT'),
  },
];

function readStored() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? canonicalTokens(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function fromUrl() {
  const v = new URLSearchParams(location.search).get('markets');
  if (!v) return null;
  try { return canonicalTokens(v.split(',')); } catch { return null; }
}

export class Markets {
  constructor() {
    this.listeners = [];
    this.universe = null; // Map symbol -> { count, last }
    this.loading = null;
    this.selected = fromUrl() || readStored() || [...TOKENS];
  }
  get tokens() {
    return [...this.selected];
  }
  get defaultTokens() {
    return [...TOKENS];
  }
  onChange(fn) {
    this.listeners.push(fn);
  }
  isPaperBasket(tokens = this.selected) {
    return sameBasket(tokens, TOKENS);
  }
  set(tokens, { remember = true } = {}) {
    const t = canonicalTokens(tokens);
    if (!t.length) throw new Error('Choose at least one market.');
    this.selected = t;
    if (remember) {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(t)); } catch { /* private mode: keep it in memory */ }
      try {
        const u = new URL(location.href);
        if (sameBasket(t, this.defaultTokens)) u.searchParams.delete('markets');
        else u.searchParams.set('markets', t.join(','));
        u.search = u.searchParams.toString().replace(/%2C/g, ',');
        history.replaceState(null, '', u);
      } catch { /* the address is only a convenience */ }
    }
    for (const fn of this.listeners) fn(t);
  }
  label(tokens = this.selected) {
    const p = PRESETS.find((x) => !x.needsList && sameBasket(tokens, x.tokens()));
    if (p) return p.label;
    return tokens.length === 1 ? tokens[0] : `${tokens.slice(0, 3).join(', ')}${tokens.length > 3 ? ` and ${tokens.length - 3} more` : ''}`;
  }
  // The 24-hour trade counts of every market, loaded once; the listeners are told when they arrive.
  loadUniverse() {
    if (this.universe) return Promise.resolve(this.universe);
    if (!this.loading) {
      this.loading = (async () => {
        const tr = await openTransport('wsapi', CONFIG.endpoints.wsapi);
        try {
          const rows = await tr.markets();
          this.universe = new Map(rows.map((r) => [r.symbol, r]));
        } finally {
          tr.close();
        }
        for (const fn of this.listeners) fn(this.tokens);
        return this.universe;
      })().catch((err) => { this.loading = null; throw err; });
    }
    return this.loading;
  }
  // Rough size of one window for the current basket, from the 24-hour trade counts.
  estimate(tauS = 300) {
    if (!this.universe) return null;
    let records = 0;
    let requests = 0;
    let unknown = 0;
    for (const s of this.selected) {
      const m = this.universe.get(s);
      if (!m) { unknown++; continue; }
      const r = (m.count / 86400) * tauS;
      records += r;
      requests += 2 + Math.floor(r / 1000);
    }
    return { records, requests, unknown };
  }
}

// The "Markets" field and its picker panel in the Run section.
export function initMarketsUI(markets) {
  const summary = $('#markets-summary');
  const panel = $('#markets-panel');
  const toggle = $('#markets-edit');
  const chips = $('#markets-selected');
  const count = $('#markets-count');
  const list = $('#markets-list');
  const note = $('#markets-note');
  const q = $('#markets-q');
  const quote = $('#markets-quote');
  const status = $('#markets-status');
  const tauSel = $('#run-tau');
  const tauNow = () => Number(tauSel && tauSel.value) || 300;

  for (const f of FILTERS) quote.append(el('option', { value: f }, f === 'all' ? 'all quotes' : `quoted in ${f}`));

  const presetBox = $('#markets-presets');
  for (const p of PRESETS) {
    presetBox.append(el('button', {
      type: 'button', class: 'btn small', 'data-preset': p.id,
      onclick: async () => {
        try {
          if (p.needsList) await ensureList();
          markets.set(p.tokens(markets.universe ? [...markets.universe.values()] : []));
        } catch (err) { status.textContent = err.message; }
      },
    }, p.label));
  }

  function renderSummary() {
    const t = markets.tokens;
    const all = markets.universe ? [...markets.universe.values()] : null;
    for (const btn of presetBox.querySelectorAll('button')) {
      const p = PRESETS.find((x) => x.id === btn.dataset.preset);
      btn.setAttribute('aria-pressed', String(!!p && (!p.needsList || !!all) && sameBasket(t, p.tokens(all || []))));
    }
    summary.textContent = `${markets.label()} · ${t.length} market${t.length > 1 ? 's' : ''}`;
    count.textContent = `${t.length} selected`;
    chips.replaceChildren(...t.map((s) => el('span', { class: 'mchip' }, s,
      el('button', { type: 'button', 'aria-label': `Remove ${s}`, title: `Remove ${s}`, onclick: () => remove(s) }, '×'))));
    const tau = tauNow();
    const est = markets.estimate(tau);
    const parts = [];
    if (est) {
      parts.push(`About ${fmtInt(est.records)} trades and ${fmtInt(est.requests)} request${est.requests === 1 ? '' : 's'} to Binance per ${fmtTau(tau, true)} window, judging from the last 24 hours.`);
      if (est.requests * 4 > 4800) parts.push('That is more than Binance serves to one browser in a minute, so the download pauses at each minute boundary.');
      if (est.unknown) parts.push(`${est.unknown} of the chosen symbols are not traded on Binance at the moment.`);
    }
    parts.push(markets.isPaperBasket()
      ? 'This is the basket of the paper: eleven markets pooled so that a five-minute window clears the 512-bit target with a wide margin.'
      : 'The basket is one of the parameters of a run: the reproduction link carries it, so whoever replays your window reads the same markets.');
    note.textContent = parts.join(' ');
    renderList();
  }

  function remove(s) {
    const t = markets.tokens.filter((x) => x !== s);
    if (!t.length) { status.textContent = 'Keep at least one market.'; return; }
    markets.set(t);
  }

  function toggleSymbol(s, on) {
    const t = new Set(markets.tokens);
    if (on) t.add(s); else t.delete(s);
    if (!t.size) { status.textContent = 'Keep at least one market.'; renderList(); return; }
    markets.set([...t]);
  }

  // Trades per window of the length chosen in the Run controls, from the 24-hour count.
  function perWindow(count) {
    const x = (count * tauNow()) / 86400;
    return x < 10 ? fmtNum(x, 1) : fmtInt(x);
  }

  function renderList() {
    if (!markets.universe) return;
    const tau = tauNow();
    $('#markets-per').textContent = 'Per ' + (tau % 60 === 0 ? `${tau / 60} min` : `${tau} s`);
    const query = q.value.trim().toUpperCase();
    const f = quote.value;
    const chosen = new Set(markets.tokens);
    const rows = [...markets.universe.values()]
      .filter((m) => (f === 'all' || quoteOf(m.symbol) === f) && (!query || m.symbol.includes(query)))
      .sort((a, b) => b.count - a.count);
    const shown = rows.slice(0, 80);
    list.replaceChildren(...shown.map((m) => {
      const id = 'mk-' + m.symbol;
      const box = el('input', { type: 'checkbox', id, onchange: (ev) => toggleSymbol(m.symbol, ev.currentTarget.checked) });
      box.checked = chosen.has(m.symbol);
      return el('tr', {},
        el('td', {}, box),
        el('td', {}, el('label', { for: id, class: 'mono' }, m.symbol)),
        el('td', { class: 'r num' }, fmtInt(m.count)),
        el('td', { class: 'r num' }, perWindow(m.count)),
      );
    }));
    status.textContent = rows.length > shown.length ? `${fmtInt(rows.length)} markets match; the 80 most traded are listed, refine the search to see others.` : `${fmtInt(rows.length)} market${rows.length === 1 ? ' matches' : 's match'}.`;
    // a symbol typed in full can be added even if it is not in the list (it is checked when the run starts)
    if (!rows.length && SYMBOL_RE.test(query)) {
      list.replaceChildren(el('tr', {}, el('td', { colspan: 4 }, el('button', { type: 'button', class: 'btn small', onclick: () => toggleSymbol(query, true) }, `Add ${query} anyway`))));
    }
  }

  let loading = null;
  function ensureList() {
    if (markets.universe) return Promise.resolve(markets.universe);
    if (!loading) {
      status.textContent = 'Loading the list of Binance markets…';
      loading = markets.loadUniverse()
        .catch((err) => {
          loading = null;
          status.textContent = "The list of markets could not be loaded from Binance's public WebSocket API. You can still type a full symbol, such as AVAXUSDT. (" + err.message + ')';
          throw err;
        });
    }
    return loading;
  }

  toggle.onclick = () => {
    const open = panel.hidden;
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? 'Close' : 'Choose markets';
    if (open) { ensureList().catch(() => {}); q.focus(); }
  };
  $('#markets-done').onclick = () => { panel.hidden = true; toggle.setAttribute('aria-expanded', 'false'); toggle.textContent = 'Choose markets'; };
  $('#markets-reset').onclick = () => markets.set(markets.defaultTokens);
  q.addEventListener('input', renderList);
  quote.addEventListener('change', renderList);
  q.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    const s = q.value.trim().toUpperCase();
    if (markets.universe ? markets.universe.has(s) : SYMBOL_RE.test(s)) { toggleSymbol(s, true); q.select(); }
  });
  markets.onChange(renderSummary);
  if (tauSel) tauSel.addEventListener('change', renderSummary);
  renderSummary();
}
