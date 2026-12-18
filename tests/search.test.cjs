const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { deflateSync } = require('node:zlib');
const { webkit } = require('playwright-core');
const { launchBrowser } = require('../scripts/browser-launch.cjs');

const root = path.resolve(__dirname, '..');
const site = 'https://domainhound.dev';
const api = 'https://search-api.example';
const checkedAt = '2026-11-25T12:00:00.000Z';
let browser;
let closeBrowser;
before(async () => { ({ browser, close: closeBrowser } = await launchBrowser(webkit, { headless: true })); });
after(async () => { await closeBrowser?.(); });

function price(domain, overrides = {}) {
  return {
    shop: 'Spaceship', firstYearUsd: 6.25, renewalUsd: 16.5, minimumYears: 1,
    firstPaymentUsd: 6.25, renewalPaymentUsd: 16.5, threeYearUsd: 39.25,
    renewalJump: true, needsCloudflareDns: false, dataOnly: false, checkedAt: '2026-11-25',
    buyUrl: 'https://www.spaceship.com/domain-search/?query=' + domain, ...overrides
  };
}

function domainRow(domain, status = 'available') {
  return {
    domain, ending: domain.split('.').pop(), status, checkedAt, cached: false,
    evidence: { taken: 'dns-ns', available: 'rdap-404', unknown: null }[status],
    reason: null, premium: null, eligibility: null, note: null, priceShown: true,
    prices: [
      price(domain, { shop: 'Gandi', firstYearUsd: 14, firstPaymentUsd: 14,
        renewalUsd: 9, renewalPaymentUsd: 9, threeYearUsd: 32, renewalJump: false,
        buyUrl: 'https://shop.gandi.net/en/domain/suggest?search=' + domain }),
      price(domain, { shop: 'Porkbun', firstYearUsd: 2, firstPaymentUsd: 2, buyUrl: null, dataOnly: true }),
      price(domain)
    ]
  };
}

// The Worker's choice view of one registrar offer on a row.
function choiceFor(row, shop = 'Gandi') {
  const offer = row?.prices.find(candidate => candidate.shop === shop);
  if (!offer) return { pick: null, cheapest: null, bestValue: null, capUsd: 60 };
  const { firstPaymentUsd, renewalUsd, renewalPaymentUsd, minimumYears, threeYearUsd, renewalJump,
    needsCloudflareDns, buyUrl } = offer;
  return { pick: { domain: row.domain, shop, firstPaymentUsd, renewalUsd, renewalPaymentUsd, minimumYears,
    threeYearUsd, renewalJump, needsCloudflareDns, buyUrl }, cheapest: null, bestValue: null, capUsd: 60 };
}

const webEndings = ['com', 'ai', 'io', 'dev', 'app', 'co', 'so', 'me', 'si', 'no', 'xyz', 'tech'];
const pickOrder = ['com', 'io', 'dev', 'app', 'co', 'so', 'me', 'si', 'xyz', 'tech'];

// A bare-name check: every ending taken unless listed. The pick follows the Worker's quality order.
function bareReply(ascii, statuses = {}, name = ascii) {
  const domains = webEndings.map(ending => domainRow(ascii + '.' + ending, statuses[ending] || 'taken'));
  const first = pickOrder.map(ending => domains.find(row => row.domain === ascii + '.' + ending))
    .find(row => row.status === 'available');
  return { version: 1, query: { name, ascii, exactDomain: null }, checkedAt, complete: true, domains,
    choice: choiceFor(first), share: null, details: { id: null, status: 'unavailable', pending: [] } };
}

