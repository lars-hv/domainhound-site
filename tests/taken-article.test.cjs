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
  assert.doesNotMatch(text, /\b(?:pilot|220|102|22|Scenic Shortcut)\b/i);
  assert.match(article, /<!--[^>]*Hound pick[^>]*-->/);
  assert.match(text, /2,198/);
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

test('every numeric claim is linked to an existing source', () => withPage(async page => {
  const evidence = await page.locator('article').evaluate(article => {
    const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    const claims = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (/\d/.test(node.textContent)) {
        claims.push([node.textContent, node.parentElement.closest('a')?.getAttribute('href')]);
      }
    }
    return claims;
  });
  assert.ok(evidence.length > 40);
  for (const [claim, href] of evidence) {
    assert.ok(href, claim);
    const url = new URL(href, origin + '/taken/');
    if (url.origin === origin) {
      const file = path.join(root, url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname);
      assert.ok(existsSync(file), claim + ' ' + href);
      if (url.hash) assert.ok(readFileSync(file, 'utf8').includes('id="' + url.hash.slice(1) + '"'), href);
    } else assert.equal(url.hostname, 'rdap.verisign.com');
  }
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
      ['2020-12-02T12:00:00Z','2,191 days'], [null, null],
      ['invalid',null], ['2026-12-03T00:00:00Z',null],
    ]) {
      date = start;
      await page.getByLabel('Type a .com').fill('example');
      await page.locator('#check').click();
      await page.locator('#results:not([hidden])').waitFor();
      const copy = page.getByRole('button',{name:'Copy',exact:true});
      if (elapsed) {
        const expected = 'example.com was taken ' + elapsed + ' before I looked.';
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
