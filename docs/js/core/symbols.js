// Quote and base assets of Binance spot symbols, shared by the market picker of the website
// and by tools/scan-windows.mjs, so that "the 20 most traded USDT pairs" means the same basket.

// Quote assets recognised in symbols, longest first so that FDUSD wins over USD.
export const QUOTES = ['FDUSD', 'USDT', 'USDC', 'USD1', 'TUSD', 'BTC', 'ETH', 'BNB', 'EUR', 'TRY', 'BRL', 'JPY', 'MXN', 'ARS', 'PLN', 'ZAR', 'UAH', 'RON', 'COP', 'CZK', 'IDR', 'AUD', 'GBP'];
// Stablecoins and fiat: pairs of two of them barely move, so they are left out of the rankings.
export const STABLE = new Set(['USDC', 'USDT', 'FDUSD', 'TUSD', 'USDP', 'DAI', 'USD1', 'BUSD', 'EUR', 'EURI', 'AEUR', 'USDE', 'PYUSD', 'RLUSD', 'XUSD', 'U']);

export function quoteOf(sym) {
  for (const q of QUOTES) if (sym.endsWith(q) && sym.length > q.length) return q;
  return null;
}

export const baseOf = (sym) => {
  const q = quoteOf(sym);
  return q ? sym.slice(0, -q.length) : sym;
};

// The n most traded markets quoted in `quote` (24-hour trade counts), stablecoin bases excluded.
// rows: [{ symbol, count }].
export function mostTraded(rows, n, quote = 'USDT') {
  return rows
    .filter((m) => quoteOf(m.symbol) === quote && !STABLE.has(baseOf(m.symbol)))
    .sort((a, b) => b.count - a.count)
    .slice(0, n)
    .map((m) => m.symbol);
}
