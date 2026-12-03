// Canvas drawings: the pulse matrix, the tape of bits, the raster of a reading.
import { css, reducedMotion } from './dom.js';

function setupCanvas(canvas, cssW, cssH) {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.max(1, Math.round(cssW * dpr));
  canvas.height = Math.max(1, Math.round(cssH * dpr));
  canvas.style.height = cssH + 'px';
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

const tokenAlpha = (j) => (j === undefined || j === null ? 1 : 1 - 0.13 * (j % 5));

// 256-bit value as a 16 x 16 grid, most significant bit first, row by row.
export function drawMatrix(canvas, hex) {
  canvas.width = 16;
  canvas.height = 16;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = css('--sunk');
  ctx.fillRect(0, 0, 16, 16);
  if (!hex) return;
  ctx.fillStyle = css('--beacon');
  for (let i = 0; i < 256; i++) {
    const byte = parseInt(hex.substr((i >> 3) * 2, 2), 16);
    if ((byte >> (7 - (i & 7))) & 1) ctx.fillRect(i & 15, i >> 4, 1, 1);
  }
}

// Whole reading as a raster: one cell per bit, upticks and downticks in two colours.
export function drawRaster(canvas, bits, tok = null, { maxHeight = 220 } = {}) {
  const cssW = canvas.clientWidth || canvas.parentElement.clientWidth || 600;
  const N = bits.length;
  let cell = 4;
  while (cell > 1 && Math.ceil(N / Math.floor(cssW / cell)) * cell > maxHeight) cell--;
  const cols = Math.max(1, Math.floor(cssW / cell));
  const rows = Math.max(1, Math.ceil(N / cols));
  const ctx = setupCanvas(canvas, cssW, Math.max(rows * cell, 8));
  const up = css('--up');
  const down = css('--down');
  ctx.clearRect(0, 0, cssW, rows * cell);
  const gap = cell >= 3 ? 0.6 : 0;
  for (let i = 0; i < N; i++) {
    ctx.globalAlpha = tokenAlpha(tok ? tok[i] : null);
    ctx.fillStyle = bits[i] ? up : down;
    ctx.fillRect((i % cols) * cell, Math.floor(i / cols) * cell, cell - gap, cell - gap);
  }
  ctx.globalAlpha = 1;
}

// The hero tape: ticks above (1) and below (0) a baseline, scrolling slowly.
export class Tape {
  constructor(canvas) {
    this.canvas = canvas;
    this.bits = null;
    this.tok = null;
    this.offset = 0;
    this.pitch = 3;
    this.speed = 24; // bits per second
    this.raf = null;
    this.last = null;
    new ResizeObserver(() => this.draw()).observe(canvas);
  }
  set(bits, tok = null) {
    this.bits = bits;
    this.tok = tok;
    this.offset = 0;
    this.draw();
    if (!reducedMotion() && bits && bits.length) this.play();
  }
  play() {
    if (this.raf) return;
    const step = (t) => {
      if (this.last !== null) this.offset += ((t - this.last) / 1000) * this.speed;
      this.last = t;
      this.draw();
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }
  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
    this.last = null;
  }
  draw() {
    const cssW = this.canvas.clientWidth || 800;
    const cssH = 76;
    const ctx = setupCanvas(this.canvas, cssW, cssH);
    ctx.clearRect(0, 0, cssW, cssH);
    const mid = cssH / 2;
    ctx.fillStyle = css('--rule');
    ctx.fillRect(0, mid - 0.5, cssW, 1);
    const bits = this.bits;
    if (!bits || !bits.length) return;
    const up = css('--up');
    const down = css('--down');
    const n = Math.ceil(cssW / this.pitch) + 1;
    const N = bits.length;
    const base = Math.floor(this.offset);
    const frac = this.offset - base;
    for (let k = 0; k < n; k++) {
      const i = (base + k) % N;
      const x = (k - frac) * this.pitch;
      ctx.globalAlpha = tokenAlpha(this.tok ? this.tok[i] : null);
      if (bits[i]) { ctx.fillStyle = up; ctx.fillRect(x, mid - 26, this.pitch - 1, 26); }
      else { ctx.fillStyle = down; ctx.fillRect(x, mid + 1, this.pitch - 1, 26); }
    }
    ctx.globalAlpha = 1;
  }
}

export function gauge(container, value, eta) {
  const max = Math.max(2 * eta, (value || 0) * 1.08, eta * 1.2);
  const pct = Math.max(0, Math.min(100, ((value || 0) / max) * 100));
  const etaPct = (eta / max) * 100;
  container.innerHTML = '';
  const g = document.createElement('div');
  g.className = 'gauge';
  const fill = document.createElement('div');
  fill.className = 'fill' + (value >= eta ? '' : ' bad');
  const mark = document.createElement('div');
  mark.className = 'eta';
  mark.style.left = `calc(${etaPct}% - 1px)`;
  g.append(fill, mark);
  const legend = document.createElement('div');
  legend.className = 'gauge-legend';
  // the threshold label sits under its marker, kept inside the bar near the left edge
  const anchor = etaPct < 10 ? `left:${etaPct}%;transform:none` : `left:${etaPct}%`;
  legend.innerHTML = `<span class="eta-l" style="${anchor}">η = ${eta}</span><span></span><span>${Math.round(max)} bits</span>`;
  container.append(g, legend);
  requestAnimationFrame(() => { fill.style.width = pct + '%'; });
}
