const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const { webkit } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const origin = 'https://site.invalid';
const article = readFileSync(path.join(root, 'taken/index.html'), 'utf8');

test('the article replaces all pilot findings and omits the held proof', () => {
  const text = article.replace(/<!--[\s\S]*?-->|<[^>]*>/g, ' ');
  assert.doesNotMatch(text, /\b(?:pilot|220|102|Scenic Shortcut)\b/i);
  assert.match(article, /<!--[^>]*Hound pick[^>]*-->/);
  assert.match(text, /2,198/);
  assert.match(text, /2,398/);
});

async function withPage(run, registry) {
  const browser = await webkit.launch();
  try {
    const page = await browser.newPage();
    await page.clock.setFixedTime(new Date('2026-12-02T00:01:00Z'));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        const file = path.join(root, url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname);
        return route.fulfill({ path: file, ...(file.endsWith('.mjs') && { contentType: 'text/javascript' }) });
      }
      if (url.hostname === 'rdap.verisign.com' && registry) return route.fulfill(registry());
      return route.abort();
    });
    await page.goto(origin + '/taken/');
    await run(page);
  } finally { await browser.close(); }
}

test('study claims have one source per paragraph or list and plain headings', () => withPage(async page => {
  assert.equal(await page.locator('article :is(h1,h2,h3,.aside-line) a').count(), 0);
  const blocks = await page.locator('article :is(p,ul,ol)').evaluateAll(nodes =>
    nodes.map(node => ({ text: node.textContent, links: [...node.querySelectorAll('a')].map(a => a.href) })));
  for (const {text, links} of blocks) {
    assert.ok(links.length <= 1, text);
    if (/\d/.test(text)) assert.equal(links.length, 1, text);
    for (const href of links) {
      const url = new URL(href);
      if (url.origin !== origin) continue;
      const file = path.join(root, url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname);
      assert.ok(existsSync(file), href);
      if (url.hash) assert.ok(readFileSync(file, 'utf8').includes('id="' + url.hash.slice(1) + '"'), href);
    }
  }
}));

test('the approved opening is served in HTML, including at former variant URLs', () =>
  withPage(async page => {
    const headline = 'GPT and Claude suggested 2,398 .coms for AI startups without checking. 7 in 10 were taken.';
    const deck = 'Of the 1,669 taken suggestions, 422 (25.3%) were taken in 2026. The median registration year was 2023.';
    const staticPage = await page.context().browser().newPage({ javaScriptEnabled: false });
    try {
      await staticPage.setContent(article);
      assert.equal(await staticPage.locator('h1').textContent(), headline);
      for (const key of ['description', 'og:description', 'twitter:description']) {
        assert.equal(await staticPage.locator(`meta:is([name="${key}"], [property="${key}"])`).getAttribute('content'), deck);
      }
      for (const key of ['og:title', 'twitter:title']) {
        assert.equal(await staticPage.locator(`meta:is([name="${key}"], [property="${key}"])`).getAttribute('content'), headline);
      }
    } finally {
      await staticPage.close();
    }
    for (const query of ['', '?h=a', '?h=b', '?h=other']) {
      await page.goto(origin + '/taken/' + query);
      assert.equal(await page.locator('h1').textContent(), headline);
      assert.equal(await page.title(), headline + ' · Domain Hound');
      assert.equal(await page.locator('.deck span').textContent(), deck);
    }
    assert.equal(await page.locator('#ai-briefs li:visible').count(), 12);
    assert.equal(await page.locator('#method ol li').count(), 12);
    assert.equal(await page.locator('.opening a.action').getAttribute('href'), '/#search');
  }));

test('copy uses UTC calendar days and the exact result, and disappears without a valid date', async () => {
  let date;
  const registry = () => ({json: {objectClassName:'domain', ldhName:'example.com',
    events: date ? [{ eventAction:'registration', eventDate:date }] : []}});
  await withPage(async page => {
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async value => { document.body.dataset.copied = value; } }
    }));
    for (const [start, elapsed] of [
      ['2026-12-02T00:00:00Z','0 days'], ['2026-12-01T23:59:00Z','1 day'],
      ['2025-12-02T00:00:00Z','365 days'], ['2025-12-01T23:59:00Z','since 2025'],
      ['2020-12-02T12:00:00Z','since 2020'], [null, null],
      ['invalid',null], ['2026-12-03T00:00:00Z',null],
    ]) {
      date = start;
      await page.getByLabel('Type a .com').fill('example');
      await page.locator('#check').click();
      await page.locator('#results:not([hidden])').waitFor();
      const copy = page.getByRole('button',{name:'Copy',exact:true});
      if (elapsed) {
        const phrase = elapsed.startsWith('since') ? 'has been taken ' + elapsed : 'was taken ' + elapsed + ' before I looked';
        const expected = 'example.com ' + phrase + '. https://domainhound.dev/taken/';
        assert.equal(await page.locator('#results .copy-line').innerText(), expected);
        await copy.click();
        assert.equal(await page.locator('body').getAttribute('data-copied'), expected);
      } else {
        assert.equal(await copy.count(), 0);
        assert.equal(await page.locator('.copy-line').count(), 0);
      }
    }
  }, registry);
});

test('available results use the dated shop quote and never offer a taken sentence', () =>
  withPage(async page => {
    await page.getByLabel('Type a .com').fill('example');
    await page.locator('#check').click();
    await page.locator('#results:not([hidden])').waitFor();
    const line = await page.locator('#results .result-line').innerText();
    assert.equal(line, 'example.com · Available · Spaceship · $9.48 first year · renews at $10.68 · checked 1 Dec 2026');
    assert.equal(await page.locator('.copy-line').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Copy', exact: true }).count(), 0);
  }, () => ({ status: 404, contentType: 'application/rdap+json', body: '' })));
