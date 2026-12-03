// The numbered pipeline of the "Run an epoch" panel.
import { $, $$, el, setChip } from './dom.js';

const CHIP = { idle: ['', 'waiting'], running: ['run', 'running'], done: ['ok', 'done'], fail: ['bad', 'failed'], skip: ['', 'skipped'], warn: ['warn', 'check'] };

export function step(name) {
  const li = $(`.step[data-step="${name}"]`);
  const chip = $('[data-chip]', li);
  const content = $('[data-content]', li);
  return {
    li,
    content,
    state(s, text) {
      li.dataset.state = s;
      const [cls, def] = CHIP[s] || CHIP.idle;
      setChip(chip, cls, text || def);
    },
    fill(...nodes) {
      content.replaceChildren(...nodes.flat().filter(Boolean));
    },
    add(...nodes) {
      content.append(...nodes.flat().filter(Boolean));
    },
  };
}

export function resetRail() {
  for (const li of $$('.step')) {
    li.dataset.state = 'idle';
    setChip($('[data-chip]', li), '', 'waiting');
    $('[data-content]', li).replaceChildren();
  }
}

export function kv(pairs) {
  return el('dl', { class: 'kv' }, pairs.filter(Boolean).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));
}

export function callout(text, kind = '') {
  const node = el('div', { class: 'callout' + (kind ? ' ' + kind : '') });
  if (text instanceof Node) node.append(text);
  else node.innerHTML = text;
  return node;
}
