// End-to-end test of the website against the mock Binance (tests/mock/binance-mock.mjs).
//   node tests/mock/binance-mock.mjs 9100 0.002 &
//   node tools/serve.mjs docs 8080 &
//   node tests/e2e/e2e.cjs <screenshot-dir>
// Needs the `playwright` package (and `ws` for the mock).
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const OUT = process.argv[2] || '.';
const BASE = 'http://localhost:8080/?wsapi=ws://localhost:9100/ws-api/v3&stream=ws://localhost:9100';

function check(cond, msg) {
  if (!cond) throw new Error('FAILED: ' + msg);
  console.log('ok -', msg);
}

const ENDED = () => {
  const s = document.querySelector('.step[data-step="check"]').dataset.state;
  return s === 'done' || s === 'warn' || s === 'skip' || s === 'fail' || !document.querySelector('#run-error').hidden;
};

async function finish(page, what, timeout = 180000) {
  await page.waitForFunction(ENDED, null, { timeout });
  const err = await page.$eval('#run-error', (e) => (e.hidden ? '' : e.textContent));
  check(!err, `${what}: no error ${err}`);
  return (await page.textContent('.step[data-step="check"] [data-chip]')).trim();
}

// Chrome drops zero seconds from the value of a datetime-local input
const norm = (v) => (v.length === 16 ? v + ':00' : v);

// the rows of the facts of a step, as { label: value }
const facts = (page, name) => page.$$eval(`.step[data-step="${name}"] .kv dt`, (dts) => Object.fromEntries(dts.map((dt) => [dt.textContent, dt.nextElementSibling.textContent])));

