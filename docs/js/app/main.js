// Entry point: the Run, Markets and Cost panels, and the speed of this device.
import { CONFIG } from './config.js';
import { $, el, copyText } from './dom.js';
import { VdfClient } from './vdf-client.js';
import { initRun } from './run.js';
import { initCost } from './cost.js';
import { Markets, initMarketsUI } from './markets.js';

const state = {
  vdf: new VdfClient(),
  markets: new Markets(),
  // 2048-bit modular squarings per second on this device, once measured
  speed: null,
  measuring: null,
};

// Measures the speed in the VDF worker and tells the panels, which listen to the 'speed' event.
state.measureSpeed = (ms = 600) => {
  if (!state.measuring) {
    state.measuring = state.vdf.bench(ms)
      .then((s) => {
        state.speed = s;
        document.dispatchEvent(new CustomEvent('speed'));
        return s;
      })
      .finally(() => { state.measuring = null; });
  }
  return state.measuring;
};

function main() {
  if (CONFIG.repoUrl) {
    $('#source-link').replaceChildren('Source code and specification: ', el('a', { href: CONFIG.repoUrl }, CONFIG.repoUrl.replace('https://', '')), '.');
    const src = $('#title-source');
    src.href = CONFIG.repoUrl;
    src.hidden = false;
  }
  initMarketsUI(state.markets);
  initRun(state);
  initCost(state);
  $('#bibtex-copy').onclick = (ev) => copyText($('#bibtex').textContent, ev.currentTarget);
  // the speed sets the true delay and the estimates of the durations
  state.measureSpeed(1000).catch(() => {});
}

main();