async function openPage(t, handler, { width = 390, javaScriptEnabled = true, reducedMotion = 'no-preference', pathname = '/' } = {}) {
  const context = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    javaScriptEnabled, reducedMotion, serviceWorkers: 'block'
  });
  const calls = [];
  const beacons = [];
  const unexpected = [];
  const page = await context.newPage();
  page.setDefaultTimeout(3500);
  page.on('pageerror', error => unexpected.push(error.message));
  t.after(async () => {
    await context.close();
    assert.deepEqual(unexpected, []);
  });
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if ([api, 'https://domainhound-mcp.domainhound.workers.dev'].includes(url.origin) && url.pathname === '/v1/event') {
      assert.equal(request.method(), 'POST');
      assert.equal(url.search, '');
      beacons.push(request.postDataJSON());
      return route.fulfill({ status: 204 });
    }
    if (url.origin === api) {
      const body = request.postDataJSON();
      const call = { method: request.method(), path: url.pathname, query: url.searchParams, body };
      calls.push(call);
      const reply = await handler(call);
      return route.fulfill({ status: reply.status || 200, json: reply.json,
        headers: { 'access-control-allow-origin': site } });
    }
    if (url.origin !== site || request.method() !== 'GET') {
      unexpected.push(request.method() + ' ' + url.href);
      return route.abort();
    }
    if (url.pathname === '/') {
      // Exercise the configurable API origin; never contact the hosted service.
      const html = readFileSync(path.join(root, 'index.html'), 'utf8')
        .replace(/(<meta name="domain-hound-api" content=")[^"]+/, '$1' + api);
      return route.fulfill({ contentType: 'text/html', body: html });
    }
    const file = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
    return route.fulfill({ path: path.join(root, file) });
  });
  await page.goto(site + pathname);
  return { page, calls, beacons };
}

async function submit(page, value) {
  await page.locator('#domain-check').fill(value);
  await page.getByRole('button', { name: 'Check', exact: true }).click();
}

for (const pathname of ['/', '/search/']) {
  test(pathname + '?q=brightwave runs the name search on home and clears q', async t => {
    const { page, calls } = await openPage(t, call => {
      assert.equal(call.path, '/v1/check');
      assert.equal(call.query.get('name'), 'brightwave');
      return { json: bareReply('brightwave', { com: 'available' }) };
    }, { pathname: pathname + '?q=brightwave' });
    await page.getByRole('heading', { name: 'brightwave.com is available.' }).waitFor();
    assert.equal(page.url(), site + '/');
    assert.equal(await page.locator('#domain-check').inputValue(), 'brightwave');
    assert.equal(calls.length, 1);
  });
}

test('the old install link opens setup', async t => {
  const { page } = await openPage(t, () => assert.fail('Unexpected search'), { pathname: '/search/#install' });
  await page.waitForURL(site + '/setup/');
  await page.getByRole('heading', { name: 'Add Domain Hound to your AI.' }).waitFor();
});

for (const javaScriptEnabled of [true, false]) {
  test('the old search page opens home with JavaScript ' + (javaScriptEnabled ? 'on' : 'off'), async t => {
    const { page } = await openPage(t, () => assert.fail('Unexpected search'), { pathname: '/search/', javaScriptEnabled });
    await page.waitForURL(site + '/');
    assert.equal(await page.locator('#domain-check').inputValue(), '');
  });
}

test('an idea link uses the idea generator and preserves unrelated parameters', async t => {
  const idea = 'A calendar app for remote teams';
  const params = new URLSearchParams({ q: idea, ref: 'test' });
  const { page, calls } = await openPage(t, call => {
    assert.equal(call.path, '/v1/generate');
    assert.equal(call.body.idea, idea);
    return { json: ideas([['ClearSlot', 'clearslot.com']]) };
  }, { pathname: '/search/?' + params });
  await page.getByRole('heading', { name: 'Names you can buy today' }).waitFor();
  assert.equal(page.url(), site + '/?ref=test');
  assert.equal(calls.length, 1);
});

for (const [pathname, field, button] of [
  ['/sf/', 'Check your name', 'Check my name'],
  ['/yc/', 'Name or domain', 'Check it']
]) {
  test(pathname + ' runs a name search on the homepage', async t => {
    const { page, calls } = await openPage(t, call => {
      assert.equal(call.path, '/v1/check');
      assert.equal(call.query.get('name'), 'Mapfern');
      return { json: bareReply('mapfern', { com: 'available' }, 'Mapfern') };
    }, { pathname });
    await page.getByRole('textbox', { name: field, exact: true }).fill(' Mapfern ');
    await page.getByRole('button', { name: button, exact: true }).click();
    await page.getByRole('heading', { name: 'mapfern.com is available.' }).waitFor();
    assert.equal(page.url(), site + '/');
    assert.equal(calls.length, 1);
  });
}

