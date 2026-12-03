# UHF Beacon demo

A browser demonstration of the randomness beacon of the paper

> Silvia Onofri, Andrey Shternshis, Stefano Marmi, Jeremy Clark.
> *High-Frequency Financial Data for Public Randomness*. arXiv:2611.38999, 2026.
> https://arxiv.org/abs/2611.38999

**Try it: https://silviaonofri.github.io/hfbeacondemo/**

The visitor chooses Binance spot markets, the length of a window (10 s to 5 min) and the
delay; the browser reads the window's trades, turns them into a bit string by the tick test
and, if a circuit breaker finds enough estimated entropy in it, hashes the string into a seed,
delays it by a Wesolowski verifiable delay function and hashes again into a 256-bit value. This
is the *basic version* of the construction in the paper (hash, delay, hash; Section 4.4).

Everything runs in the visitor's browser: the site is static and has no server-side part. Each
run is a beacon of a single epoch, whose value depends only on its parameters and on the
market, so anybody can reproduce it from a link.

> **Research demonstration.** Free public market data, no commercial purpose, outputs not
> intended for any real application. Not affiliated with Binance. No warranty.

| File | Content |
|---|---|
| `README.md` | this file: what the site does, how to run and test it, what each file does |
| `BEACON.md` | how the beacon works, in mathematical notation, with every implementation choice, the reproduction links, the reasons for the VDF, its toy and true delays, and what a real deployment needs |

## What the page does

* **Title.** The page opens with the title of the paper, the authors and their affiliations,
  and links to arXiv, the PDF, the code of the data analysis, the source of the demo (shown on
  GitHub Pages) and the BibTeX.
* **Run an epoch.** *Replay a closed window* reads a window from Binance's archive: the latest
  closed one, or the one that contains a start time entered in UTC. *Example* puts in the form
  the window of a pulse computed once from real data (26 October 2026, 16:40–16:45 UTC), whose
  value is known. *Live window* records the next window from the market streams, then reads it
  again from the archive and compares the two readings. The steps (observation, circuit
  breaker, seed, delay, value, reproduction) are shown one by one.
* **Toy or true delay.** The toy delay is T = 2²⁰ squarings, one to a few seconds depending on
  the device. The true delay meets Assumption 2a of the paper, Δ > Aτ with A = 10, on the
  visitor's own device: the page measures how many squarings per second the device makes and
  sets T accordingly, so the value takes about an hour for a five-minute window (52 and a half
  minutes of squarings, then about 5 for the proof) and about 11 minutes for a one-minute
  window. The line under the form says how long the chosen delay will take before you press
  *Start*, and the progress bar shows the time left.
* **Reproduction links.** Each run is a beacon of a single epoch whose parameters (markets,
  τ, T and the epoch e) fix everything else, so the same window with the same parameters
  always gives the same value. *Copy link* gives an address that carries the parameters and
  the value; whoever opens it presses *Start*, and the page recomputes the value and says
  whether it is identical. The link of a true delay also carries the output y and the proof π,
  so its reproduction checks the proof in milliseconds (Proposition 1 of the paper) instead of
  repeating the squarings. *Download record* saves the parameters, the record of the run and
  the link as JSON.
* **How it works**, **Delay cost** (the requirement Δ > Aτ of Assumption 2a in numbers, with
  a measurement of the visitor's device), **Paper** (how to cite: the reference, the links and
  the BibTeX) and **About** (disclaimer, data and privacy).

## Run it locally

No build step and no dependencies: plain ES modules in the browser, and Node 20 or later for
the small local server and the tests.

```bash
git clone https://github.com/silviaonofri/hfbeacondemo.git
cd hfbeacondemo
node tools/serve.mjs docs 8080
```

Then open http://localhost:8080. Opening `docs/index.html` directly as a file does not work,
because browsers do not load ES modules from `file://` addresses.

## Publish a copy

