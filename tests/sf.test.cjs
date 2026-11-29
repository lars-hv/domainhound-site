const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { webkit } = require('playwright-core');
const data = require('../data/sf/endings.json');
const { companies } = require('../data/sf/companies.json');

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
  const browser = await webkit.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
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
    assert.doesNotMatch(await page.content(), /raised|funding|Form D/i);
    assert.equal(await page.locator('[download]').count(), 0);
    const sections = page.locator('main > section.question');
    assert.deepEqual(await sections.locator('h2').allTextContents(), [
      'Almost never.', 'Keep your name. Change the ending.', 'Yes. Add a word.',
      'No. Here’s what changes.', 'Not yet.'
    ]);
    assert.deepEqual(await sections.locator('.question-label').allTextContents(), [
      '1. Is the .com free?', '2. So what is free?', '3. Can I keep the .com?',
      '4. Do I need the .com?', '5. Is .si the new .ai?'
    ]);
    const linkCounts = [1, 2, 1, 5, 3];
    for (const [index, section] of (await sections.all()).entries()) {
      const source = section.locator('.source');
      const sourceText = await source.innerText();
      const sectionText = await section.innerText();
      assert.equal(await source.locator('a[href]').count(), linkCounts[index]);
      assert.match(sourceText, /^Source: /);
      assert.ok(sectionText.endsWith(sourceText));
      assert.match(sectionText.slice(0, -sourceText.length), /\bYC startups\b/);
    }
    assert.equal(await sections.nth(1).locator('#leaders, #ranking, .examples').count(), 3);
    assert.equal(await sections.nth(1).getByRole('heading', { name: 'Real YC startups, other endings', exact: true }).count(), 1);
    assert.equal(await sections.nth(2).locator('.modifiers li').count(), 8);
    assert.equal(await sections.nth(3).locator('ul li').count(), 5);
    assert.equal(await sections.nth(3).locator('ol li').count(), 4);
    const cartoon = sections.nth(4).locator('img[src="/sf/b.svg"]');
    assert.equal(await cartoon.evaluate(img => img.complete && img.naturalWidth === 360), true);
    assert.equal(require('node:crypto').createHash('sha256').update(
      await fs.readFile(path.join(__dirname, '../sf/b.svg'))).digest('hex'), 'd9470041cb124324d6609a6238f96882071d45e7cdd2323fdd4bcb8675e894e1');
    const visible = await page.locator('body').innerText();
    assert.doesNotMatch(visible, /Method|Behind the dot|Why not the \.com|["'–—]|\p{Extended_Pictographic}/u);
    // COPY-v14 includes the v13 rankings and v14 annual chart by reference.
    const numbers = text => text.match(/\d+(?:,\d{3})*(?:\.\d+)?%?/g) || [];
    const approved = [
      '2026 1,581', '1 97% 820 848 29 2026',
      '2 628 848 74% 3 1 733 46% 2 479 30% 3 60 3.8% 10 46% 30% 3.8% 3.5% 2.4% 1.3% 1.2% 1.1% 0.8% 0.7% 27 2026',
      '3 165 733 23% 31 25 23 20 11 9 7 4 27 2026',
      '4 54% 1,500 44% 33% 7 200 1 2 3 4 29 2026',
      '5 1 4 2023 1 3 100% 50% 0% 25% 2023 28% 2024 35% 2025 30% 2026 2026 28 1 1,581 27 2026'
    ];
    assert.deepEqual(numbers(visible), numbers(approved.join(' ')));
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
    await page.setViewportSize({ width: 320, height: 720 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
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
  const registered = observations.filter(row => row.registration === 'registered').length;
  const html = require('node:fs').readFileSync(path.join(__dirname, '../sf/index.html'), 'utf8');
  assert.ok(html.includes('>' + Math.round(100 * registered / expected.length) + '%</strong>'));
  assert.ok(html.includes(`For ${registered} of the ${expected.length} YC startups on other endings`));
});

test('examples identify three listed companies for each requested ending', () => {
  const examples = require('../data/sf/examples.json');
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
  const browser = await webkit.launch({ headless: true });
  try {
    execFileSync(process.execPath, [path.join(__dirname, '../scripts/sf/artifact.cjs'), output]);
    const context = await browser.newContext({ offline: true, viewport: { width: 320, height: 844 } });
    const page = await context.newPage();
    const external = [];
    context.on('request', req => { if (/^https?:/.test(req.url())) external.push(req.url()); });
    await page.goto(pathToFileURL(path.join(output, 'index.html')).href);
    assert.deepEqual(await page.locator('.stack .ai').allTextContents(), ['25%', '28%', '35%', '30%']);
    assert.equal(await page.locator('.si-cartoon img').evaluate(img => img.complete && img.naturalWidth === 360), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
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
    await browser.close();
    await fs.rm(output, { recursive: true, force: true });
  }
});