function exactReply(domain, status) {
  const ascii = domain.split('.')[0];
  return { query: { name: ascii, ascii, exactDomain: domain }, domains: [domainRow(domain, status)] };
}

function captureBeacon(page, event, values) {
  return page.waitForRequest(request => {
    if (new URL(request.url()).pathname !== '/v1/event') return false;
    const data = request.postDataJSON();
    return data.event === event && JSON.stringify(data.values) === JSON.stringify(values);
  });
}

test('internal mode labels beacons and API calls until cleared', async t => {
  const { page } = await openPage(t, () => ({ json: bareReply('mapfern', { com: 'available' }) }));
  await page.goto(site + '/?internal=1');
  await page.goto(site);
  async function checkTraffic(marker) {
    const [beacon, request] = await Promise.all([
      captureBeacon(page, 'search', ['site', 'name']),
      page.waitForRequest(request => new URL(request.url()).pathname === '/v1/check' && request.method() === 'GET'),
      submit(page, 'Mapfern'),
    ]);
    assert.deepEqual(beacon.postDataJSON(), {
      event: 'search', values: ['site', 'name'], ...(marker && { internal: 1 }),
    });
    assert.equal(await request.headerValue('x-domain-hound-internal'), marker);
    assert.equal(await page.evaluate(() => document.cookie), '');
  }
  await checkTraffic('1');
  await page.goto(site + '/?internal=0');
  await page.goto(site);
  await checkTraffic(null);
});

test('the single homepage ChatGPT link records an install click and opens a copyable setup guide', async t => {
  const { page } = await openPage(t, () => assert.fail('Unexpected search'));
  const mcp = 'https://mcp.domainhound.dev/mcp';
  await page.goto(site);
  const link = page.getByRole('link', { name: 'Add to ChatGPT', exact: true });
  assert.equal(await link.count(), 1);
  await Promise.all([captureBeacon(page, 'install', ['chatgpt']), link.click()]);
  await page.waitForURL(site + '/docs/chatgpt/');
  assert.equal(await page.getByRole('link', { name: 'ChatGPT Plugins' }).getAttribute('href'), 'https://chatgpt.com/plugins');
  assert.equal(await page.locator('#chatgpt-url').innerText(), mcp);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText(text) { window.copiedSetup = text; } }
  }));
  await Promise.all([captureBeacon(page, 'copy_confirmed', []), page.getByRole('button', { name: 'Copy URL' }).click()]);
  assert.equal(await page.evaluate(() => window.copiedSetup), mcp);
  await page.getByText('URL copied.', { exact: true }).waitFor();
});

test('the one-box field starts at one line and grows to fit an idea', async t => {
  const { page } = await openPage(t, () => assert.fail('Unexpected search'));
  for (const pathname of ['/', '/bought/']) {
    await page.goto(site + pathname);
    await page.waitForURL(site + (pathname === '/bought/' ? '/#proof' : pathname));
    const field = page.getByRole('textbox', { name: 'Type a name or a domain' });
    const initial = await field.boundingBox();
    assert.equal(await field.evaluate(node => getComputedStyle(node).resize), 'none');
    assert.ok(initial.height >= 44 && initial.height <= 52, pathname);
    await field.fill('An app that helps founders schedule meetings around the world. '.repeat(4));
    assert.ok((await field.boundingBox()).height > initial.height, pathname);
    await field.fill('Mapfern');
    assert.equal((await field.boundingBox()).height, initial.height);
  }
});

