// "What does the delay cost?": Assumption 2a of the paper, Delta > A tau, in numbers.
import { $, el, fmtInt, fmtDuration, fmtSci, pow2 } from './dom.js';

// 2048-bit modular squarings per second in a recent browser on a laptop (BigInt); the
// measured value replaces it.
const TYPICAL_BROWSER = 300_000;

export function initCost(state) {

  function metric(k, v, note) {
    return el('div', { class: 'metric' }, el('span', { class: 'k' }, k), el('span', { class: 'v' }, v), note ? el('span', { class: 'note' }, note) : null);
  }

  function render() {
    const raw = 10 ** Number($('#cost-A').value); // logarithmic slider, A from 1 to 1000
    const A = raw < 10 ? Math.round(raw * 10) / 10 : Math.round(raw);
    const tau = Math.max(1, Number($('#cost-tau').value) || 300);
    $('#cost-A-v').textContent = String(A);
    const speed = state.speed || TYPICAL_BROWSER;
    const delta = A * tau;
    const Treq = speed * delta;
    // a new evaluation starts every tau seconds and lasts delta: delta / tau = A run at once
    const overlap = Math.ceil(delta / tau);
    // the delay chosen for the visitor's runs
    const T = (state.runT && state.runT()) || 1 << 20;
    const dRun = T / speed;
    $('#cost-metrics').replaceChildren(
      metric('Squarings per second', fmtInt(speed), state.speed ? 'measured on this device' : 'typical laptop browser; press Measure'),
      metric('Required delay Δ', fmtDuration(delta), `Aτ with A = ${A}`),
      metric('Required T', fmtSci(Treq), 'sequential squarings per epoch'),
      metric('Evaluations at once', String(overlap), 'Δ/τ = A: one per epoch still in its delay phase, whatever τ'),
      metric('Delay of your runs', fmtDuration(dRun), `T = ${Number.isInteger(Math.log2(T)) ? pow2(T) : fmtSci(T)}, chosen above; ${dRun >= delta * 0.995 ? 'meets' : fmtInt(delta / dRun) + '× below'} the requirement`),
      metric('Verification', 'a few ms', 'two exponentiations with 256-bit exponents, whatever T is'),
    );
  }

  for (const id of ['#cost-A', '#cost-tau']) $(id).addEventListener('input', render);
  for (const id of ['#run-T', '#run-tau']) $(id).addEventListener('change', render);
  document.addEventListener('speed', render);
  $('#cost-bench').onclick = async (ev) => {
    const b = ev.currentTarget;
    b.disabled = true;
    b.textContent = 'Measuring…';
    try {
      await state.measureSpeed(900);
      b.textContent = 'Measure again';
    } catch {
      b.textContent = 'Measurement failed';
    } finally {
      b.disabled = false;
      render();
    }
  };
  render();
}
