// Runs the sequential squarings off the main thread.
import { evaluate, prove, chooseProofParams, benchSquarings } from '../core/vdf.js';

self.onmessage = async (ev) => {
  const { id, cmd } = ev.data;
  try {
    if (cmd === 'evalProve') {
      const x = BigInt('0x' + ev.data.x);
      const T = ev.data.T;
      const { kappa, gamma } = chooseProofParams(T);
      let last = 0;
      const report = (phase) => (done, total) => {
        const now = performance.now();
        if (now - last > 80 || done === total) {
          last = now;
          self.postMessage({ id, progress: { phase, done, total } });
        }
      };
      const t0 = performance.now();
      const { y, checkpoints } = evaluate(x, T, { kappa, gamma, onProgress: report('eval') });
      const t1 = performance.now();
      self.postMessage({ id, progress: { phase: 'prove', done: 0, total: gamma > 1 ? gamma : T, gamma, kappa } });
      const { pi, l } = await prove(x, y, T, checkpoints, kappa, report('prove'), gamma);
      const t2 = performance.now();
      self.postMessage({ id, result: { y: y.toString(16), pi: pi.toString(16), l: l.toString(16), kappa, gamma, evalMs: t1 - t0, proveMs: t2 - t1 } });
    } else if (cmd === 'bench') {
      // warm-up first: the first squarings run before the engine has optimized the loop
      benchSquarings(250);
      self.postMessage({ id, result: { rate: benchSquarings(ev.data.ms || 700) } });
    } else {
      throw new Error('unknown command ' + cmd);
    }
  } catch (err) {
    self.postMessage({ id, error: err.message || String(err) });
  }
};