test('each Claude link opens the directory in a new tab beside one setup guide', async t => {
  const { page } = await openPage(t, () => assert.fail('Unexpected search'));
  const directory = 'https://claude.ai/directory/domain-hound';
  await page.context().route(directory, route => route.fulfill({ contentType: 'text/html', body: 'Mock directory' }));
  for (const [pathname, destination] of [['/', '/'], ['/bought/', '/#proof']]) {
    await page.goto(site + pathname);
    await page.waitForURL(site + destination);
    const guide = page.getByRole('link', { name: 'Setup', exact: true });
    assert.equal(await guide.count(), 1);
    assert.equal(await guide.getAttribute('href'), '/setup/');
    const link = page.getByRole('link', { name: 'Add to Claude', exact: true });
    assert.equal(await link.count(), 1);
    const [popup] = await Promise.all([page.waitForEvent('popup'), link.click()]);
    await popup.waitForURL(directory);
    await popup.close();
    assert.equal(page.url(), site + destination);
    await guide.click();
    await page.waitForURL(site + '/setup/');
    assert.equal(await page.getByRole('link', { name: 'Add to Claude' }).getAttribute('href'), directory);
  }
});

function ideas(names) {
  return {
    complete: true, path: 'qwen', names: names.map(([name, domain, status = 'available', total]) => {
      const row = domainRow(domain, status);
      const pick = { domain, ...row.prices[0], prices: row.prices, evidence: row.evidence, checkedAt };
      const scoreTotal = total ?? (name === 'Trailfin' ? 68 : name === 'Mossfold' ? 56 : 74);
      const score = { total: scoreTotal,
        band: scoreTotal >= 80 ? 'Strong' : scoreTotal >= 60 ? 'Workable' : 'Risky',
        reasons: ['.' + row.ending + ' is available.', 'US trademarks not checked.',
          name === 'Trailfin' ? 'The npm name is taken.' : name === 'Mossfold' ? 'The .com is taken.' : 'One obvious spelling.'] };
      return { name, score, domain: pick, domains: [
        { domain, status, evidence: row.evidence, checkedAt }
      ] };
    })
  };
}

test('the field guesses a name or an idea', async () => {
  const { guessMode } = await import(pathToFileURL(path.join(root, 'assets/search-mode.mjs')).href);
  const cases = [
    ['', null], ['   ', null],
    ['Mapfern', 'name'], ['mapfern.com', 'name'], ['example.co.uk', 'name'], ['Example Studio', 'name'],
    ['my trip app', 'name'], ['  my   trip   app  ', 'name'], ['trip-app', 'name'], ['Grønn Stue', 'name'],
    ['abcdefghijklmnopqrstuvwxyz1234', 'name'], ['abcdefghijklmnopqrstuvwxyz12345', 'idea'],
    ['four words make ideas', 'idea'], ['A trip planner for people who travel by train', 'idea'],
    ['Name my trip app.', 'idea'], ['A planner for trains. Simple.', 'idea'],
    ['Hello, world', 'idea'], ['what?', 'idea'], ['Wren & Willow', 'idea'], ['Mira’s app', 'idea'],
    ['-mapfern', 'idea'], ['trip app!', 'idea']
  ];
  for (const [text, mode] of cases) assert.equal(guessMode(text), mode, JSON.stringify(text));
});

test('older and current shared shortlists show availability without changing the encoded status indexes', async t => {
  const { page } = await openPage(t, () => assert.fail('A receipt should open locally'));
  for (const version of [1, 2]) {
    const group = ['Mapfern', 0, 'mapfern', [['.ai', 0, 13000, 14000, 2], ['.io', 8, null, null, 1]]];
    if (version === 2) group.push({ p: 0 });
    const encoded = deflateSync(JSON.stringify([checkedAt, [group]])).toString('base64url');
    await page.goto(site + '/r/#' + version + '.' + encoded);
    await page.locator('#receipt').waitFor();
    const receipt = await page.locator('#receipt').innerText();
    assert.match(receipt, /Available/);
    assert.match(receipt, /May be available. Check the shop./);
    assert.match(receipt, /\$140\.00 for 2 years/);
    assert.doesNotMatch(receipt, /\bfree\b/i);
  }
});

test('the comparison guide exposes the full evidence without scripts', async t => {
  const { page } = await openPage(t, () => assert.fail('Unexpected lookup'), { javaScriptEnabled: false });
  await page.goto(site + '/guides/com-vs-ai-vs-io/');
  const table = page.getByRole('table', { includeHidden: true });
  assert.equal(await table.isVisible(), false);
  assert.match(await page.locator('main > p').first().innerText(), /\$159\.96/);
  await page.getByText('See the prices, checks and sources').click();
  assert.ok(await table.isVisible());
  assert.equal(await page.locator('details[open] .source a').count(), 5);
  await page.getByText('FAQ', { exact: true }).click();
  assert.equal(await page.locator('details[open] dt').count(), 3);
});

