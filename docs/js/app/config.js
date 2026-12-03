// Site configuration. On GitHub Pages (https://<owner>.github.io/<repo>/) the link to the
// source code is derived automatically; elsewhere, fill in OVERRIDES. The reference to the
// paper is written in index.html.
import { DEFAULT_ENDPOINTS } from '../core/sources.js';

const OVERRIDES = {
  // Link to the source code, shown in the About section.
  repoUrl: null,
};

function fromGitHubPages() {
  const host = location.hostname;
  if (!host.endsWith('.github.io')) return null;
  const owner = host.slice(0, -'.github.io'.length);
  const repo = location.pathname.split('/').filter(Boolean)[0] || `${owner}.github.io`;
  return { repoUrl: `https://github.com/${owner}/${repo}` };
}

const qs = new URLSearchParams(location.search);
const gh = fromGitHubPages() || {};
const list = (key, fallback) => (qs.get(key) ? qs.get(key).split(',') : fallback);

export const CONFIG = Object.freeze({
  // The example pulse shown before the first run: { params, record }.
  example: 'example/pulse.json',
  repoUrl: OVERRIDES.repoUrl || gh.repoUrl || null,
  // ?wsapi= and ?stream= override the Binance endpoints (useful for local testing)
  endpoints: {
    wsapi: list('wsapi', DEFAULT_ENDPOINTS.wsapi),
    stream: list('stream', DEFAULT_ENDPOINTS.stream),
  },
  // Lag after the window closes before its records are read from the archive (rho_fin).
  rhoFinMs: 10_000,
  // Attacker speed-up A of the true delay, which lasts A·τ on this device (Assumption 2a of
  // the paper); ?A= overrides it, for tests.
  trueA: Number(qs.get('A')) > 0 ? Number(qs.get('A')) : 10,
});
