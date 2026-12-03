// Promise wrapper around the VDF worker, with progress callbacks and cancellation.

export class VdfClient {
  constructor() {
    this.nextId = 1;
    this.pending = new Map();
    this.spawn();
  }
  spawn() {
    this.worker = new Worker(new URL('./vdf-worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev) => {
      const { id, progress, result, error } = ev.data;
      const p = this.pending.get(id);
      if (!p) return;
      if (progress) { if (p.onProgress) p.onProgress(progress); return; }
      this.pending.delete(id);
      if (error) p.reject(new Error(error));
      else p.resolve(result);
    };
    this.worker.onerror = (ev) => {
      for (const p of this.pending.values()) p.reject(new Error(ev.message || 'VDF worker failed'));
      this.pending.clear();
    };
  }
  call(cmd, payload, onProgress) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress });
      this.worker.postMessage({ id, cmd, ...payload });
    });
  }
  // x: BigInt group element. Resolves to { y, pi, l (BigInt), kappa, evalMs, proveMs }.
  async evalProve(x, T, onProgress) {
    const r = await this.call('evalProve', { x: x.toString(16), T }, onProgress);
    return { ...r, y: BigInt('0x' + r.y), pi: BigInt('0x' + r.pi), l: BigInt('0x' + r.l) };
  }
  async bench(ms = 700) {
    return (await this.call('bench', { ms })).rate;
  }
  cancel() {
    this.worker.terminate();
    for (const p of this.pending.values()) p.reject(new Error('cancelled'));
    this.pending.clear();
    this.spawn();
  }
}