for (const pathname of ['/', '/bought/']) {
  test('inline check, watch, alternatives and retries on ' + pathname, async t => {
    let limited = false;
    const { page } = await openPage(t, () => assert.fail('Unexpected search-page request'));
    const requests = [];
    const watches = [];
    let watchLimited = false;
    await page.route('**/v1/check?*', route => {
      const name = new URL(route.request().url()).searchParams.get('name');
      requests.push(name);
      if (limited) return route.fulfill({ status: 429 });
      if (name === 'runwaykeeper.si') return route.fulfill({ json: exactReply(name, 'available') });
      const base = name.toLowerCase().split('.')[0];
      const reply = bareReply(base, base === 'runwaykeeper' ? { ai: 'available', io: 'available', dev: 'available', app: 'available' } : { com: 'available' });
      const dev = reply.domains.find(row => row.ending === 'dev');
      dev.prices = [price(dev.domain, { firstYearUsd: 3, firstPaymentUsd: 3 })];
      return route.fulfill({ json: reply });
    });
    await page.route('**/v1/generate', route => {
      assert.equal(route.request().postDataJSON().method, 'site');
      return route.fulfill({ json: ideas([['ClearSlot', 'clearslot.com']]) });
    });
    await page.route('https://domainhound-alerts.domainhound.workers.dev/watch', route => {
      watches.push(route.request().postDataJSON());
      if (watchLimited) return route.fulfill({ status: 429 });
      return route.fulfill({ status: 202, json: { ok: true } });
    });
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
      await page.goto(site + pathname);
      await page.waitForURL(site + (pathname === '/bought/' ? '/#proof' : pathname));
      const field = page.getByRole('textbox', { name: 'Type a name or a domain' });
      const check = page.getByRole('button', { name: 'Check', exact: true });
      const capture = async state => {
        if (!process.env.HOUND_BOX_SHOTS || width === 320) return;
        await page.locator('.domain-box').scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(process.env.HOUND_BOX_SHOTS,
          (pathname === '/' ? 'home' : 'bought') + '-' + state + '-' + width + '.png') });
      };
      await field.fill('ClearSlot');
      await check.click();
      await page.getByRole('heading', { name: 'clearslot.com is available.' }).waitFor();
      const shop = page.getByRole('link', { name: 'Buy at Spaceship', exact: true });
      assert.equal(await shop.getAttribute('href'), price('clearslot.com').buyUrl);
      assert.deepEqual(await page.locator('tbody tr').first().locator('th, td').allInnerTexts(),
        ['Spaceship', '$6.25', '$16.50\nRenewal jumps to $16.50', '$39.25']);
      assert.ok(await page.locator('tbody th, tbody td').evaluateAll(cells => cells.every(cell => {
        const text = document.createRange();
        text.selectNode(cell.firstChild);
        return text.getClientRects().length === 1;
      })), 'the renewal warning leaves each price and shop name on one line');
      await capture('available');
      await field.fill('runwaykeeper.com');
      await check.click();
      await page.getByRole('heading', { name: 'runwaykeeper.com is taken.' }).waitFor();
      const alertForm = page.getByRole('form', { name: 'Watch it', exact: true });
      const email = alertForm.getByRole('textbox', { name: 'Your email', exact: true });
      const submit = alertForm.getByRole('button', { name: 'Watch it', exact: true });
      assert.equal(await email.getAttribute('placeholder'), 'Your email');
      assert.equal(await alertForm.locator('input[type="checkbox"]').count(), 0);
      const alternatives = page.locator('.domain-options a');
      await alternatives.nth(5).waitFor();
      await page.getByRole('link', { name: /^runwaykeeper.si ·/ }).waitFor();
      assert.deepEqual(await alternatives.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label'))), [
        'runwaykeeper.ai · $6.25 at Spaceship', 'runwaykeeper.si · $6.25 at Spaceship',
        'runwaykeeper.io · $6.25 at Spaceship', 'runwaykeeper.dev · $3.00 at Spaceship',
        'runwaykeeper.app · $6.25 at Spaceship', 'getrunwaykeeper.com · $6.25 at Spaceship'
      ]);
      assert.equal(await alternatives.first().innerText(), 'Spaceship');
      assert.equal(await alternatives.first().getAttribute('href'), price('runwaykeeper.ai').buyUrl);
      assert.ok((await submit.boundingBox()).y < (await alternatives.first().boundingBox()).y);
      if (width < 400) {
        for (const [input, button] of [[field, check], [email, submit]]) {
          const fieldBox = await input.boundingBox();
          const buttonBox = await button.boundingBox();
          if (fieldBox.y === buttonBox.y) assert.ok(fieldBox.x + fieldBox.width < buttonBox.x);
          else assert.equal(Math.round(fieldBox.width), Math.round(buttonBox.width));
          for (const control of [input, button]) {
            assert.ok((await control.boundingBox()).height >= 44);
            assert.ok(await control.evaluate(node => parseFloat(getComputedStyle(node).fontSize) >= 16));
          }
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      await capture('taken');
      assert.ok(await submit.evaluate(node => {
        const style = getComputedStyle(node);
        return style.backgroundColor !== style.color;
      }), 'Watch button label is visible');
      await email.fill('founder@example.com');
      if (width === 390) {
        watchLimited = true;
        await submit.click();
        await page.getByText('The Hound is busy. Try again in a moment.').waitFor();
        assert.equal(await email.inputValue(), 'founder@example.com');
        watchLimited = false;
      }
      await submit.click();
      await page.getByText('Check your inbox to start your watch.').waitFor();
      assert.equal(await submit.isVisible(), false);
      assert.deepEqual(watches.at(-1), {
        email: 'founder@example.com', domain: 'runwaykeeper.com', source: 'site', website: ''
      });
    }
    const field = page.getByRole('textbox', { name: 'Type a name or a domain' });
    limited = true;
    await field.fill('ClearSlot');
    await field.press('Enter');
    await page.getByText('The Hound is busy. Try again in a moment.').waitFor();
    limited = false;
    await field.press('Enter');
    await page.getByRole('heading', { name: 'clearslot.com is available.' }).waitFor();
    await field.fill('An app that helps founders schedule meetings.');
    await field.press('Enter');
    await page.getByRole('link', { name: /clearslot\.com/i }).waitFor();
    assert.equal(requests.filter(name => name === 'runwaykeeper.si').length, 3);
    assert.ok(!requests.includes('clearslot.si'));
    await page.getByText('ClearSlot', { exact: true }).waitFor();
  });
}

