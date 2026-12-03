// Small DOM and formatting helpers.

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

const nf = new Intl.NumberFormat('en-US');
export const fmtInt = (n) => (n === null || n === undefined ? '–' : nf.format(Math.round(n)).replace(/,/g, ' '));
export const fmtNum = (n, d = 1) => (n === null || n === undefined || !Number.isFinite(n) ? '–' : n.toFixed(d));
export const fmtMs = (ms) => (ms < 1000 ? `${ms.toFixed(ms < 10 ? 1 : 0)} ms` : `${(ms / 1000).toFixed(ms < 10000 ? 2 : 1)} s`);

export function fmtDuration(s) {
  if (!Number.isFinite(s)) return '–';
  if (s < 1) return `${(s * 1000).toFixed(0)} ms`;
  if (s < 120) return `${s.toFixed(s < 10 ? 1 : 0)} s`;
  if (s < 7200) return `${(s / 60).toFixed(s < 600 ? 1 : 0)} min`;
  if (s < 172800) return `${(s / 3600).toFixed(1)} h`;
  return `${(s / 86400).toFixed(1)} days`;
}

// A window length in words: fmtTau(300) = "5 minutes", fmtTau(30, true) = "30-second".
export function fmtTau(s, adjective = false) {
  const [n, unit] = s % 60 === 0 ? [s / 60, 'minute'] : [s, 'second'];
  return adjective ? `${n}-${unit}` : `${n} ${unit}${n === 1 ? '' : 's'}`;
}

export function fmtSci(x) {
  if (!Number.isFinite(x)) return '–';
  if (x < 1e5) return fmtInt(x);
  const e = Math.floor(Math.log10(x));
  const m = x / 10 ** e;
  return `${m.toFixed(1)}·10${String(e).split('').map((c) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+c]).join('')}`;
}

export const pow2 = (T) => {
  const k = Math.log2(T);
  return Number.isInteger(k) ? `2${String(k).split('').map((c) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+c]).join('')}` : fmtInt(T);
};

export function utc(ms, withDate = true) {
  const d = new Date(ms).toISOString();
  return withDate ? `${d.slice(0, 10)} ${d.slice(11, 19)}` : d.slice(11, 19);
}

export function windowLabel(startMs, endMs) {
  return `${utc(startMs)} → ${utc(endMs, false)} UTC`;
}

export const shortHex = (h, n = 8) => (h ? `${h.slice(0, n)}…${h.slice(-4)}` : '–');

export function hexLines(h, per = 16) {
  const out = [];
  for (let i = 0; i < h.length; i += per) out.push(h.slice(i, i + per).replace(/(.{4})/g, '$1 ').trim());
  return out;
}

export function setChip(chip, state, text) {
  chip.className = 'chip' + (state ? ' ' + state : '');
  chip.textContent = text;
}

export async function copyText(text, button) {
  const old = button ? button.textContent : null;
  try {
    await navigator.clipboard.writeText(text);
    if (button) button.textContent = 'Copied';
  } catch {
    if (button) button.textContent = 'Copy failed';
  }
  if (button) setTimeout(() => { button.textContent = old; }, 1400);
}

export function downloadJSON(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function css(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function onThemeChange(fn) {
  const mq = matchMedia('(prefers-color-scheme: dark)');
  mq.addEventListener('change', fn);
  new MutationObserver(fn).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