const linkOfRun = (page) => page.$eval('.step[data-step="check"] .repro a', (a) => a.href);
const plan = (page) => page.textContent('#run-plan');

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async (url, viewport = { width: 1280, height: 900 }) => {
    const p = await browser.newPage({ viewport });
    p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    p.on('pageerror', (e) => errors.push(String(e)));
    await p.goto(url);
    return p;
  };

  // 1. the page opens on the title of the paper, then the run of an epoch; no card, no public log, no audit section
  const page = await open(BASE);
  check(!(await page.$('#card')) && !(await page.$('.hero')) && !(await page.$('#pulses')) && !(await page.$('#audit')), 'no pulse card, no public log, no audit section');
  const sections = await page.$$eval('main > section', (ss) => ss.map((x) => x.id));
  check(sections[0] === 'top' && sections[1] === 'run' && (await page.$$('h1')).length === 1 && (await page.textContent('h1')).trim() === 'High-Frequency Financial Data for Public Randomness' && (await page.textContent('#run h2')).trim() === 'Run an epoch', 'the page opens on the title of the paper (its only h1), then Run an epoch');
  await page.waitForFunction(() => /Toy delay: T = 2²⁰ squarings, about/.test(document.querySelector('#run-plan').textContent), null, { timeout: 20000 });
  check(true, 'the speed of the device is measured and the toy delay estimated: ' + (await plan(page)).replace(/^.*Toy delay/, 'Toy delay').slice(0, 150));
  check(/True · Δ > 10τ = 50 min/.test(await page.textContent('#run-T')), 'the true delay is offered: ' + (await page.$eval('#run-T option[value="true"]', (o) => o.textContent)));
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(OUT, 'top-light.png') });

  // the paper: title with authors, affiliations and links, Paper section with BibTeX, footer
  const authors = (await page.textContent('.title-authors')).replace(/\s+/g, ' ').trim();
  check(authors === 'Silvia Onofri1, Andrey Shternshis2, Stefano Marmi1, Jeremy Clark3' && /Scuola Normale Superiore, Pisa.*Lund University.*Concordia University, Montreal/.test(await page.textContent('.title-affil')), 'the title names the authors and their affiliations: ' + authors);
  const tlinks = await page.$$eval('#top a:not([hidden])', (as) => as.map((x) => x.getAttribute('href')));
  check(['https://arxiv.org/abs/2611.38999', 'https://arxiv.org/pdf/2611.38999', 'https://github.com/silviaonofri/High-Frequency-Financial-Data-for-Public-Randomness', '#paper', '#run'].every((h) => tlinks.includes(h)), 'the title links arXiv, the PDF, the code of the data analysis, the BibTeX and the run');
  check(await page.$eval('#title-source', (x) => x.hidden), 'away from GitHub Pages the title has no link to the source of the demo');
  check(/^UHF Beacon demo · High-Frequency Financial Data for Public Randomness$/.test(await page.title()), 'the tab title names the paper: ' + (await page.title()));
  check(/Paper/.test(await page.textContent('nav')) && /Silvia Onofri/.test(await page.textContent('footer')), 'nav has Paper, footer names the authors');
  const links = await page.$$eval('#paper a', (as) => as.map((x) => x.href));
  check((await page.textContent('#paper h2')).trim() === 'How to cite' && links.includes('https://arxiv.org/abs/2611.38999') && links.includes('https://arxiv.org/pdf/2611.38999') && links.includes('https://github.com/silviaonofri/High-Frequency-Financial-Data-for-Public-Randomness'), 'Paper section: how to cite, with arXiv, PDF and the code');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://localhost:8080' });
  await page.click('#bibtex-copy');
  const bib = await page.evaluate(() => navigator.clipboard.readText());
  check(/^@misc\{onofri2026highfrequency,/.test(bib) && /eprint\s+= \{2611\.38999\}/.test(bib), 'Copy BibTeX puts the entry on the clipboard');

  // 2. the true delay: its plan says how long it takes, and the cost panel follows
  await page.selectOption('#run-T', 'true');
  const tp = await plan(page);
  check(/True delay, as Assumption 2a of the paper requires: Δ > Aτ = 50 min with A = 10\. At the .* squarings per second measured on this device that is T = [0-9.]+·10[⁰-⁹]+ squarings/.test(tp) && /the value is ready about [0-9]+ min after the window is read/.test(tp), 'true delay explained: ' + tp.replace(/^.*True delay/, 'True delay').slice(0, 260));
  check(/Delay of your runs50 min/.test((await page.textContent('#cost-metrics')).replace(/\s+/g, '')) || /meets/.test(await page.textContent('#cost-metrics')), 'the cost panel shows a delay that meets the requirement');
  await page.locator('#run .controls').screenshot({ path: path.join(OUT, 'controls-true.png') });
  await page.selectOption('#run-T', 'toy');

  // 3. replay of the latest closed 5-minute window with the paper basket, toy delay
  check(/latest closed 5-minute window/.test(await plan(page)), 'default plan: the latest closed window');
  await page.click('#run-start');
  const c1 = await finish(page, 'replay of the latest window');
  check(c1 === 'link ready', 'without a link the check step gives the reproduction link: ' + c1);
  check(!(await page.$eval('#run-copy', (b) => b.hidden)) && !(await page.$eval('#run-download', (b) => b.hidden)), 'Copy link and Download shown');
  const link = await linkOfRun(page);
  const q = new URL(link).searchParams;
  check(q.get('tau') === '300' && q.get('T') === '1048576' && /^[0-9a-f]{64}$|^refused$/.test(q.get('B')) && q.get('markets').split(',').length === 11 && /^\d+$/.test(q.get('e')) && !q.has('y'), 'toy link: parameters and value, no proof: ' + link.replace(/^.*\?/, '?'));
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#run-download')]);
  const saved = path.join(OUT, 'record.json');
  await dl.saveAs(saved);
  const file = JSON.parse(fs.readFileSync(saved, 'utf8'));
  check(file.params && file.record && file.link === link && file.params.start_epoch === file.record.epoch, 'downloaded file: params, record and link, ' + dl.suggestedFilename());
  await page.locator('#run').screenshot({ path: path.join(OUT, 'run-replay.png') });

  // 4. the link reproduces the value in another tab
  const p2 = await open(link);
  await p2.waitForFunction(() => !document.querySelector('#run-expect').hidden, null, { timeout: 10000 });
  check(/Pulse to reproduce/.test(await p2.textContent('#run-expect')), 'link opens with the pulse to reproduce');
  const e = Number(q.get('e'));
  check(norm(await p2.inputValue('#run-at')) === new Date(e * 300000).toISOString().slice(0, 19) && (await p2.inputValue('#run-T')) === 'toy', 'window start and toy delay filled from the link');
  await p2.click('#run-start');
  const c2 = await finish(p2, 'reproduction from the link');
  check(c2 === 'identical', 'the link reproduces the value bit for bit: ' + c2);

  // 5. a forged value is detected
  const forged = link.replace(/B=([0-9a-f])/, (m, c) => 'B=' + (c === '0' ? '1' : '0'));
  await p2.goto(forged);
  await p2.waitForFunction(() => !document.querySelector('#run-expect').hidden, null, { timeout: 10000 });
  await p2.click('#run-start');
  const c3 = await finish(p2, 'forged link');
  check(c3 === 'differs' && /not computed from this window/.test(await p2.textContent('.step[data-step="check"] [data-content]')), 'a forged value is told apart: ' + c3);

  // 6. changing the form drops the pulse to reproduce and cleans the address
  await p2.selectOption('#run-tau', '120');
  check(await p2.$eval('#run-expect', (x) => x.hidden), 'another window length: no pulse to reproduce');
  check(!/[?&](e|B|tau)=/.test(p2.url()), 'address cleaned: ' + p2.url());
  await p2.close();

  // 7. an earlier window chosen by its start time, 1 minute
  await page.selectOption('#run-tau', '60');
  const at = new Date(Math.floor((Date.now() - 2 * 3600e3) / 60000) * 60000 + 17000).toISOString().slice(0, 19);
  await page.fill('#run-at', at);
  check(/Replays the 1-minute window .* epoch e = \d+: the window that contains the time you entered/.test(await plan(page)), 'plan of a chosen window');
  await page.click('#run-start');
  const c4 = await finish(page, 'replay of a chosen window');
  const obs = await facts(page, 'observe');
  check(obs.window.startsWith(at.slice(0, 10) + ' ' + at.slice(11, 16) + ':00 →'), `window of the chosen time ${at}: ${obs.window}`);
  check(/^\d+ = ⌊t₀ \/ τ⌋, the number of 1-minute windows since 1 January 1970 UTC$/.test(obs['epoch e']), 'epoch explained');
  check(c4 === 'link ready', 'chosen window: ' + c4);

  // 8. a window that has not closed is refused with an explanation
  await page.fill('#run-at', new Date(Date.now() + 3600e3).toISOString().slice(0, 19));
  check(/has not closed yet/.test(await plan(page)), 'plan warns about a future window');
  await page.click('#run-start');
  await page.waitForFunction(() => !document.querySelector('#run-error').hidden, null, { timeout: 20000 });
  check(/has not closed yet/.test(await page.textContent('#run-error')), 'future window refused');
  await page.click('#run-latest');
  check((await page.inputValue('#run-at')) === '', 'Latest clears the start time');

  // 9. market picker and a run with another basket
  const summary = () => page.textContent('#markets-summary');
  check(/Paper basket · 11 markets/.test(await summary()), 'default basket: ' + (await summary()));
  await page.click('#markets-edit');
  await page.waitForFunction(() => document.querySelectorAll('#markets-list tr').length > 0, null, { timeout: 20000 });
  check(!(await page.$('#mk-OLDUSDT')), 'market list loaded, inactive symbols not listed');
  await page.click('#markets-presets button[data-preset="btc"]');
  await page.fill('#markets-q', 'AVAX');
  await page.check('#mk-AVAXUSDT');
  check(/AVAXUSDT, BTCUSDT · 2 markets/.test(await summary()) && /markets=AVAXUSDT,BTCUSDT/.test(page.url()), 'BTC preset plus AVAXUSDT, kept in the address');
  await page.locator('#markets-panel').screenshot({ path: path.join(OUT, 'markets-panel.png') });
  await page.click('#markets-done');
  await page.selectOption('#run-tau', '300');
  await page.click('#run-start');
  const c6 = await finish(page, 'run with another basket');
  check(c6 === 'link ready' && /markets=AVAXUSDT,BTCUSDT/.test(await linkOfRun(page)), 'the link carries the basket');

  // 10. a 10-second window
  await page.selectOption('#run-tau', '10');
  await page.waitForFunction(() => /made about [0-9 ]+ trades per 10 seconds/.test(document.querySelector('#run-plan').textContent), null, { timeout: 20000 });
  await page.click('#run-start');
  const c7 = await finish(page, 'replay of a 10 s window');
  const win10 = (await facts(page, 'observe')).window;
  const [, a, b] = win10.match(/(\d\d:\d\d:\d\d) → (\d\d:\d\d:\d\d) UTC/) || [];
  const secs = (x) => x.split(':').reduce((acc, v) => acc * 60 + Number(v), 0);
  check(a && (secs(b) - secs(a) + 86400) % 86400 === 10 && secs(a) % 10 === 0 && c7 === 'link ready', 'observed window of 10 s: ' + win10);

  // 11. live window of 20 s with the paper basket; the mock drops a few stream messages
  await page.click('#markets-edit');
  await page.click('#markets-reset');
  await page.click('#markets-done');
  await page.click('#mode-live');
  check(await page.$eval('#f-at', (x) => x.hidden) && (await page.inputValue('#run-tau')) === '60', 'the live mode hides the window start and keeps its own window length');
  await page.selectOption('#run-tau', '20');
  await page.click('#run-start');
  await page.waitForFunction(() => document.querySelector('.step[data-step="observe"]').dataset.state === 'running', null, { timeout: 10000 });
  await page.waitForTimeout(25000);
  await page.locator('.step[data-step="observe"]').screenshot({ path: path.join(OUT, 'live-recording.png') });
  const c8 = await finish(page, 'live run');
  check((c8 === 'identical' || c8 === 'readings differ') && !!(await page.$('.step[data-step="check"] .repro a')), 'live check with a reproduction link: ' + c8);
  await page.click('#mode-replay');

  // 12. the Example button: the window and the parameters of the example pulse. The mock has
  // no trades for its window, so the reading differs and the page says why.
  await page.click('#run-example');
  await page.waitForFunction(() => !document.querySelector('#run-expect').hidden, null, { timeout: 10000 });
  check(norm(await page.inputValue('#run-at')) === '2026-10-26T16:40:00' && (await page.inputValue('#run-tau')) === '300' && (await page.inputValue('#run-T')) === 'toy', 'Example puts the window and the parameters of the example in the form');
  check(/bb5012343d536f9b/.test(await page.textContent('#run-expect')), 'and expects its value');
  await page.click('#run-start');
  const c9 = await finish(page, 'reproduction of the example on the mock');
  check(c9 === 'differs' && /Your reading of the window differs/.test(await page.textContent('.step[data-step="check"] [data-content]')), 'a different reading is explained: ' + c9);

  // 13. dark theme and phone width
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, 'top-dark.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check(overflow <= 0, `no horizontal page scroll at 390 px (overflow ${overflow})`);
  await page.screenshot({ path: path.join(OUT, 'phone-dark.png'), fullPage: false });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.screenshot({ path: path.join(OUT, 'phone-light-full.png'), fullPage: true });

  // 14. a true delay, shortened for the test with ?A=0.34 (Δ = Aτ = 10 s for a 30-second window,
  // which the mock fills enough to open the gate): the squarings, a proof from sparse
  // checkpoints, and a link with y and π whose reproduction checks the proof
  const p4 = await open(BASE + '&A=0.34');
  await p4.selectOption('#run-tau', '30');
  await p4.selectOption('#run-T', 'true');
  await p4.waitForFunction(() => /True delay, as Assumption 2a/.test(document.querySelector('#run-plan').textContent), null, { timeout: 20000 });
  check(/Δ > Aτ = 10 s with A = 0\.34/.test(await plan(p4)), 'true delay of 10 s with A = 0.34');
  await p4.click('#run-start');
  const c10 = await finish(p4, 'run with the true delay', 240000);
  const delay = await facts(p4, 'delay');
  check(/one checkpoint stored in \d+/.test(delay.proof) && /accepted/.test(delay.verification), 'true delay evaluated and proved from sparse checkpoints: ' + delay.T + ' · ' + delay.evaluation + ' · ' + delay.proof);
  const tlink = await linkOfRun(p4);
  const tq = new URL(tlink).searchParams;
  check(c10 === 'link ready' && Number(tq.get('T')) > 4194304 && tq.get('y').length > 300 && tq.get('pi').length > 300, 'its link carries y and π: T = ' + tq.get('T'));
  await p4.locator('#run').screenshot({ path: path.join(OUT, 'run-true.png') });
  const p5 = await open(tlink);
  await p5.waitForFunction(() => !document.querySelector('#run-expect').hidden, null, { timeout: 10000 });
  check(/checks the proof/.test(await plan(p5)) && /checks the proof of the link/.test(await p5.textContent('#run-expect')), 'the plan of the link announces a check of the proof');
  const t0 = Date.now();
  await p5.click('#run-start');
  const c11 = await finish(p5, 'reproduction of a true delay');
  const d5 = await facts(p5, 'delay');
  check(c11 === 'identical' && /from the link/.test(d5['y and π']) && /accepted/.test(d5.verification) && Date.now() - t0 < 8000, `reproduced by checking the proof in ${d5.verification}, without the squarings`);
  await p5.locator('#run').screenshot({ path: path.join(OUT, 'run-true-reproduced.png') });
  // a proof that does not belong to the window is rejected
  const bad = tlink.replace(/([?&]pi=)([A-Za-z0-9_-])/, (m, k, c) => k + (c === 'A' ? 'B' : 'A'));
  await p5.goto(bad);
  await p5.waitForFunction(() => document.querySelector('#run-plan').textContent.length > 0, null, { timeout: 10000 });
  await p5.click('#run-start');
  const c12 = await finish(p5, 'altered proof');
  const s12 = await p5.$eval('.step[data-step="delay"] [data-chip]', (x) => x.textContent.trim());
  check(c12 === 'differs' && s12 === 'proof rejected' && (await p5.$eval('#run-download', (x) => x.hidden)), 'an altered proof is rejected and gives no record');

  // 15. delay cost, a basket in the address, a malformed link
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.click('#cost-bench');
  await page.waitForFunction(() => /again/.test(document.querySelector('#cost-bench').textContent), null, { timeout: 20000 });
  await page.locator('#cost').screenshot({ path: path.join(OUT, 'cost.png') });
  const p3 = await open(BASE + '&markets=ethusdt,BTCUSDT');
  check(/BTC \+ ETH · 2 markets/.test(await p3.textContent('#markets-summary')), 'basket read from the address');
  await p3.goto(BASE + '&e=12&tau=99999&T=5#run');
  await p3.waitForFunction(() => !document.querySelector('#run-error').hidden, null, { timeout: 10000 });
  check(/cannot be used/.test(await p3.textContent('#run-error')) && !/[?&]e=/.test(p3.url()), 'malformed link: ' + (await p3.textContent('#run-error')));

  // 16. on GitHub Pages: the same files at https://silviaonofri.github.io/hfbeacondemo/, served from docs/ by the test
  {
    const docs = path.resolve(__dirname, '..', '..', 'docs');
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const missing = [];
    await ctx.route('https://silviaonofri.github.io/**', (route) => {
      const u = new URL(route.request().url());
      const p = decodeURIComponent(u.pathname);
      let rel = p.startsWith('/hfbeacondemo/') ? p.slice('/hfbeacondemo/'.length) : null;
      if (rel !== null && (rel === '' || rel.endsWith('/'))) rel += 'index.html';
      const file = rel === null ? null : path.join(docs, rel);
      if (!file || !file.startsWith(docs + path.sep) || !fs.existsSync(file)) {
        missing.push(p);
        return route.fulfill({ status: 404, body: 'not found' });
      }
      return route.fulfill({ path: file });
    });
    const gp = await ctx.newPage();
    const gerr = [];
    gp.on('console', (m) => { if (m.type() === 'error') gerr.push(m.text()); });
    gp.on('pageerror', (e) => gerr.push(String(e)));
    await gp.goto('https://silviaonofri.github.io/hfbeacondemo/');
    await gp.waitForSelector('#title-source:not([hidden])', { timeout: 10000 });
    const src = await gp.getAttribute('#title-source', 'href');
    check(src === 'https://github.com/silviaonofri/hfbeacondemo' && /github\.com\/silviaonofri\/hfbeacondemo/.test(await gp.textContent('#source-link')), 'on GitHub Pages the title and the About section link the source of the demo: ' + src);
    await gp.waitForFunction(() => /Toy delay: T = 2²⁰ squarings, about/.test(document.querySelector('#run-plan').textContent), null, { timeout: 20000 });
    check(missing.length === 0 && gerr.length === 0, 'on GitHub Pages every file is found under /hfbeacondemo/ and the worker measures the speed' + (missing.length + gerr.length ? ': ' + missing.concat(gerr).join(' | ') : ''));
    await gp.screenshot({ path: path.join(OUT, 'github-pages-top.png') });
    await ctx.close();
  }

  check(errors.length === 0, 'no console errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
