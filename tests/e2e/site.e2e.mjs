import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startWatchWorker, watchOrigin } from './watch-worker.mjs';

const require = createRequire(import.meta.url);
const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const { launchBrowser, scopedClose, checkInterrupted } = require('../../scripts/browser-launch.cjs');
const root = fileURLToPath(new URL('../../', import.meta.url));
const site = new URL(process.env.SITE_BASE || 'http://127.0.0.1:8798');
const api = new URL(process.env.API_BASE || 'http://127.0.0.1:8797');
const publishedOrigin = 'https://domainhound.dev';
const publishedApi = 'https://domainhound-mcp.domainhound.workers.dev';
const testHeaders = { 'x-domain-hound-test': '1' };
const isLoopback = url => ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
const preview = isLoopback(site) && isLoopback(api);
const engines = (process.env.E2E_ENGINES || 'webkit,chromium').split(',');
const widths = (process.env.E2E_WIDTHS || '390,1440').split(',').map(Number);
const screenshots = process.env.SCREENSHOT_DIR;
const fixtureName = 'brightwave';
const fixtureDomain = fixtureName + '.com';
const fixtureIdea = 'a calendar app for remote teams';
const missingPath = '/__site-qa-page-that-does-not-exist__/';
const unique = randomBytes(3).toString('hex');
const results = [];

function exact(text) {
  return { name: text, exact: true };
}

function fixtureReply(request) {
  const url = new URL(request.url());
  const checkedAt = new Date().toISOString();
  const price = fixturePrice(fixtureDomain);
  const domain = { domain: fixtureDomain, status: 'available', checkedAt, evidence: 'rdap-404', priceShown: true, prices: [price] };
  if (url.pathname === '/v1/check' && [fixtureName, fixtureDomain].includes(url.searchParams.get('name'))) {
    return { query: { name: fixtureName, ascii: fixtureName }, domains: [domain], checkedAt, complete: true };
  }
  if (url.pathname === '/v1/generate' && request.postDataJSON()?.idea === fixtureIdea) {
    return { complete: true, names: [{ name: fixtureName, domain, domains: [domain] }] };
  }
}

function fixturePrice(domain) {
  return { shop: 'Spaceship', firstYearUsd: 6, renewalUsd: 12, minimumYears: 1,
    firstPaymentUsd: 6, renewalPaymentUsd: 12, threeYearUsd: 30,
    buyUrl: 'https://www.spaceship.com/domain-search/?query=' + domain, checkedAt: new Date().toISOString() };
}

function safeAddress(input) {
  const url = new URL(input);
  return url.origin + url.pathname;
}