The site is the `docs/` folder, served as is. GitHub Pages publishes it with *Settings →
Pages → Deploy from a branch*, branch `main`, folder `/docs`; with a free account the
repository must be public. On GitHub Pages the link to the source code in the *About* section
is found automatically; for another host (Cloudflare Pages, Netlify, any static server), set
`OVERRIDES.repoUrl` in `docs/js/app/config.js`.

## What each file does

### Website (`docs/`)

| File | What it does |
|---|---|
| `docs/index.html` | the single page: the title (paper, authors, links), *Run an epoch*, *How the beacon works*, *Delay cost*, *Paper* (how to cite, BibTeX), disclaimer |
| `docs/.nojekyll` | tells GitHub Pages to serve the folder as is, without Jekyll |
| `docs/assets/style.css` | layout and the light and dark themes |
| `docs/assets/favicon.svg` | the icon: a tick up, a tick down, a tick up, and the pulse |
| `docs/assets/fonts/` | Archivo and IBM Plex Mono (WOFF2) with their SIL Open Font License texts |
| `docs/example/pulse.json` | the example of 26 October 2026 loaded by the *Example* button: its parameters and its record, in the shape of a downloaded record |

### Protocol (`docs/js/core/`)

| File | What it does |
|---|---|
| `params.js` | the eleven markets of the paper, canonical baskets, the public parameters, `pid` and the genesis seed, the window of an epoch |
| `sources.js` | reading Binance: WebSocket API (browsers), REST (Node), live market streams, paced to stay within Binance's request-weight limit |
| `encode.js` | from trades to bits: exact decimal comparison of prices, the tick test (eq. (1) of the paper), the merge of the markets by timestamp (`heapq.merge` semantics, as in the paper's analysis code) |
| `entropy.js` | the block estimator of the entropy rate (Algorithm 1 of the paper) and the circuit breaker (eq. (5)) |
| `hash.js` | SHA-256 and the domain separators D0, D1, D2, HG, HP, G0, PP |
| `bits.js` | bit strings: `enc(b)`, packing, base64 |
| `bytes.js` | byte helpers: hex, base64, big-endian integers, canonical JSON |
| `vdf.js` | Wesolowski's VDF in Z_N*/{±1} with N the RSA-2048 challenge modulus: hash to the group, hash to a prime, evaluation with checkpoints, proof (from sparse checkpoints for a long delay, with at most 2¹⁷ stored elements), verification, benchmark |
| `protocol.js` | one epoch (gate, seed, delay, value), the record of an epoch, the check of a record against itself and the audit with one's own reading of the window |
| `editdistance.js` | edit distance between bit strings, to say by how much two readings of a window differ |
| `symbols.js` | quote and base assets of Binance symbols, and the most traded markets of a quote asset |

### Interface (`docs/js/app/`)

| File | What it does |
|---|---|
| `main.js` | entry point: starts the panels, measures the speed of the device, sets the links to the source code, copies the BibTeX |
| `config.js` | the address of the example, the Binance endpoints, A of the true delay, the link to the source code (found automatically on GitHub Pages); `OVERRIDES` for other hosts |
| `run.js` | *Run an epoch*: the form, the toy and true delays with their durations, replay of a closed window (latest, chosen or the example) or recording of a live one, the pipeline step by step, reproduction links (reading, writing, comparison, check of the proof), download |
| `markets.js` | the market picker: presets, search over all Binance spot markets with their 24-hour trade counts, the basket kept in the browser and in the address |
| `cost.js` | *Delay cost*: the requirement Δ > Aτ in numbers, with a measurement of this device |
| `rail.js` | the numbered steps of *Run an epoch*, key-value lists, notes |
| `viz.js` | drawings: the 16 × 16 matrix of a value, the raster of bits, the entropy gauge |
| `vdf-client.js`, `vdf-worker.js` | run the VDF and the speed measurement in a Web Worker, so that the page stays responsive during the squarings |
| `dom.js` | small helpers for the page: elements, number and time formats, theme changes |

### Tools and tests

| File | What it does |
|---|---|
| `tools/serve.mjs` | a small static web server for local use |
| `tests/*.test.mjs` | unit tests (`npm test`): encoding, entropy estimator and gate, parameters, VDF (including the proof from sparse checkpoints), protocol and checks, edit distance, the example pulse |
| `tests/ref/*.py` | the estimator and the merge of the paper's analysis code, against which the JavaScript is checked |
| `tests/helpers.mjs` | random generators and synthetic trades for the tests |
| `tests/mock/binance-mock.mjs` | a deterministic stand-in for Binance (REST, WebSocket API, streams), optionally losing stream messages |
| `tests/e2e/e2e.cjs` | end-to-end test of the website in a headless browser against the mock |
| `package.json` | name, version and the `npm` scripts (`test`, `serve`) |
| `.gitignore` | keeps `node_modules` and system files out of git |

## Tests

```bash
npm test
```

The unit tests need Python 3 with NumPy for the cross-checks against the paper's code. The
end-to-end test drives the website in a headless browser against the mock of Binance, which
loses a few stream messages on purpose; it needs two packages and a browser for Playwright,
installed once:

```bash
npm i --no-save ws playwright
npx playwright install chromium
node tests/mock/binance-mock.mjs 9100 0.002 &
node tools/serve.mjs docs 8080 &
node tests/e2e/e2e.cjs /tmp
```

It checks the page and its title, a replay, the reproduction from a link (and a forged link),
a chosen window, the market picker, a 10-second window, a live window, the *Example* button, a
true delay shortened with `?A=0.34` and the reproduction of its link by the proof (and an
altered proof), the delay cost, the dark theme, the phone layout and the page served as on
GitHub Pages, under `/hfbeacondemo/`; it leaves screenshots in `/tmp`. Stop the two servers
afterwards with `kill %1 %2`.

## Beyond the demo

A running beacon needs what a static page cannot have: a publisher that computes every epoch
of a chain from parameters fixed in advance and keeps a public log of the pulses, on a machine
that stays on. `BEACON.md` (§8.3 and §10) describes what that takes; a run of this demo for
epoch e is, bit for bit, the first pulse of such a chain with the same markets, τ and T,
started at e.

## Things to know

* **Data access.** Binance's REST API sends no CORS headers, so browsers read the data through
  the WebSocket API (`trades.aggregate`) and the market streams, which are not subject to
  CORS. Binance is not available in some countries (for example the United States); visitors
  there cannot run epochs.
* **Rate limits.** Binance serves a limited amount of data per minute to each browser. A
  large basket or a busy window takes several requests per market, and the download pauses
  at the minute boundary when the limit is reached.
* **Old windows.** A replay works for any window since Binance spot trading started (July
  2017) for the markets that were trading then. The window start is always in UTC, whatever
  the time zone of the browser.
* **Shared links.** A link carries the markets, τ, e, T and the expected outcome (the value,
  the number of bits and the start of the fingerprint of the reading), and, for a delay longer
  than 2²² squarings, y and π. Changing the window or a parameter in the form drops the
  expectation and removes it from the address.
* **True delay.** It keeps one processor core busy for the whole delay, with about 32 MB of
  checkpoints. Keep the tab open and the computer awake: browsers may slow down or suspend a
  tab in the background, and a sleeping computer pauses the squarings.

## How to cite

```bibtex
@misc{onofri2026highfrequency,
  title         = {High-Frequency Financial Data for Public Randomness},
  author        = {Silvia Onofri and Andrey Shternshis and Stefano Marmi and Jeremy Clark},
  year          = {2026},
  eprint        = {2611.38999},
  archivePrefix = {arXiv},
  primaryClass  = {cs.CR},
  url           = {https://arxiv.org/abs/2611.38999}
}
```

The code of the paper's data analysis (from Binance trades to the tables and figures of the
entropy study) is at https://github.com/silviaonofri/High-Frequency-Financial-Data-for-Public-Randomness.

## License

No license has been chosen yet. The fonts in `docs/assets/fonts` are under the SIL Open Font
License (texts included).
