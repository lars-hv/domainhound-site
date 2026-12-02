const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { webkit } = require('playwright-core');
const { launchBrowser } = require('../scripts/browser-launch.cjs');
const data = require('../data/sf/endings.json');
const { companies } = require('../data/sf/companies.json');
const examples = require('../data/sf/examples.json');

test('SF counts reconcile across cohorts, endings, and brand shapes', () => {
  assert.equal(data.websites + data.excluded_websites, data.eligible_companies);
  const counts = {};
  for (const batch of data.batches) {
    let total = 0;
    for (const [ending, { count, pct }] of Object.entries(batch.endings)) {
      total += count;
      counts[ending] = (counts[ending] || 0) + count;
      assert.ok(Math.abs(pct - 100 * count / batch.websites) <= .005001);
    }
    assert.equal(total, batch.websites);
  }
  assert.deepEqual(counts, Object.fromEntries(Object.entries(data.endings).map(([k, v]) => [k, v.count])));
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), data.websites);
  assert.equal(Object.values(data.brand_shapes).reduce((n, v) => n + v.count, 0), data.websites);
  assert.equal(data.facts.matching_com + data.facts.different_com, counts['.com']);
});

test('SF rankings and four annual bars render the pooled snapshot', async () => {
  const { browser, close } = await launchBrowser(webkit, { headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const site = 'https://site.example';
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(site + '/**', route => {
      const file = new URL(route.request().url()).pathname;
      return route.fulfill({ path: path.join(__dirname, '..', file.endsWith('/') ? file + 'index.html' : file) });
    });
    await page.goto(site + '/sf/');
    const entries = Object.entries(data.endings).slice(0, 10);
    assert.deepEqual(await page.locator('#ranking .ending').allTextContents(), entries.map(([ending]) => ending));
    assert.deepEqual(await page.locator('#ranking .share').allTextContents(),
      ['46%', '30%', '3.8%', '3.5%', '2.4%', '1.3%', '1.2%', '1.1%', '0.8%', '0.7%']);
    assert.deepEqual(await page.locator('#leaders .count').allTextContents(),
      ['· 733 startups ·', '· 479 startups ·', '· 60 startups ·']);
    assert.deepEqual(await page.locator('#leaders .share').allTextContents(), ['46%', '30%', '3.8%']);
    assert.deepEqual(await page.locator('h1 span').allTextContents(),
      ['Your .com is taken.', 'Here’s what 1,581 SF startups did.']);
    assert.doesNotMatch(await page.content(), /\b(?:rais(?:ed|ing)|fund(?:ed|ing)|Form D)\b|\x24/i);
    assert.equal(await page.locator('[download]').count(), 0);
    assert.deepEqual(await page.locator('h2').allTextContents(), ['The top 3', 'The top 10 endings',
      'Real YC startups, other endings', '.ai took off among YC startups', 'Trump wants AI called SI.',
      'How to choose', 'Check your name']);
    assert.equal(await page.locator('.reason').count(), 0);
    const byId = new Map(companies.map(row => [row.id, row]));
    const expectedExamples = Object.values(examples).flat().map(({ id, team_size }) => {
      const { company, domain } = byId.get(id);
      return team_size == null ? [company, domain] : [company, domain, `${team_size.toLocaleString('en-US')} people`];
    });
    assert.deepEqual(await page.locator('.examples li').evaluateAll(items => items.map(item =>
      [...item.querySelectorAll('b, .example-details > span')].map(line => line.textContent))), expectedExamples);
    assert.equal(await page.locator('.si-story p').last().textContent(),
      'SF YC startups haven’t caught on: 1 of 1,581 is on .si, Slovenia’s ending (Runtime, runtime.si).');
    const directory = 'Source: YC directory, Nov 27, 2026';
    const suffixes = `${directory} · Public Suffix List`;
    for (const [selector, copy] of [
      ['.ticket .source', suffixes],
      ['#ranking + .source', suffixes],
      ['.examples-band .source', `${suffixes} · team size from YC profiles`],
      ['.chart-band .source', directory],
      ['.si-band .source', `${directory} · White House fact sheet · The Hill`],
    ]) {
      const source = page.locator(selector);
      assert.equal(await source.count(), 1, selector);
      assert.equal(await source.textContent(), copy, selector);
    }
    assert.equal(await page.locator('.source').count(), 5);
    assert.equal(await page.locator('footer p').textContent(),
      'Not affiliated with Y Combinator. Data from YC’s public directory. · Privacy');
    const chart = page.locator('.chart-band');
    assert.doesNotMatch(await chart.innerHTML(), /is rising|Winter 2023|Fall 2026|data-batch/);
    assert.equal(await chart.locator('select, button, template').count(), 0);
    const bars = chart.locator('.year');
    const years = ['2023', '2024', '2025', '2026'];
    assert.equal(await bars.count(), years.length);
    for (const [index, year] of years.entries()) {
      const rows = companies.filter(row => row.batch.endsWith(' ' + year));
      const com = rows.filter(row => row.ending === '.com').length;
      const ai = rows.filter(row => row.ending === '.ai').length;
      const counts = [com, ai, rows.length - com - ai];
      const bar = bars.nth(index);
      assert.deepEqual(await bar.locator('.stack > *').evaluateAll(segments =>
        segments.map(segment => Number(segment.style.flexGrow))), counts);
      assert.equal(await bar.locator('.ai').innerText(), Math.round(100 * ai / rows.length) + '%');
      assert.equal(await bar.locator('.year-label').textContent(), year === '2026' ? '2026 so far' : year);
    }
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test('each non-.com startup has one matching registration check and contributes once', () => {
  const observations = require('../data/sf/com-taken.json');
  const expected = companies.filter(row => row.ending !== '.com');
  const byId = new Map(observations.map(row => [row.id, row]));
  assert.equal(byId.size, observations.length);
  assert.equal(byId.size, expected.length);
  for (const startup of expected) {
    const row = byId.get(startup.id);
    assert.equal(row.com, startup.company.toLowerCase().replace(/[^a-z0-9]/g, '') + '.com');
    assert.equal(row.listed_domain, startup.domain);
    assert.ok(['registered', 'unregistered'].includes(row.registration));
    if (row.registration === 'unregistered') assert.equal(row.redirect_to_startup, 'unregistered');
    else assert.ok(row.probes.length >= 1);
    if (row.redirect_to_startup === 'redirect') {
      assert.ok(row.probes.some(probe => probe.result === 'redirect' && probe.target === startup.domain));
    }
  }
});

test('examples identify three listed companies for each requested ending', () => {
  const byId = new Map(companies.map(row => [row.id, row]));
  assert.deepEqual(Object.keys(examples), ['.ai', '.io', '.dev', '.co', '.so']);
  for (const [ending, rows] of Object.entries(examples)) {
    assert.equal(new Set(rows.map(row => row.id)).size, 3);
    rows.forEach(row => assert.equal(byId.get(row.id).ending, ending));
  }
});

test('the portable preview works from disk with the network off', async () => {
  const { execFileSync } = require('node:child_process');
  const { pathToFileURL } = require('node:url');
  const output = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'sf-preview-'));
  const { browser, close } = await launchBrowser(webkit, { headless: true });
  try {
    execFileSync(process.execPath, [path.join(__dirname, '../scripts/sf/artifact.cjs'), output]);
    const context = await browser.newContext({ offline: true, viewport: { width: 320, height: 844 } });
    const page = await context.newPage();
    const external = [];
    context.on('request', req => { if (/^https?:/.test(req.url())) external.push(req.url()); });
    await page.goto(pathToFileURL(path.join(output, 'index.html')).href);
    const cartoon = page.getByRole('img', { name: 'Cartoon of Donald Trump holding a sign that says SI.' });
    assert.equal(await cartoon.getAttribute('src'), 'sf/b.svg');
    assert.equal(await cartoon.evaluate(img => img.naturalWidth), 360);
    assert.deepEqual(await page.locator('.stack .ai').allTextContents(), ['25%', '28%', '35%', '30%']);
    await page.addStyleTag({ content: ':root {font-size:200%}' });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    assert.deepEqual(external, []);
    const field = page.getByRole('textbox', { name: 'Check your name' });
    await field.fill('   ');
    assert.equal(await field.evaluate(node => node.checkValidity()), false);
    await field.fill('  Example & Co  ');
    await context.setOffline(false);
    await context.route('https://domainhound.dev/?*', route => route.fulfill({ body: 'Checker' }));
    const [popup] = await Promise.all([
      context.waitForEvent('page'), page.getByRole('button', { name: 'Check my name' }).click()
    ]);
    await popup.waitForLoadState();
    const url = new URL(popup.url());
    assert.equal(url.origin + url.pathname, 'https://domainhound.dev/');
    assert.deepEqual([...url.searchParams], [['q', 'Example & Co']]);
    assert.equal(await popup.evaluate(() => window.opener), null);
    assert.equal(page.url(), pathToFileURL(path.join(output, 'index.html')).href);
  } finally {
    await close();
    await fs.rm(output, { recursive: true, force: true });
  }
});