test('an exact-domain verdict is usable while other endings are still being checked', async t => {
  const { page } = await openPage(t, () => assert.fail('Unexpected search-page request'));
  let release;
  const held = new Promise(resolve => { release = resolve; });
  t.after(release);
  let releaseSi;
  const heldSi = new Promise(resolve => { releaseSi = resolve; });
  t.after(releaseSi);
  const requests = [];
  await page.route('**/v1/check?*', async route => {
    const name = new URL(route.request().url()).searchParams.get('name');
    requests.push(name);
    if (name === 'runwaykeeper.si') {
      await heldSi;
      return route.fulfill({ json: exactReply(name, 'available') });
    }
    if (name === 'runwaykeeper.com') return route.fulfill({ json: exactReply(name, 'taken') });
    assert.equal(name, 'runwaykeeper');
    await held;
    const reply = bareReply(name, { ai: 'available', dev: 'available', app: 'available',
      io: 'available', co: 'available', me: 'available' });
    reply.domains = reply.domains.filter(row => row.ending !== 'si');
    return route.fulfill({ json: reply });
  });
  await page.goto(site);
  const field = page.getByRole('textbox', { name: 'Type a name or a domain' });
  await field.fill('runwaykeeper.com');
  await field.press('Enter');
  await page.getByRole('button', { name: 'Watch it', exact: true }).waitFor();
  const email = page.getByRole('textbox', { name: 'Your email', exact: true });
  await email.fill('founder@example.com');
  release();
  const links = page.locator('.domain-options a');
  await links.nth(5).waitFor();
  const domains = async () => links.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label').split(' · ')[0]));
  assert.deepEqual(await domains(), ['runwaykeeper.ai', 'runwaykeeper.io', 'runwaykeeper.app',
    'runwaykeeper.co', 'runwaykeeper.dev', 'runwaykeeper.me']);
  releaseSi();
  await page.getByRole('link', { name: /^runwaykeeper.si ·/ }).waitFor();
  assert.deepEqual(await domains(), ['runwaykeeper.ai', 'runwaykeeper.si', 'runwaykeeper.io',
    'runwaykeeper.app', 'runwaykeeper.co', 'runwaykeeper.dev']);
  assert.deepEqual(requests.sort(), ['runwaykeeper', 'runwaykeeper.com', 'runwaykeeper.si']);
  assert.equal(await email.inputValue(), 'founder@example.com');
});