async function runViewport(browser, engine, width, watchWorker) {
  const id = engine + '-' + width;
  const client = '2001:db8:' + unique.slice(0, 4) + ':';
  const caseGroup = unique.slice(4) + (engine === 'webkit' ? '1' : '2') + (width === 390 ? '1' : '2');
  const context = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    serviceWorkers: 'block', reducedMotion: 'reduce'
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const field = page.locator('#domain-check');
  const form = page.locator('.domain-box form.search');
  const answer = page.locator('.domain-answer');
  const watchCalls = [];
  const traffic = [];
  const pending = new Set();
  const errors = [];
  const expectedFailures = new WeakSet();
  let offline = false;
  let expectedMissing = false;
  let takingScreenshot = false;
  let scenario = 0;
  let summary = 'setup';

  page.on('pageerror', error => errors.push(summary + ': ' + error.message));
  page.on('console', msg => {
    if (msg.type() !== 'error') return;
    // Browsers also log failed resource loads as console errors.
    if (offline && /load resource|network|ERR_|offline/i.test(msg.text())) return;
    if (expectedMissing && /404|not found/i.test(msg.text())) return;
    if (new URL(page.url()).pathname === '/r/') {
      // The receipt's offline-only policy blocks the copy beacon and WebKit's screenshot stylesheet.
      if (msg.text().includes(publishedApi + '/v1/event') && /Content Security Policy/i.test(msg.text())) return;
      if (takingScreenshot && engine === 'webkit' && /Refused to apply a stylesheet.*style-src/.test(msg.text())) return;
    }
    errors.push(summary + ': ' + msg.text());
  });
  page.on('requestfailed', request => {
    if (!expectedFailures.has(request)) {
      errors.push(summary + ': ' + request.failure().errorText + ' ' + safeAddress(request.url()));
    }
  });
  page.on('response', response => {
    if (response.status() >= 400 && !(expectedMissing && response.status() === 404 &&
      new URL(response.url()).pathname === missingPath)) {
      errors.push(summary + ': HTTP ' + response.status() + ' ' + safeAddress(response.url()));
    }
    const request = response.request();
    const url = new URL(request.url());
    if (!url.pathname.startsWith('/v1/') || url.pathname === '/v1/event' || !response.ok() || request.method() === 'OPTIONS') return;
    const read = response.json().then(data => traffic.push({
      path: url.pathname, queried: url.searchParams.get('name'), body: request.postDataJSON(), data
    })).catch(error => errors.push(summary + ': ' + error.message));
    pending.add(read);
    void read.finally(() => pending.delete(read));
  });

  // Permit only the known API transports to make browser POSTs. A future form
  // endpoint change must never send the test signup to an external service.
  await context.route('**/*', route => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(route.request().method())) return route.fallback();
    errors.push('Unexpected browser mutation: ' + safeAddress(route.request().url()));
    return route.abort();
  });

  await context.route('**/v1/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    assert.ok([site.origin, api.origin, publishedApi].includes(url.origin), 'Unexpected search origin: ' + url.origin);
    if (url.pathname === '/v1/event') return route.fulfill({ status: 204 });
    if (offline && url.pathname === '/v1/check') {
      expectedFailures.add(request);
      return route.abort('internetdisconnected');
    }
    const fixture = fixtureReply(request);
    if (fixture) return route.fulfill({ json: fixture, headers: { 'access-control-allow-origin': site.origin } });
    if (!preview) {
      assert.equal(url.origin, api.origin, 'The live page uses a different API_BASE');
      return route.continue({ headers: { ...await request.allHeaders(), ...testHeaders } });
    }
    // Keep separate local scenarios from spending each other's rate budgets.
    const headers = { ...testHeaders, origin: site.origin,
      'cf-connecting-ip': client + (parseInt(caseGroup, 16) ^ scenario).toString(16) + '::1' };
    if (request.method() === 'POST') headers['content-type'] = 'application/json';
    const reply = await fetch(new URL(url.pathname + url.search, api), {
      method: request.method(), headers, body: request.postDataBuffer(), redirect: 'error'
    });
    assert.equal(reply.headers.get('access-control-allow-origin'), site.origin);
    return route.fulfill({ status: reply.status, headers: Object.fromEntries(reply.headers),
      body: Buffer.from(await reply.arrayBuffer()) });
  });

  await context.route(watchOrigin + '/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const body = request.postDataBuffer();
    if (request.method() === 'POST') {
      assert.equal(url.pathname, '/watch', 'Only the synthetic sign-up may POST');
      assert.equal(request.headers()['content-type'], 'application/json');
      const payload = request.postDataJSON();
      assert.match(payload.email, /^site-qa-[a-z\d-]+@example\.com$/);
      watchCalls.push(payload);
    } else {
      assert.equal(request.method(), 'GET');
      assert.equal(url.pathname, '/manage');
    }
    const headers = { ...request.headers(), ...testHeaders, origin: site.origin, 'cf-connecting-ip': client + caseGroup + '::1' };
    const reply = await watchWorker.fetch(url, { method: request.method(), headers, body });
    return route.fulfill({ status: reply.status, headers: Object.fromEntries(reply.headers),
      body: Buffer.from(await reply.arrayBuffer()) });
  });
  if (preview) {
    // Keep the signed worker page's production asset URLs while serving the
    // matching checkout locally.
    await context.route(publishedOrigin + '/assets/**', async route => {
      const url = new URL(route.request().url());
      const reply = await context.request.get(new URL(url.pathname, site).href);
      return route.fulfill({ response: reply, headers: { ...reply.headers(), 'access-control-allow-origin': '*' } });
    });
  }

  // Clipboard permissions differ by engine. Exercise the real click and copy
  // payload, with a test destination so the user's clipboard is untouched.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { writeText: async value => { window.__qaClipboard = value; } }
    });
  });

  async function check(label, run) {
    checkInterrupted();
    summary = label;
    scenario++;
    try {
      await run();
      results.push({ id, label, status: 'PASS' });
    } catch (error) {
      results.push({ id, label, status: 'FAIL' });
      console.error(id + ' ' + label + '\n' + error.stack);
    }
  }

  async function shot(state, target = page) {
    if (!screenshots) return;
    await mkdir(screenshots, { recursive: true });
    await page.evaluate(() => document.fonts.ready);
    takingScreenshot = true;
    try {
      await target.screenshot({ path: resolve(screenshots, id + '-' + state + '.png'), animations: 'disabled' });
    } finally {
      takingScreenshot = false;
    }
  }

  async function submit(value) {
    await field.fill(value);
    await form.getByRole('button', exact('Check')).click();
  }

  try {
    await check('Homepage search and prices', async () => {
      await page.goto(site.href);
      await field.waitFor();
      await page.evaluate(() => document.fonts.ready);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await shot('home');
      await submit(fixtureName);
      await answer.getByRole('heading', exact(fixtureDomain + ' is available.')).waitFor();
      await answer.getByRole('link', exact('Buy at Spaceship')).waitFor();
      assert.equal(await answer.getByRole('link', exact('Buy at Spaceship')).getAttribute('href'), fixturePrice(fixtureDomain).buyUrl);
      assert.match(await answer.getByRole('table').innerText(), /\$6\.00[\s\S]*\$12\.00/);
      await shot('name');
    });

    await check('Search bookmarks and setup', async () => {
      for (const pathname of ['/', '/search/']) {
        const address = new URL(pathname, site);
        address.searchParams.set('q', fixtureName);
        await page.goto(address.href);
        await page.waitForURL(site.href);
        await answer.getByRole('heading', exact(fixtureDomain + ' is available.')).waitFor();
        assert.equal(await field.inputValue(), fixtureName);
      }
      await page.goto(new URL('/search/#install', site).href);
      await page.waitForURL(new URL('/setup/', site).href);
      await page.getByRole('heading', exact('Add Domain Hound to your AI.')).waitFor();
      await page.getByRole('code').filter({ hasText: /claude mcp add/ }).waitFor();
    });

    await check('Idea search', async () => {
      await page.goto(site.href);
      await submit(fixtureIdea);
      await answer.getByRole('heading', exact('Names you can buy today')).waitFor();
      await answer.getByRole('link', { name: /^brightwave\.com/ }).waitFor();
      await Promise.all(pending);
      assert.ok(traffic.some(call => call.path === '/v1/generate' && call.body?.idea === fixtureIdea));
    });

    await check('Share result, copy and invalid receipt', async () => {
      const receipt = ['2026-12-18T00:00:00.000Z', [[fixtureName, 0, fixtureName, [['.com', 2, null, null, 1]]]]];
      const fragment = '#2.' + deflateSync(JSON.stringify(receipt)).toString('base64url');
      await page.goto(new URL('/r/' + fragment, site).href);
      await page.getByRole('heading', exact(fixtureName)).waitFor();
      await page.locator('#checked-at').waitFor();
      assert.match(await page.locator('#checked-at').innerText(), /UTC$/);
      await page.getByRole('link', exact('Watch ' + fixtureDomain)).waitFor();
      const more = page.locator('.taken-summary summary');
      if (await more.isVisible()) {
        await more.click();
        assert.equal(await more.locator('..').getAttribute('open'), '');
      }
      await page.getByRole('button', exact('Copy share link')).click();
      await page.getByText('Link copied.', { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => window.__qaClipboard), page.url());
      await shot('shared-result');
      await page.goto(new URL('/r/#2.broken', site).href);
      await page.getByRole('heading', exact('We couldn’t read this link.')).waitFor();
      await page.goto(new URL('/r/', site).href);
      await page.getByRole('heading', exact('This link is incomplete.')).waitFor();
      await shot('invalid-share');
    });

    await check('Watch validation, consent, payload and manage page', async () => {
      await page.goto(new URL('/watch/?domain=Example.COM&email=ignored@example.com', site).href);
      const domain = page.locator('#watch-domain');
      const email = page.locator('#watch-email');
      const news = page.locator('#watch-news');
      const button = page.getByRole('button', exact('Watch for free'));
      assert.equal(await domain.inputValue(), 'example.com');
      assert.equal(await email.inputValue(), '');
      for (const consent of await page.getByRole('checkbox').all()) assert.equal(await consent.isChecked(), false);
      assert.ok(!(await news.getAttribute('required')));
      await shot('watch');
      await page.getByText('What emails will I get?', { exact: true }).click();
      await page.getByText(/Up to three emails per domain/).waitFor();
      await domain.fill('no-ending');
      await button.click();
      await page.getByText('Enter a domain like brightname.com.', { exact: true }).waitFor();
      assert.equal(await domain.getAttribute('aria-invalid'), 'true');
      await domain.fill('https://Example.com/hello');
      await email.fill('invalid-address');
      await button.click();
      await page.getByText('Enter an email like you@example.com.', { exact: true }).waitFor();
      assert.equal(await email.getAttribute('aria-invalid'), 'true');
      assert.equal(watchCalls.length, 0);
      for (const optIn of [false, true]) {
        const address = 'site-qa-' + unique + '-' + id + '-' + Number(optIn) + '@example.com';
        await domain.fill('https://Example.com/hello');
        await email.fill(address);
        await news.setChecked(optIn);
        await button.click();
        await page.getByText('Check your email to start your watch.', { exact: true }).waitFor();
        assert.deepEqual(watchCalls.at(-1), { email: address, domain: 'example.com', source: 'site', website: '',
          ...(optIn && { news: 'yes' }) });
        assert.equal(await news.isChecked(), false);
        assert.equal(await email.inputValue(), '');
      }
      await shot('watch-accepted');
      const manage = await page.goto(await watchWorker.manageLink(watchCalls[0].email));
      assert.equal(manage.status(), 200);
      await page.getByRole('heading', exact('You hold the leash.')).waitFor();
      await page.getByRole('heading', exact('Watches')).waitFor();
      await page.getByRole('button', exact('Erase everything')).waitFor();
      await shot('manage');
      assert.equal(watchCalls.length, 2);
      assert.deepEqual(watchWorker.unexpected, []);
    });

    await check('Privacy, guides, data, crawler files and every internal link', async () => {
      const get = async path => {
        const response = await context.request.get(new URL(path, site).href);
        assert.equal(response.status(), 200, path);
        return response.text();
      };
      const sitemap = await get('/sitemap.xml');
      const paths = await page.evaluate(xml => {
        const doc = new DOMParser().parseFromString(xml, 'application/xml');
        if (doc.querySelector('parsererror')) throw new Error('Sitemap XML does not parse');
        return Array.from(doc.getElementsByTagName('loc'), node => node.textContent);
      }, sitemap);
      assert.equal(new Set(paths).size, paths.length);
      assert.ok(paths.includes(publishedOrigin + '/data/'));
      assert.ok(paths.includes(publishedOrigin + '/privacy/'));
      assert.equal(paths.filter(path => new URL(path).pathname.startsWith('/guides/')).length, 11);
      const anchors = new Set();
      for (const path of paths.map(path => new URL(path).pathname)) {
        const response = await page.goto(new URL(path, site).href);
        assert.equal(response.status(), 200, path);
        await page.locator('main h1').waitFor();
        await page.evaluate(() => document.fonts.ready);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Horizontal overflow at ' + path);
        for (const href of await page.locator('a[href]').evaluateAll(nodes => nodes.map(node => node.href))) anchors.add(href);
        for (const disclosure of await page.locator('main details.guide-evidence').all()) {
          await disclosure.locator('summary').click();
          assert.equal(await disclosure.getAttribute('open'), '');
        }
        if (path === '/guides/how-to-check-domain-availability/') await shot('guide');
        if (['/privacy/', '/guides/', '/data/'].includes(path)) await shot(path.split('/')[1]);
      }
      const llms = await get('/llms.txt');
      assert.match(llms, /^# Domain Hound/);
      assert.match(await get('/llms-full.txt'), /Domain Hound/);
      assert.match(await get('/robots.txt'), /Sitemap: https:\/\/domainhound\.dev\/sitemap\.xml/);
      for (const match of llms.matchAll(/\]\((https:[^)]+)\)/g)) anchors.add(match[1]);
      for (const href of anchors) {
        const url = new URL(href);
        if (url.protocol === 'mailto:') {
          assert.ok(url.pathname);
          continue;
        }
        if (![site.origin, publishedOrigin].includes(url.origin)) {
          assert.equal(url.protocol, 'https:', 'External link: ' + href);
          continue;
        }
        const body = await get(url.pathname + url.search);
        if (url.hash) {
          const fragment = decodeURIComponent(url.hash.slice(1));
          assert.ok(await page.evaluate(({ body, fragment }) =>
            Boolean(new DOMParser().parseFromString(body, 'text/html').getElementById(fragment)), { body, fragment }),
          'Missing anchor ' + url.pathname + url.hash);
        }
        if (url.pathname.endsWith('.json')) assert.ok(JSON.parse(body));
        if (url.pathname.endsWith('.csv')) assert.match(body, /^[^\n]+,[^\n]+\r?\n.+/);
      }
    });

    await check('404 page and return to search', async () => {
      expectedMissing = true;
      try {
        const response = await page.goto(new URL(missingPath, site).href);
        assert.equal(response.status(), 404);
        if (preview) await page.goto(new URL('/404.html', site).href);
        await page.getByRole('heading', exact('Page not found')).waitFor();
        await page.evaluate(() => document.fonts.ready);
        await shot('404');
        await page.getByRole('link', exact('Search for a domain')).click();
        await page.waitForURL(site.href);
      } finally {
        expectedMissing = false;
      }
    });

    await check('API offline, one message and successful retry', async () => {
      await page.goto(site.href);
      try {
        offline = true;
        await submit(fixtureName);
        await page.getByRole('status').getByText('The Hound is busy. Try again in a moment.', { exact: true }).waitFor();
        assert.equal(await answer.isVisible(), false);
        await shot('offline');
      } finally {
        offline = false;
      }
      await form.getByRole('button', exact('Check')).click();
      await answer.getByRole('heading', exact(fixtureDomain + ' is available.')).waitFor();
      assert.equal(await page.locator('.domain-status').textContent(), '');
    });

    await check('Browser console and network', async () => {
      await Promise.all(pending);
      assert.deepEqual(errors, []);
    });
  } finally {
    await context.close();
  }
}