test('a failed exact .si lookup keeps the available endings and watch form', async t => {
  const { page } = await openPage(t, () => assert.fail('Unexpected search-page request'));
  const requests = [];
  await page.route('**/v1/check?*', route => {
    const name = new URL(route.request().url()).searchParams.get('name');
    requests.push(name);
    if (name === 'mapfern.si') return route.fulfill({ status: 503 });
    if (name === 'mapfern') return route.fulfill({ json: bareReply(name, { io: 'available' }) });
    return route.fulfill({ json: bareReply(name) });
  });
  await page.goto(site);
  const field = page.getByRole('textbox', { name: 'Type a name or a domain' });
  await field.fill('mapfern');
  await field.press('Enter');
  await page.getByRole('link', { name: 'mapfern.io · $6.25 at Spaceship' }).waitFor();
  await page.getByRole('textbox', { name: 'Your email', exact: true }).fill('founder@example.com');
  assert.deepEqual(requests.sort(), ['getmapfern', 'mapfern', 'mapfern.si', 'mapfernapp', 'mapfernhq']);
  assert.equal(await page.locator('.domain-status').innerText(), '');
});

test('the inline box never sells a premium, unconfirmed or incompletely priced domain', async t => {
  const { page } = await openPage(t, () => assert.fail('Unexpected search-page request'));
  const domain = 'clearslot.com';
  const reply = exactReply(domain, 'available');
  const row = reply.domains[0];
  await page.route('**/v1/check?*', route => route.fulfill({ json: reply }));
  await page.goto(site);
  const check = page.getByRole('button', { name: 'Check', exact: true });
  await page.getByRole('textbox', { name: 'Type a name or a domain' }).fill(domain);
  for (const [changes, expected] of [
    [{ premium: 'Registry premium' }, 'Registry premium'],
    [{ premium: null, prices: [price(domain, { renewalUsd: null })] }, 'No standard price listed.'],
    [{ evidence: null, prices: [price(domain)] }, 'The Hound is busy. Try again in a moment.'],
  ]) {
    Object.assign(row, changes);
    await check.click();
    await page.getByText(expected, { exact: true }).waitFor();
    assert.equal(await page.locator('.domain-answer a').count(), 0);
  }
});

test('home sorts bookable shops, moves the Buy link and flags only renewals over double', async t => {
  const { page } = await openPage(t, () => assert.fail('Unexpected search'));
  const domain = 'brightwave.com';
  const reply = exactReply(domain, 'available');
  const prices = reply.domains[0].prices;
  const direct = prices[0].buyUrl;
  const redirect = 'https://domainhound-mcp.domainhound.workers.dev/go/spaceship?d=' + domain + '&s=website';
  Object.assign(prices[2], {
    buyUrl: redirect, paidLink: true, renewalJump: false,
    referralDisclosure: 'Some links earn us a referral fee. You pay the same, and it never changes what we recommend.'
  });
  prices.push(price(domain, { shop: 'Dynadot', firstYearUsd: 10, firstPaymentUsd: 10,
    renewalUsd: 20, renewalPaymentUsd: 20, threeYearUsd: 50, buyUrl: 'https://shop.example/' }));
  await page.route('**/v1/check?*', route => route.fulfill({ json: reply }));
  await page.goto(site);
  const field = page.locator('#domain-check');
  await field.fill(domain);
  await field.press('Enter');
  await page.getByRole('heading', { name: domain + ' is available.' }).waitFor();
  const first = page.getByRole('button', { name: 'First year' });
  const three = page.getByRole('button', { name: '3 years' });
  const buy = page.getByRole('link', { name: /^Buy at / });
  async function verify(byYear) {
    assert.equal(await first.getAttribute('aria-pressed'), String(byYear));
    assert.equal(await three.getAttribute('aria-pressed'), String(!byYear));
    const shops = byYear ? ['Spaceship', 'Dynadot', 'Gandi'] : ['Gandi', 'Spaceship', 'Dynadot'];
    assert.deepEqual(await page.locator('tbody th').allTextContents(), shops);
    assert.equal(await buy.innerText(), 'Buy at ' + shops[0]);
    assert.equal(await buy.getAttribute('href'), byYear ? redirect : direct);
    assert.equal(await buy.getAttribute('rel'), byYear ? 'sponsored' : null);
    assert.equal(await buy.getAttribute('referrerpolicy'), byYear ? 'no-referrer' : null);
    assert.deepEqual(await page.getByText(/^Renewal jumps/).allTextContents(), ['Renewal jumps to $16.50']);
    assert.equal(await page.locator('tr').filter({ hasText: 'Spaceship' }).getByText(/^Renewal jumps/).count(), 1);
  }
  await verify(true);
  await three.click();
  await verify(false);
  await first.click();
  await verify(true);
  await three.click();
  await field.press('Enter');
  await page.getByRole('link', { name: 'Buy at Spaceship' }).waitFor();
  await verify(true);
  assert.ok(await page.getByText('Prices read 25 Nov 2026. Never buys without you.').isVisible());
});

test('home dates the price comparison by the oldest shown quote', async t => {
  const { page } = await openPage(t, () => assert.fail('Unexpected search'));
  const domain = 'brightwave.com';
  const reply = exactReply(domain, 'available');
  const [gandi, porkbun, spaceship] = reply.domains[0].prices;
  gandi.checkedAt = null;
  reply.priceSnapshot = { checkedAt: '2026-12-17' };
  porkbun.checkedAt = '2026-12-16'; // A data-only quote does not appear in the table.
  spaceship.checkedAt = '2026-12-18T12:00:00.000Z';
  await page.route('**/v1/check?*', route => route.fulfill({ json: reply }));
  await page.goto(site);
  const field = page.locator('#domain-check');
  await field.fill(domain);
  await field.press('Enter');
  const caption = page.locator('.domain-answer').getByText(/^Prices read /);
  assert.equal(await caption.innerText(), 'Prices read 17 Dec 2026. Never buys without you.');
  assert.deepEqual(await page.locator('tbody th').allTextContents(), ['Spaceship', 'Gandi']);
});

test('home uses only returned registration dates, paid through dates and HTTPS listings', async t => {
  const { page } = await openPage(t, () => assert.fail('Unexpected search'));
  const domain = 'brightwave.com';
  const reply = exactReply(domain, 'taken');
  const row = reply.domains[0];
  Object.assign(row, { registeredAt: '2005-11-02', expires: '2027-03-30',
    sale: { kind: 'fixed', price: 2500, currency: 'USD', venue: 'Atom', listing_url: 'https://shop.example/brightwave' } });
  await page.route('**/v1/check?*', route => route.fulfill({ json: reply }));
  await page.goto(site);
  const field = page.locator('#domain-check');
  await field.fill(domain);
  await field.press('Enter');
  await page.getByText('Registered since 2005. Paid through 30 March 2027.').waitFor();
  assert.equal(await page.getByRole('link', { name: 'Listed for sale at $2,500 on Atom.' }).getAttribute('href'), row.sale.listing_url);
  row.sale.listing_url = 'http://shop.example/';
  row.registeredAt = null;
  await field.press('Enter');
  await page.getByText('Paid through 30 March 2027.', { exact: true }).waitFor();
  assert.equal(await page.getByText(/Listed for sale|Registered since/).count(), 0);
});