try {
  for (const engine of engines) {
    assert.ok(['webkit', 'chromium'].includes(engine), 'Unknown browser engine: ' + engine);
    const { browser, close } = await launchBrowser(playwright[engine], { headless: true });
    try {
      for (const width of widths) {
        checkInterrupted();
        const startingWorker = startWatchWorker(root, site.origin);
        const closeWatchWorker = scopedClose(() => startingWorker.then(worker => worker.close(), () => {}));
        try {
          const watchWorker = await startingWorker;
          checkInterrupted();
          await runViewport(browser, engine, width, watchWorker);
        } finally {
          await closeWatchWorker();
        }
      }
    } finally {
      await close();
    }
  }
} catch (error) {
  if (process.exitCode == null) throw error;
  console.error(error.message);
}
if (process.exitCode == null) {
  const configurations = [...new Set(results.map(row => row.id))];
  console.log('| Function | ' + configurations.join(' | ') + ' |');
  console.log('| --- | ' + configurations.map(() => '---').join(' | ') + ' |');
  for (const label of [...new Set(results.map(row => row.label))]) {
    console.log('| ' + label + ' | ' + configurations.map(id =>
      results.find(row => row.id === id && row.label === label).status).join(' | ') + ' |');
  }
  if (results.some(row => row.status === 'FAIL')) process.exitCode ??= 1;
}
