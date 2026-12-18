const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdirSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { deflateSync } = require('node:zlib');
const { webkit } = require('playwright-core');
const { launchBrowser } = require('../scripts/browser-launch.cjs');

const root = path.resolve(__dirname, '..');
const site = 'https://domainhound.dev';
const searchPage = site + '/search/';
const api = 'https://search-api.example';
const checkedAt = '2026-11-25T12:00:00.000Z';
const breather = 'Too many searches. Try again in a few minutes.';
let browser;
let closeBrowser;
before(async () => { ({ browser, close: closeBrowser } = await launchBrowser(webkit, { headless: true })); });
after(async () => { await closeBrowser?.(); });

function receipt(name, domain) {
  const records = [[domain, 0, 625, 1650, 1]];
  const json = JSON.stringify([checkedAt, [[name, 0, '', records]]]);
  return site + '/r/#2.' + deflateSync(json).toString('base64url');
}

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

function checkReply(withDetails = false) {
  const name = 'Mapfern';
  const domains = ['com', 'dev', 'app'].map((ending, i) =>
    domainRow('mapfern.' + ending, ['available', 'taken', 'unknown'][i]));
  return { version: 1, query: { name, ascii: 'mapfern', exactDomain: null }, checkedAt, complete: false,
    domains, choice: choiceFor(domains[0]), share: { url: receipt(name, domains[0].domain) },
    details: withDetails ? detailToken('mapfern') : null };
}

function detailToken(name) {
  return { id: name, path: '/v1/check/details?id=' + name, pending: ['appStore', 'googlePlay', 'trademarks', 'handles'] };
}

function profileChecks(name) {
  return {
    complete: true, name, appStore: { status: 'no_match_found', matches: [] },
    googlePlay: { status: 'check', link: 'https://play.google.com/store/search?q=' + name },
    trademarks: { us: { status: 'no_exact_match_found', marks: [], searchUrl: 'https://tmsearch.uspto.gov/' } },
    handles: [
      { platform: 'YouTube', handle: name, state: 'taken', link: 'https://www.youtube.com/@' + name },
      { platform: 'Instagram', handle: name, state: 'not-found', link: 'https://www.instagram.com/' + name },
      { platform: 'Facebook', handle: name, state: 'check', link: 'https://www.facebook.com/' + name },
      { platform: 'New Network', handle: name, state: 'check', link: 'https://social.example/' + name }
    ]
  };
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

async function openPage(t, handler, { width = 390, javaScriptEnabled = true, reducedMotion = 'no-preference', registry, apple } = {}) {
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
    if (registry && url.origin === 'https://pubapi.registry.google') return registry(route, url);
    if (apple && url.origin === 'https://itunes.apple.com') return apple(route, url);
    if (url.origin !== site || request.method() !== 'GET') {
      unexpected.push(request.method() + ' ' + url.href);
      return route.abort();
    }
    if (url.pathname === '/search/') {
      // Exercise the configurable API origin; never contact the hosted service.
      const html = readFileSync(path.join(root, 'search', 'index.html'), 'utf8')
        .replace(/(<meta name="domain-hound-api" content=")[^"]+/, '$1' + api);
      return route.fulfill({ contentType: 'text/html', body: html });
    }
    const file = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
    return route.fulfill({ path: path.join(root, file) });
  });
  await page.goto(searchPage);
  assert.equal(calls.length, 0);
  return { page, calls, beacons };
}

// Supply the per-name checks for tests focused on shortlist ranking and steering.
async function openShortlistPage(t, handler, options) {
  const names = new Map();
  return openPage(t, async call => {
    const name = call.query.get('name')?.toLowerCase();
    if (call.path === '/v1/check' && names.has(name)) {
      const entry = names.get(name);
      const domains = entry.domains.map(row => ({ ...domainRow(row.domain, row.status), ...row,
        ...(entry.domain.domain === row.domain && { prices: entry.domain.prices || [entry.domain] }) }));
      return { json: { domains, details: detailToken(name) } };
    }
    if (call.path === '/v1/check/details') return { json: profileChecks(call.query.get('id')) };
    const response = await handler(call);
    for (const entry of response.json?.names || []) names.set(entry.name.toLowerCase(), entry);
    return response;
  }, options);
}

async function search(page, mode, value) {
  if (mode === 'personal') {
    const field = page.getByRole('textbox', { name: 'What’s your full name?', exact: true });
    if (!await field.isVisible()) {
      await page.locator('#name').focus();
      await page.getByText('Use my own name', { exact: true }).click();
    }
    await field.fill(value);
    await page.getByRole('button', { name: 'Find my domain', exact: true }).click();
    return;
  }
  await page.getByRole('textbox', { name: 'Sniff out your .com.', exact: true }).fill(value);
  const wanted = mode === 'name' ? 'Name search' : 'Name ideas';
  if (await page.locator('#search-hint-text').textContent() !== wanted) {
    await page.getByRole('button', { name: mode === 'name' ? 'Search as a name' : 'Search as an idea' }).click();
  }
  await page.getByRole('button', { name: 'Check', exact: true }).click();
}

async function screenshot(page, filename, target = page) {
  const dir = process.env.SEARCH_SCREENSHOTS;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await target.screenshot({ ...(target === page && { fullPage: true }), path: path.join(dir, filename + '.png'), animations: 'disabled' });
}

for (const outcome of ['taken', 'empty', 'unavailable']) {
  test('mobile App Store browser recovery after a Worker 429: ' + outcome, async t => {
    const reply = checkReply(true);
    const name = outcome === 'taken' ? 'Map Fern' : 'Mapfern';
    reply.query.name = name;
    const details = profileChecks('mapfern');
    details.appStore = { status: 'unknown', reason: 'rate-limited', matches: [] };
    reply.appStore = outcome === 'empty' ? { status: 'pending' } : details.appStore;
    let releaseDetails;
    const detailsGate = outcome === 'taken' ? new Promise(resolve => { releaseDetails = resolve; }) : null;
    t.after(() => releaseDetails?.());
    let releaseApple;
    const appleGate = new Promise(resolve => { releaseApple = resolve; });
    t.after(releaseApple);
    const requests = [];
    const { page } = await openPage(t, async call => {
      if (call.path === '/v1/check') return { json: reply };
      await detailsGate;
      return { json: details };
    }, { apple: async (route, url) => {
      requests.push(url);
      await appleGate;
      return route.fulfill({ status: outcome === 'unavailable' ? 429 : 200,
        headers: { 'access-control-allow-origin': '*' },
        json: { results: [
          { trackName: outcome === 'taken' ? 'Mapfern' : 'Map Fern', trackId: 23456 },
          { trackName: name + ' Plus', trackId: 34567 },
          { trackName: name, trackId: '45678' },
          ...(outcome === 'taken' ? [{ trackName: 'ＭＡＰ ＦＥＲＮ — Notes', trackId: 12345 }] : []),
        ] } });
    } });
    await search(page, 'name', 'Mapfern');
    const row = page.locator('.primary-checks .check-line').filter({ hasText: 'App Store (iOS)' });
    await row.getByRole('link', { name: 'App Store (iOS) · Still checking' }).waitFor();
    releaseApple();
    const linkLabel = { taken: 'Taken', empty: 'No matching app found', unavailable: "Couldn't check" }[outcome];
    const link = row.getByRole('link', { name: 'App Store (iOS) · ' + linkLabel });
    await link.waitFor();
    assert.equal(await row.getAttribute('data-source'), outcome === 'unavailable' ? null : 'browser');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].searchParams.get('term'), name);
    assert.equal(requests[0].searchParams.get('country'), 'US');
    assert.equal(requests[0].searchParams.get('callback'), null);
    if (outcome === 'taken') {
      assert.equal(await link.getAttribute('href'), 'https://apps.apple.com/us/app/id12345');
      releaseDetails();
      await page.getByText('US trademark: no exact live match found.').waitFor();
      assert.equal(await row.getAttribute('data-source'), 'browser');
      assert.equal(requests.length, 1);
    }
  });
}

test('Google Play shows the listing and developer or a manual search at phone and desktop widths', async t => {
  const listing = 'https://play.google.com/store/apps/details?id=test.example.mapfern';
  const manual = 'https://play.google.com/store/search?q=Mapfern&c=apps';
  const cases = [
    [{ status: 'taken', label: 'Taken on Google Play', link: listing,
      match: { title: 'Mapfern: Field Notes', developer: 'Example Studio' } },
    'Taken on Google Play · Mapfern: Field Notes · Example Studio', listing, 'View on Google Play'],
    [{ status: 'not-found', link: manual },
      'No app with this name on Google Play', manual, 'Search Google Play'],
    [{ status: 'unknown', link: manual }, "Couldn't check Google Play", manual, 'Search Google Play'],
  ];
  for (const [googlePlay, text, href, action] of cases) {
    const reply = checkReply();
    reply.googlePlay = googlePlay;
    const { page } = await openPage(t, async () => ({ json: reply }), { width: 390 });
    await search(page, 'name', 'Mapfern');
    const row = page.locator('.primary-checks .check-line').filter({ hasText: 'Google Play (Android)' });
    const link = row.getByRole('link', { name: 'Google Play (Android) · ' + text + ' · ' + action });
    await link.waitFor();
    assert.equal(await link.innerText(), text);
    assert.equal(await link.getAttribute('href'), href);
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.ok(await link.isVisible());
      if (googlePlay.status === 'taken') await screenshot(page, 'google-play-' + width, row);
    }
  }
});

for (const width of [390, 1440]) {
  test('search page and installer at ' + width + 'px', async t => {
    const { page } = await openPage(t, () => assert.fail('Unexpected search'), { width });
    const hero = page.locator('.hero');
    const field = hero.getByRole('textbox', { name: 'Sniff out your .com.', exact: true });
    const submit = hero.getByRole('button', { name: 'Check', exact: true });
    await field.waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await hero.locator('h1').innerText(), 'Ask Claude or ChatGPT for a name or domain. Get one you can buy.');
    assert.equal(await hero.locator('.subline').innerText(), 'It checks the domain, the cheapest shop including renewal, the app stores and US trademarks, in one answer. Free.');
    assert.equal(await field.inputValue(), '');
    assert.equal(await page.locator('form#watch').count(), 0);
    assert.match(await hero.locator('#real-search').innerText(), /tripfixer\.app[\s\S]*\$8\.28[\s\S]*\$14\.49/);
    assert.equal(await page.locator('#setup-step').isVisible(), false);
    const buttons = page.locator('.clients [data-client]');
    assert.deepEqual(await buttons.allTextContents(), ['Claude', 'Claude Code', 'Codex (terminal)', 'Codex app', 'ChatGPT']);
    const rows = await buttons.evaluateAll(nodes => nodes.map(node => node.offsetTop));
    assert.equal(rows[0], rows[1]);
    assert.equal(rows[2], rows[3]);
    if (width === 390) assert.ok(rows[2] > rows[0]);
    else assert.equal(rows[2], rows[0]);
    assert.ok((await buttons.first().boundingBox()).y > (await submit.boundingBox()).y);
    assert.ok(await field.evaluate(node => node.getBoundingClientRect().bottom <= innerHeight));
    assert.equal(await page.locator('#faq').count(), 0);
    await screenshot(page, 'search-' + width);
    await page.locator('#close a').click();
    assert.equal(new URL(page.url()).hash, '#install');
    await field.focus();
    const opener = hero.getByRole('link', { name: 'Use my own name' });
    await opener.focus();
    await opener.press('Enter');
    await hero.getByRole('textbox', { name: 'What’s your full name?' }).waitFor();
    assert.equal(await opener.getAttribute('aria-expanded'), 'true');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  });

  test('name search shows availability, prices and agent setup at ' + width + 'px', async t => {
    const { page } = await openPage(t, call => {
      assert.equal(call.path, '/v1/check');
      assert.equal(call.query.get('name'), 'Mapfern');
      return { json: checkReply() };
    }, { width });
    await search(page, 'name', 'Mapfern');
    const results = page.getByRole('region', { name: 'Search results' });
    const best = results.locator('.best-domain');
    await best.getByRole('link', { name: /Buy .* at Gandi/ }).waitFor();
    assert.equal((await best.locator('.domain-title').innerText()).replace(/\s+/g, ' '), 'mapfern.com');
    assert.match(await best.innerText(), /\$14\.00 first year\s+Renewal \$9\.00\/year/);
    await results.locator('.taken-list b').waitFor();
    await results.evaluate(el => el.scrollIntoView({ block: 'start' }));
    await screenshot(page, 'name-' + width);
    const installLink = results.locator('.taken-group a[href="#install"]');
    await installLink.click();
    const setup = page.locator('#install');
    await setup.getByRole('button', { name: 'Codex (terminal)', exact: true }).waitFor();
    assert.equal(new URL(page.url()).hash, '#install');
  });
}

test('the SF form opens the real name search with prices, app stores and trademarks', async t => {
  const { page, calls } = await openPage(t, call => {
    assert.equal(call.path, '/v1/check');
    assert.equal(call.query.get('name'), 'Mapfern');
    return { json: { ...checkReply(), ...profileChecks('mapfern') } };
  });
  await page.goto(site + '/sf/');
  await page.getByRole('textbox', { name: 'Check your name' }).fill(' Mapfern ');
  await page.getByRole('button', { name: 'Check my name' }).click();
  const results = page.locator('#search-results');
  await results.locator('.best-domain').getByText('mapfern.com', { exact: true }).waitFor();
  assert.match(await results.locator('.best-domain').innerText(), /Renewal \$9\.00\/year/);
  assert.match(await results.innerText(), /App Store/);
  assert.match(await results.innerText(), /trademark/i);
  assert.equal(new URL(page.url()).search, '');
  assert.equal(new URL(page.url()).pathname, '/search/');
  assert.equal(calls.length, 1);
});

test('browser RDAP recovers the Hound’s pick ten times at 390px', async t => {
  const name = 'brightboard';
  const domain = name + '.dev';
  const url = 'https://pubapi.registry.google/rdap/domain/' + domain;
  let registryRequests = 0;
  const { page, calls } = await openPage(t, call => {
    assert.equal(call.path, '/v1/check');
    assert.equal(call.query.get('name'), name);
    const seen = call.query.get('seen');
    assert.ok(seen === null || seen === 'dev:available');
    const body = bareReply(name, { dev: seen ? 'available' : 'unknown' });
    const row = body.domains.find(row => row.domain === domain);
    Object.assign(row, seen ? { evidence: 'client-rdap-404', checkedFrom: 'browser' }
      : { reason: 'rate-limited', rdapUrl: url });
    return { json: body };
  }, { width: 390, registry: (route, request) => {
    assert.equal(request.href, url);
    registryRequests += 1;
    return route.fulfill({ status: 404, body: JSON.stringify({ errorCode: 404 }), contentType: 'application/rdap+json',
      headers: { 'access-control-allow-origin': '*' } });
  } });
  for (let i = 0; i < 10; i++) {
    await search(page, 'name', name);
    const best = page.locator('.best-domain');
    await best.getByRole('link', { name: /Buy .* at Gandi/ }).waitFor();
    assert.equal(await best.locator('.domain-title').innerText(), domain);
    assert.equal(calls.length, 2 * (i + 1));
  }
  assert.equal(registryRequests, 10);
  assert.equal(await page.getByText(/checked from your browser/i).count(), 0);
});

function exactReply(domain, status) {
  const ascii = domain.split('.')[0];
  return { query: { name: ascii, ascii, exactDomain: domain }, domains: [domainRow(domain, status)] };
}

test('the requested available domain comes first, even when another ending is the pick', async t => {
  const { page, calls } = await openPage(t, call => {
    const name = call.query.get('name');
    if (name === 'Mapfern.dev') return { json: exactReply('mapfern.dev', 'available') };
    assert.equal(name, 'mapfern');
    return { json: bareReply(name, { com: 'available', dev: 'available', so: 'available' }) };
  });
  await search(page, 'name', 'Mapfern.dev');
  await page.getByText('You asked for this', { exact: true }).waitFor();
  assert.deepEqual(await page.locator('.domain-title').allTextContents(), ['mapfern.dev', 'mapfern.com', 'mapfern.so']);
  assert.match(await page.locator('.offer-row').first().innerText(), /You asked for this/);
  assert.equal(await page.locator('.best-domain .domain-title').innerText(), 'mapfern.com');
  assert.deepEqual(calls.map(call => call.query.get('name')), ['Mapfern.dev', 'mapfern']);
});

test('confirmed endings remain usable when automatic details have expired', async t => {
  const { page, calls } = await openPage(t, call => {
    if (call.path === '/v1/check/details') return { status: 410, json: { error: 'expired' } };
    assert.equal(call.path, '/v1/check');
    assert.equal(call.method, 'GET');
    assert.equal(call.query.get('name'), 'Mapfern');
    return { json: checkReply(true) };
  });
  await search(page, 'name', 'Mapfern');
  const book = page.getByRole('link', { name: /Buy .* at Gandi/i });
  await book.waitFor();
  assert.equal(await book.getAttribute('href'), 'https://shop.gandi.net/en/domain/suggest?search=mapfern.com');
  assert.equal(await page.locator('.ending-list').getByText('mapfern.com', { exact: true }).count(), 1);
  assert.equal(await page.getByRole('link', { name: /^Buy /i }).count(), 1);
  await page.getByRole('link', { name: 'Watch mapfern.dev' }).waitFor();
  assert.equal(await page.getByText('mapfern.app', { exact: true }).count(), 0);
  await page.getByRole('button', { name: /^Name checks for / }).first().click();
  await page.getByText(/checks expired/).waitFor();
  assert.equal(calls[1].query.get('id'), 'mapfern');
  assert.equal(await book.isVisible(), true);
  const share = page.getByRole('link', { name: 'Share results' });
  const watch = page.locator('a[href="/watch/?domain=mapfern.dev"]');
  assert.equal(await share.getAttribute('href'), receipt('Mapfern', 'mapfern.com'));
  await share.click();
  await page.getByRole('heading', { name: 'Mapfern', exact: true }).waitFor();
  await page.goBack();
  if (!(await watch.isVisible())) await search(page, 'name', 'Mapfern');
  await watch.click();
  await page.waitForURL(url => url.pathname === '/watch/' && url.searchParams.get('domain') === 'mapfern.dev');
  await page.locator('.watch-page .watch-submit:enabled').waitFor();
  assert.equal(await page.locator('#watch-domain').inputValue(), 'mapfern.dev');
});

test('rate limited and unavailable searches can be retried', async t => {
  const responses = [
    { status: 429, json: { error: 'rate-limited', retryAfterSeconds: 120 } },
    { status: 503, json: { error: 'unavailable' } },
    { json: checkReply() }
  ];
  const { page } = await openPage(t, call => call.path.includes('/details')
    ? { status: 410, json: { error: 'expired' } } : responses.shift());
  await search(page, 'name', 'Mapfern');
  await page.getByText(breather, { exact: true }).waitFor();
  await search(page, 'name', 'Mapfern');
  await page.getByText('Couldn’t finish the search. Try again.').waitFor();
  await search(page, 'name', 'Mapfern');
  await page.getByRole('link', { name: /Buy .* at Gandi/i }).waitFor();
  assert.equal(responses.length, 0);
});

function captureBeacon(page, event, values) {
  return page.waitForRequest(request => {
    if (new URL(request.url()).pathname !== '/v1/event') return false;
    const data = request.postDataJSON();
    return data.event === event && JSON.stringify(data.values) === JSON.stringify(values);
  });
}

test('search results send only categories for impressions, shops, and guides', async t => {
  const response = checkReply();
  response.domains[0].prices.push(price('mapfern.com', { shop: 'Namecheap', buyUrl: 'https://www.namecheap.com/domains/' }));
  response.appStore = { status: 'taken', matches: [] };
  response.trademarks = { us: { status: 'exact_match_found', marks: [] } };
  const { page, beacons } = await openPage(t, () => ({ json: response }));
  const results = [
    ['search', ['site', 'name']], ['share_created', []], ['outcome', ['site', 'name', 'pick_yes']],
    ['outcome', ['site', 'name', 'app_taken']], ['outcome', ['site', 'name', 'trademark']],
  ];
  await Promise.all([...results.map(([event, values]) => captureBeacon(page, event, values)), search(page, 'name', 'Mapfern')]);

  const more = page.getByRole('button', { name: '+1 more shop' });
  await Promise.all([captureBeacon(page, 'more_shops', []), more.click()]);
  await page.getByRole('button', { name: 'Show fewer shops' }).click();
  // Leave the synthetic registrar link in place without navigating outside the test.
  await page.evaluate(() => document.addEventListener('click', event => event.preventDefault(), { once: true }));
  await Promise.all([captureBeacon(page, 'buy', ['gandi', 'com']), page.getByRole('link', { name: /Buy mapfern.com at Gandi/ }).click()]);
  await Promise.all([captureBeacon(page, 'guide_opened', []), page.goto(site + '/guides/domain-renewal-prices/')]);
  assert.deepEqual(beacons.filter(row => row.event !== 'outcome').map(row => row.event).sort(),
    ['buy', 'guide_opened', 'more_shops', 'search', 'share_created']);
  assert.doesNotMatch(JSON.stringify(beacons), /mapfern|https:/i);
});

for (const width of [320, 390, 1440]) {
  test('website referral links and Buy counts at ' + width + 'px', async t => {
    const disclosure = 'Some links earn us a referral fee. You pay the same, and it never changes what we recommend.';
    for (const enabled of [false, true]) {
      const reply = checkReply();
      const row = reply.domains[0];
      row.prices = [
        price(row.domain),
        price(row.domain, { shop: 'Dynadot', firstYearUsd: 9, firstPaymentUsd: 9, threeYearUsd: 42,
          buyUrl: 'https://dynadot.example/search?q=' + row.domain }),
        price(row.domain, { shop: 'Namecheap', firstYearUsd: 12, firstPaymentUsd: 12, threeYearUsd: 45,
          buyUrl: 'https://shop.example/?q=' + row.domain }),
        price(row.domain, { shop: 'Porkbun', threeYearUsd: 48,
          buyUrl: 'https://porkbun.example/search?q=' + row.domain }),
      ];
      if (enabled) {
        for (const offer of row.prices.filter(offer => offer.shop !== 'Namecheap')) {
          offer.buyUrl = 'https://domainhound-mcp.domainhound.workers.dev/go/' + offer.shop.toLowerCase() +
            '?d=' + row.domain + '&s=website';
          offer.paidLink = true;
          offer.referralDisclosure = disclosure;
        }
      }
      reply.choice = choiceFor(row, 'Spaceship');
      const { page } = await openPage(t, () => ({ json: reply }), { width });
      await search(page, 'name', 'Mapfern');
      const card = page.locator('.best-domain');
      await card.waitFor();
      assert.deepEqual(await card.locator('.shop-name').allTextContents(), row.prices.map(offer => offer.shop));
      assert.equal(await card.locator('.three-year').innerText(), '$39.25 over 3 years at Spaceship');
      assert.equal(await card.locator('a[href="/terms/"]').count(), enabled ? 4 : 0);
      const extraShop = card.getByRole('button', { name: '+1 more shop', exact: true });
      const extraBody = card.locator('.shop-table tbody').last();
      assert.equal(await extraBody.isVisible(), false);
      assert.equal(await extraBody.locator('.buy-note').count(), enabled ? 1 : 0);
      await extraShop.click();
      // Keep clicks in the page and observe synchronous beacon calls without following any shop link.
      await page.evaluate(() => {
        window.buyEvents = [];
        navigator.sendBeacon = (_url, payload) => { window.buyEvents.push(JSON.parse(payload).event); return true; };
        for (const type of ['click', 'auxclick']) document.addEventListener(type, e => e.preventDefault());
      });
      const links = card.locator('.action, .shop-name');
      const offers = [row.prices[0], ...row.prices];
      let expectedBuys = 0;
      for (const [i, offer] of offers.entries()) {
        const buy = links.nth(i);
        assert.equal(await buy.getAttribute('href'), offer.buyUrl);
        assert.equal(await buy.getAttribute('rel'), offer.paidLink ? 'sponsored' : null);
        assert.equal(await buy.getAttribute('referrerpolicy'), offer.paidLink ? 'no-referrer' : null);
        if (offer.paidLink) {
          const note = i === 0 ? buy.locator('xpath=following-sibling::*[1]') :
            buy.locator('xpath=ancestor::tr/following-sibling::tr[1]').locator('td[colspan="4"]:only-child .buy-note');
          if (i > 0) {
            assert.ok(await note.getAttribute('id'));
            assert.equal(await buy.getAttribute('aria-describedby'), await note.getAttribute('id'));
          }
          assert.equal(await note.innerText(), disclosure + ' Terms');
          assert.equal(await note.getByRole('link', { name: 'Terms' }).getAttribute('href'), '/terms/');
        }
        await buy.click();
        await buy.dispatchEvent('auxclick', { button: 1 });
        const buys = await page.evaluate(() => window.buyEvents.filter(event => event === 'buy').length);
        if (!offer.paidLink) expectedBuys += 2;
        assert.equal(buys, expectedBuys);
      }
      await card.getByRole('button', { name: 'Show fewer shops' }).click();
      assert.equal(await extraBody.isVisible(), false);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await screenshot(page, 'go-links-' + (enabled ? 'on-' : 'off-') + width, card);
    }
  });
}

test('internal mode labels beacons and API calls until cleared', async t => {
  const { page } = await openPage(t, () => ({ json: checkReply() }));
  await page.goto(site + '/?internal=1');
  await page.goto(searchPage);
  async function checkTraffic(marker) {
    const [beacon, request] = await Promise.all([
      captureBeacon(page, 'search', ['site', 'name']),
      page.waitForRequest(request => new URL(request.url()).pathname === '/v1/check' && request.method() === 'GET'),
      search(page, 'name', 'Mapfern'),
    ]);
    assert.deepEqual(beacon.postDataJSON(), {
      event: 'search', values: ['site', 'name'], ...(marker && { internal: 1 }),
    });
    assert.equal(await request.headerValue('x-domain-hound-internal'), marker);
    assert.equal(await page.evaluate(() => document.cookie), '');
  }
  await checkTraffic('1');
  await page.goto(site + '/?internal=0');
  await page.goto(searchPage);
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
  for (const pathname of ['/', '/bought/', '/search/']) {
    await page.goto(site + pathname);
    await page.waitForURL(site + (pathname === '/bought/' ? '/#proof' : pathname));
    const field = page.getByRole('textbox', { name: pathname === '/search/' ? 'Sniff out your .com.' : 'Type a name or a domain' });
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
  for (const [pathname, destination] of [['/', '/'], ['/bought/', '/#proof'], ['/search/', '/search/']]) {
    await page.goto(site + pathname);
    await page.waitForURL(site + destination);
    const home = pathname !== '/search/';
    const guide = page.getByRole('link', { name: home ? 'Setup' : 'Setup guide', exact: true });
    assert.equal(await guide.count(), 1);
    assert.equal(await guide.getAttribute('href'), home ? '/setup/' : '/docs/claude/');
    const link = page.getByRole('link', { name: home ? 'Add to Claude' : 'Claude', exact: true });
    assert.equal(await link.count(), 1);
    const [popup] = await Promise.all([page.waitForEvent('popup'), link.click()]);
    await popup.waitForURL(directory);
    await popup.close();
    assert.equal(page.url(), site + destination);
    await guide.click();
    if (home) {
      assert.equal(await page.getByRole('link', { name: 'Add to Claude' }).getAttribute('href'), directory);
      continue;
    }
    const first = page.locator('main a').first();
    assert.equal(await first.innerText(), "Add it from Claude's directory");
    assert.equal(await first.getAttribute('href'), directory);
    await page.getByText('Manual setup', { exact: true }).click();
    assert.ok(await page.getByText('Add custom connector', { exact: true }).isVisible());
  }
});

test('search has a readable fallback when scripts are off', async t => {
  const { page } = await openPage(t, () => assert.fail('Unexpected request'), { javaScriptEnabled: false });
  assert.match(await page.locator('#search').innerText(), /Turn on JavaScript to search/i);
  const setup = page.locator('#install');
  for (const command of ['claude mcp add', 'codex mcp add']) {
    assert.ok(await setup.locator('code').filter({ hasText: command }).first().isVisible());
  }
  await setup.getByText(/Settings > MCP servers > Add server > Streamable HTTP/).waitFor();
  await setup.getByText(/Pro supports read-only connections/).waitFor();
  assert.equal(await setup.getByRole('button').count(), 0);
});

for (const width of [390, 1440]) {
  test('agent setup buttons, clipboard and terms at ' + width + 'px', async t => {
    const { page, beacons } = await openPage(t, () => assert.fail('Unexpected search'), { width });
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      value: { writeText(text) { window.copiedSetup = text; } }
    }));
    const setup = page.locator('#install');
    const url = 'https://mcp.domainhound.dev/mcp';
    for (const [client, expected, instructions] of [
      ['Claude Code', 'claude mcp add --transport http domain-hound https://mcp.domainhound.dev/mcp', ['Paste in your terminal, not in the chat.']],
      ['Codex (terminal)', 'codex mcp add domain-hound --url https://mcp.domainhound.dev/mcp', ['Install Codex', 'codex login', 'new Codex session']],
      ['Codex app', url, [ 'Settings > MCP servers > Add server > Streamable HTTP', 'domain-hound', 'Save', 'Restart', 'new local Codex chat']],
      ['ChatGPT', url, ['web', 'desktop', 'Pro', 'Business', 'Enterprise', 'Edu', 'Add custom MCP server', 'Connection', 'No authentication', 'Create as a plugin', '@Domain Hound']]
    ]) {
      await page.evaluate(() => { window.copiedSetup = 'untouched'; });
      const button = setup.getByRole('button', { name: client, exact: true });
      await button.focus();
      const key = (await button.getAttribute('data-client')).replaceAll('-', '_');
      const install = captureBeacon(page, 'install', [key]);
      await button.press('Enter');
      await install;
      assert.equal(await button.getAttribute('aria-pressed'), 'true');
      const panel = setup.locator('[data-for-client]:visible');
      const text = await panel.innerText();
      for (const step of instructions) assert.ok(text.includes(step), client + ': ' + step);
      if (client === 'ChatGPT') {
        assert.equal(await page.evaluate(() => window.copiedSetup), 'untouched');
        const copy = panel.getByRole('button', { name: 'Copy URL' });
        const eligibility = panel.getByText(/Business/);
        assert.ok((await eligibility.boundingBox()).y < (await copy.boundingBox()).y);
        await Promise.all([captureBeacon(page, 'copy_confirmed', []), copy.click()]);
      }
      assert.equal(await page.evaluate(() => window.copiedSetup), expected ?? 'untouched');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (['Codex app', 'ChatGPT'].includes(client)) await screenshot(page, client.toLowerCase().replace(' ', '-') + '-' + width, setup);
    }
    assert.deepEqual(beacons.filter(row => row.event === 'install').map(row => row.values[0]),
      ['claude_code', 'codex', 'codex_app', 'chatgpt']);
    assert.equal(beacons.filter(row => row.event === 'copy_confirmed').length, 4);
    await page.locator('footer').getByRole('link', { name: 'Terms', exact: true }).click();
    await page.getByRole('heading', { name: 'Terms', exact: true }).waitFor();
    await page.getByText('Last updated 26 November 2026').waitFor();
    assert.equal(await page.locator('main a[href^="mailto:"]').getAttribute('href'), 'mailto:privacy@domainhound.dev');
  });
}

test('a stale name response cannot replace a newly selected search', async t => {
  let release, started;
  const pending = new Promise(resolve => { release = resolve; });
  const requestStarted = new Promise(resolve => { started = resolve; });
  t.after(() => release());
  const { page } = await openShortlistPage(t, async call => {
    if (call.path === '/v1/check') {
      started();
      await pending;
      return { json: checkReply() };
    }
    assert.equal(call.path, '/v1/generate');
    return { json: ideas([['Trailfin', 'trailfin.com']]) };
  });
  await search(page, 'name', 'Mapfern');
  await requestStarted;
  assert.match(await page.locator('main').innerText(), /checking|searching|looking/i);
  await search(page, 'idea', ideaText);
  const results = page.locator('#search-results');
  await results.getByRole('heading', { name: 'Trailfin', exact: true }).waitFor();
  release();
  await page.waitForLoadState('networkidle');
  assert.equal(await results.getByRole('article').count(), 1);
  assert.ok(await results.getByRole('heading', { name: 'Trailfin', exact: true }).isVisible());
});

test('two-year bookings use the full upfront charge and premium results withhold checkout', async t => {
  const ai = domainRow('mapfern.ai');
  ai.prices = [price(ai.domain, {
    minimumYears: 2, firstYearUsd: 65, firstPaymentUsd: 130, renewalUsd: 70,
    renewalPaymentUsd: 140, threeYearUsd: 270, renewalJump: false
  })];
  const premium = { ...domainRow('mapf.com'), premium: 'registry premium', priceShown: false, prices: [] };
  const { page } = await openPage(t, () => ({ json: {
    ...checkReply(), domains: [ai, premium], details: { id: null, status: 'unavailable' }, complete: true
  } }));
  await search(page, 'name', 'Mapfern');
  const book = page.getByRole('link', { name: /Buy .* at Spaceship/i });
  await book.waitFor();
  const result = await page.locator('#search-results').innerText();
  assert.match(result, /\$140/);
  assert.match(result, /2 years|two.year/i);
  assert.match(result, /premium/i);
  assert.equal(await page.getByRole('link', { name: /^Buy /i }).count(), 1);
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
      ], share: { url: receipt(name, domain) } };
    })
  };
}
const ideaText = 'A field notebook for people who map forest trails';
const shortlist = [['Mapfern', 'mapfern.com'], ['Trailfin', 'trailfin.com'], ['Mossfold', 'mossfold.app'],
  ['Takenname', 'takenname.dev', 'taken'], ['Unverified', 'unverified.dev', 'unknown']];
const generationId = 'opaque-synthetic-generation-token';
const collectingNames = 'Sniffing out more names…';

function initialIdeas(names) {
  return { ...ideas(names), version: 2, stage: 'initial', complete: false,
    details: { id: generationId, path: '/v1/generate/details', pollAfterMs: 25,
      expiresAt: new Date(Date.now() + 60_000).toISOString() } };
}

function finalIdeas(names) {
  return { ...ideas(names), version: 2, stage: 'final', complete: false, details: null };
}

for (const width of [390, 1440]) {
  test('idea names stay in place until the final scores arrive at ' + width + 'px', async t => {
    const first = [['Trailfin', 'trailfin.com', 'available', 68], ['Notepad', 'notepad.example'], ['Mapfern', 'mapfern.com']];
    const initial = initialIdeas(first);
    initial.names[1].banned = true;
    const final = finalIdeas([
      ['Trailfin', 'trailfin.com', 'available', 63], first[1], ['Mapfern', 'mapfern.com', 'available', 88],
      ['Mossfold', 'mossfold.app'], ['Cedarink', 'cedarink.com', 'available', 92], ['Paperclip', 'paperclip.dev'],
      ['Driftpen', 'driftpen.com', 'available', 84], ['Notebook', 'notebook.dev']
    ]);
    final.names[1].banned = true;
    final.names[7].generic = true;
    let releaseFinal;
    const held = new Promise(resolve => { releaseFinal = resolve; });
    t.after(() => releaseFinal());
    const pollTimes = [];
    const { page, calls } = await openShortlistPage(t, async call => {
      if (call.path === '/v1/generate') return { json: initial };
      assert.equal(call.path, '/v1/generate/details');
      assert.equal(call.method, 'POST');
      assert.equal(call.query.size, 0);
      assert.deepEqual(call.body, { id: generationId });
      pollTimes.push(performance.now());
      if (pollTimes.length === 1) return { status: 202, json: { version: 2, stage: 'pending', retryAfterMs: 70 } };
      await held;
      return { json: final };
    }, { width, reducedMotion: width === 390 ? 'reduce' : 'no-preference' });
    const firstPoll = page.waitForResponse(reply => reply.url() === api + '/v1/generate/details' && reply.status() === 202);
    await search(page, 'idea', ideaText);
    const results = page.locator('#search-results');
    const cardNames = results.locator('article h3');
    const progress = results.getByRole('status').filter({ hasText: collectingNames });
    await progress.waitFor();
    assert.deepEqual(await cardNames.allTextContents(), ['Trailfin', 'Mapfern']);
    assert.equal(await results.getByRole('combobox').count(), 0);
    assert.doesNotMatch(await results.innerText(), /Some domains couldn’t be checked/);
    const previewRow = results.locator('.idea-list > li').first();
    const before = await previewRow.elementHandle();
    const position = await previewRow.evaluate(row => row.offsetTop);
    await firstPoll;
    await screenshot(page, 'initial-' + width, results);
    assert.equal(await previewRow.evaluate(row => row.offsetTop), position);
    assert.equal(await progress.isVisible(), true);
    const control = previewRow.getByRole('button', { name: /^Name checks for / });
    await control.focus();
    await page.evaluate(() => {
      const animate = Element.prototype.animate;
      document.documentElement.dataset.cardAnimations = '0';
      Element.prototype.animate = function (...args) {
        if (this.matches('.idea-list > li')) document.documentElement.dataset.cardAnimations++;
        return animate.apply(this, args);
      };
    });
    releaseFinal();
    await results.getByRole('heading', { name: 'Cedarink', exact: true }).waitFor();
    assert.deepEqual(await cardNames.allTextContents(), ['Cedarink', 'Mapfern', 'Driftpen', 'Paperclip', 'Trailfin', 'Mossfold']);
    assert.equal(await results.locator('.idea-progress').textContent(), '');
    assert.doesNotMatch(await results.innerText(), /Some domains couldn’t be checked/);
    assert.equal(await results.getByText('Name score 63/100', { exact: false }).count(), 1);
    assert.equal(await before.evaluate(row => row.contains(document.activeElement)), true);
    const animations = await page.evaluate(() => Number(document.documentElement.dataset.cardAnimations));
    if (width === 390) assert.equal(animations, 0);
    else assert.ok(animations >= 1 && animations <= 2, 'Only the two existing preview cards can animate');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await screenshot(page, 'final-' + width, results);
    await page.waitForLoadState('networkidle');
    assert.equal(calls.filter(call => call.path.startsWith('/v1/generate')).length, 3);
    assert.deepEqual(calls.filter(call => call.path === '/v1/check/details').map(call => call.query.get('id')).sort(),
      ['cedarink', 'driftpen', 'mapfern', 'mossfold', 'paperclip', 'trailfin']);
    assert.ok(pollTimes[1] - pollTimes[0] >= 65);
  });
}

test('a zero-name preview waits for the continuation before showing the empty state', async t => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  const { page } = await openPage(t, async call => {
    if (call.path === '/v1/generate') return { json: initialIdeas([]) };
    assert.equal(call.path, '/v1/generate/details');
    await held;
    return { json: { ...finalIdeas([]), complete: true } };
  });
  await search(page, 'idea', ideaText);
  await page.getByText(collectingNames, { exact: true }).waitFor();
  assert.equal(await page.getByText(/No available names confirmed/).count(), 0);
  release();
  await page.getByText(/No available names confirmed/).waitFor();
});

test('a failed continuation keeps the first cards and ends polling', async t => {
  const { page, calls } = await openShortlistPage(t, call => {
    if (call.path === '/v1/generate') return { json: initialIdeas([['Mapfern', 'mapfern.com']]) };
    assert.equal(call.path, '/v1/generate/details');
    return { status: 410, json: { error: 'expired' } };
  });
  await search(page, 'idea', ideaText);
  const results = page.locator('#search-results');
  await results.getByText('Couldn’t load more names.', { exact: true }).waitFor();
  assert.deepEqual(await results.locator('article h3').allTextContents(), ['Mapfern']);
  await results.getByText('Refine these ideas').click();
  assert.equal(await results.getByRole('combobox').count(), 3);
  await page.waitForLoadState('networkidle');
  assert.equal(calls.filter(call => call.path.startsWith('/v1/generate')).length, 2);
});

test('editing the idea cancels an in-flight continuation and ignores a late final list', async t => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  const { page } = await openShortlistPage(t, async call => {
    if (call.path === '/v1/generate') return { json: initialIdeas([['Mapfern', 'mapfern.com']]) };
    if (call.path === '/v1/check') return { json: bareReply('trailfin', { com: 'available' }) };
    assert.equal(call.path, '/v1/generate/details');
    await held;
    return { json: finalIdeas([['Cedarink', 'cedarink.com']]) };
  });
  const started = page.waitForRequest(request => request.url() === api + '/v1/generate/details');
  await search(page, 'idea', ideaText);
  await started;
  await search(page, 'name', 'Trailfin');
  await page.locator('.best-domain').getByText('trailfin.com', { exact: true }).waitFor();
  release();
  await page.waitForLoadState('networkidle');
  assert.equal(await page.getByRole('heading', { name: 'Cedarink', exact: true }).count(), 0);
});

test('editing the main field stops a pending second shortlist', async t => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  const { page } = await openShortlistPage(t, async call => {
    if (call.path === '/v1/generate') return { json: call.body.round === 2
      ? initialIdeas([['Trailfin', 'trailfin.com']]) : ideas([['Mapfern', 'mapfern.com']]) };
    assert.equal(call.path, '/v1/generate/details');
    await held;
    return { json: finalIdeas([['Cedarink', 'cedarink.com']]) };
  });
  await search(page, 'idea', ideaText);
  await page.getByText('Refine these ideas').click();
  await page.getByRole('combobox').first().selectOption('Mapfern');
  await page.getByRole('button', { name: 'Find more names' }).click();
  const results = page.locator('#search-results');
  await results.getByText(collectingNames, { exact: true }).waitFor();
  await page.getByRole('textbox', { name: 'Sniff out your .com.', exact: true }).fill('Cedar');
  assert.equal(await results.getByText(collectingNames, { exact: true }).count(), 0);
  release();
  await page.waitForLoadState('networkidle');
  assert.deepEqual(await results.locator('article h3').allTextContents(), ['Trailfin']);
});

for (const width of [390, 1440]) {
  test('idea search filters names and uses steering for the second round at ' + width + 'px', async t => {
    const { page, calls } = await openShortlistPage(t, call => {
      assert.equal(call.path, '/v1/generate');
      assert.equal(call.method, 'POST');
      return { json: ideas(call.body.round === 2 ? [['Flintmap', 'flintmap.com']] : [...shortlist].reverse()) };
    }, { width });
    await search(page, 'idea', ideaText);
    const results = page.locator('#search-results');
    const cards = results.getByRole('article');
    await cards.first().waitFor();
    assert.equal(await cards.count(), 3);
    const card = cards.first();
    assert.ok(await card.locator('.name-score').isVisible());
    assert.equal(await card.locator('.reason-list').isVisible(), false);
    assert.ok(await card.getByRole('link', { name: 'Share', exact: true }).isVisible());
    await card.getByText('Why this name?').click();
    const content = await card.innerText();
    for (const pattern of [/74\/100/, /Workable/, /mapfern.com/, /\$6\.25/, /\$16\.50/,
      /US trademarks not checked/]) assert.match(content, pattern);
    assert.equal(await card.locator('li').count(), 3);
    assert.equal(await card.getByRole('link', { name: 'Share', exact: true }).getAttribute('href'),
      receipt('Mapfern', 'mapfern.com'));
    assert.equal(calls[0].body.idea, ideaText);
    assert.doesNotMatch(await results.innerText(), /takenname|unverified/i);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await results.evaluate(el => el.scrollIntoView({ block: 'start' }));
    await screenshot(page, 'idea-' + width);

    await results.getByText('Refine these ideas').click();
    const boxes = results.getByRole('combobox');
    for (const [i, name] of ['Mapfern', 'Trailfin', 'Mossfold'].entries()) await boxes.nth(i).selectOption(name);
    await results.getByRole('button', { name: 'Find more names' }).click();
    await results.getByRole('heading', { name: 'Flintmap', exact: true }).waitFor();
    assert.deepEqual(calls.filter(call => call.path === '/v1/generate')[1].body, { method: 'site', idea: ideaText, round: 2, wanted: ['Mapfern', 'Trailfin'], avoid: ['Mossfold'] });
  });
}

for (const mode of ['personal']) {
  test(mode + ' field routes a full name to personal search', async t => {
    const { page } = await openPage(t, call => {
      if (call.path === '/v1/check') return { json: bareReply('alexsample', { me: 'available' }) };
      assert.equal(call.path, '/v1/personal');
      assert.equal(call.method, 'POST');
      assert.deepEqual(call.body, { fullName: 'Alex Sample' });
      assert.equal(call.query.size, 0);
      return { json: { results: [{ ...domainRow('alexsample.me'), bestPrice: price('alexsample.me') }], complete: true } };
    });
    await search(page, mode, 'Alex Sample');
    await page.getByText('alexsample.me', { exact: true }).waitFor();
    const book = page.getByRole('link', { name: /Buy .* at Gandi/ });
    assert.equal(await book.getAttribute('href'), domainRow('alexsample.me').prices[0].buyUrl);
    assert.equal(new URL(page.url()).search, '');
  });
}

test('a full name in the main field is checked as a name, never routed to personal search', async t => {
  const { page, calls } = await openPage(t, call => {
    assert.equal(call.path, '/v1/check');
    assert.equal(call.query.get('name'), 'Alex Sample');
    return { json: bareReply('alexsample', { com: 'available' }, 'Alex Sample') };
  });
  await search(page, 'name', 'Alex Sample');
  await page.locator('.best-domain').getByText('alexsample.com', { exact: true }).waitFor();
  assert.equal(calls.length, 1);
  assert.equal(await page.getByText('Check as a startup name').count(), 0);
});

test('details use manual links for unknowns and restrict platform destinations', async t => {
  const { page } = await openPage(t, call => {
    if (call.path === '/v1/check') return { json: checkReply(true) };
    assert.equal(call.path, '/v1/check/details');
    return { json: {
      complete: false, appStore: { status: 'unknown', matches: [] },
      trademarks: { us: { status: 'no_exact_match_found', marks: [], searchUrl: 'https://tmsearch.uspto.gov/' } },
      googlePlay: { status: 'check', link: 'https://play.google.com/store/search?q=mapfern' },
      handles: [
        { platform: 'GitHub', state: 'not-found', link: 'https://github.com/mapfern' },
        { platform: 'Instagram', state: 'check', link: 'https://social.example/mapfern' },
        { platform: 'YouTube', state: 'not-found', link: 'https://www.youtube.com/@mapfern' },
        { platform: 'Community', state: 'check', link: 'http://social.example/reader' },
        { platform: 'Reader', state: 'check', link: 'https://reader.example/profile?name=mapfern' }
      ]
    } };
  }, { apple: route => route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' } }) });
  await search(page, 'name', 'Mapfern');
  const panelToggle = page.getByRole('button', { name: /^Name checks for / }).first();
  await panelToggle.click();
  await page.getByRole('link', { name: /No profile found/ }).waitFor();
  const details = page.locator('.detail-checks');
  await page.getByText('US trademark: no exact live match found.').waitFor();
  assert.equal(new URL(await page.getByRole('link', { name: "App Store (iOS) · Couldn't check" }).getAttribute('href')).hostname,
    'apps.apple.com');
  assert.equal(await details.locator('a[href*="social.example"]').count(), 0);
  assert.equal(await details.locator('a[href="https://reader.example/profile?name=mapfern"]').count(), 0);
  assert.equal(await page.getByRole('link', { name: "Google Play (Android) · Couldn't check Google Play · Search Google Play" }).getAttribute('href'),
    'https://play.google.com/store/search?q=mapfern');
  assert.equal(new URL(await details.getByRole('link', { name: "LinkedIn · Couldn't check · Search LinkedIn" }).getAttribute('href')).searchParams.get('keywords'), 'mapfern');
  assert.doesNotMatch(await details.innerText(), /Google Play/);
  assert.match(await details.innerText(), /LinkedIn\s+Couldn't check/);
  assert.equal(await details.getByRole('link', { name: "Instagram · Couldn't check" }).getAttribute('href'),
    'https://www.instagram.com/mapfern');
});

test('EU trademarks fill in after a checking reply without rechecking other sources', async t => {
  const eu = { status: 'checking', marks: [] };
  const { page, calls } = await openPage(t, call => {
    if (call.path === '/v1/check') return { json: { ...checkReply(true), trademarks: { eu } } };
    assert.equal(call.path, '/v1/check/details');
    if (!call.query.has('eu')) {
      const details = profileChecks('mapfern');
      return { json: { ...details, trademarks: { ...details.trademarks, eu } } };
    }
    assert.equal(call.query.get('eu'), '1');
    return { json: { complete: true, trademarks: { eu: { status: 'exact_match_found', marks: [
      { mark: 'Mapfern', status: 'applied', url: 'https://euipo.europa.eu/eSearch/#details/trademarks/000123456' },
    ] } } } };
  });
  await search(page, 'name', 'Mapfern');
  await page.getByText('Still checking EU trademarks.').waitFor();
  const filing = page.getByRole('link', { name: 'Read the EU filing' });
  await filing.waitFor();
  assert.match(await filing.getAttribute('href'), /^https:\/\/euipo\.europa\.eu\//);
  await page.getByText('EU trademark application pending', { exact: false }).waitFor();
  await page.getByText('US trademark: no exact live match found.').waitFor();
  assert.deepEqual(calls.map(call => [call.path, call.query.get('eu')]), [
    ['/v1/check', null], ['/v1/check/details', null], ['/v1/check/details', '1'],
  ]);
  await screenshot(page, 'eu-trademark-390', page.locator('.best-domain'));
});

test('details show checked store and archive outcomes and every requested platform', async t => {
  const { page } = await openPage(t, call => {
    if (call.path === '/v1/check') return { json: checkReply(true) };
    const details = profileChecks('mapfern');
    details.googlePlay = { status: 'taken', link: 'https://play.google.com/store/search?q=mapfern', linkLabel: 'Search Google Play' };
    details.handles.push(
      { platform: 'LinkedIn', state: 'taken', seenYear: 2021, link: 'https://www.linkedin.com/company/mapfern' },
      { platform: 'Reddit', state: 'not-seen', linkLabel: 'Search Reddit', link: 'https://www.reddit.com/search/?q=mapfern&type=users' },
      { platform: 'Twitch', state: 'not-found', link: 'https://www.twitch.tv/mapfern' },
      { platform: 'Threads', state: 'taken', link: 'https://www.threads.com/@mapfern' }
    );
    return { json: details };
  });
  await search(page, 'name', 'Mapfern');
  await page.getByRole('link', { name: 'Google Play (Android) · Taken on Google Play · Search Google Play', exact: true }).waitFor();
  await page.getByRole('button', { name: /^Name checks for / }).first().click();
  const details = page.locator('.detail-checks');
  for (const label of ['LinkedIn · Found in 2021',
    'Reddit · No page found in public archives · Search Reddit', 'Twitch · No profile found', 'Threads · Taken',
    "Facebook · Couldn't check"]) {
    await details.getByRole('link', { name: label, exact: true }).waitFor();
  }
  assert.doesNotMatch(await details.innerText(), /Check yourself/i);
});

test('an invalid exact domain shows an input error before reaching the API', async t => {
  const { page, calls } = await openPage(t, () => ({ status: 400, json: { error: 'invalid-name' } }));
  await page.locator('#name').fill('bad..com');
  await page.locator('#name').press('Enter');
  await page.locator('#main-search [role="status"]').filter({ hasText: 'Enter a name or a domain' }).waitFor();
  assert.equal(await page.locator('#name').getAttribute('aria-invalid'), 'true');
  assert.equal(calls.length, 0);
  await page.locator('#name').fill('bücher.co.uk.');
  assert.equal(await page.locator('#name').getAttribute('aria-invalid'), null);
});

test('an unconfirmed or over-budget idea never becomes a bookable suggestion', async t => {
  const reply = ideas([['Mapfern', 'mapfern.com'], ['Trailfin', 'trailfin.com']]);
  reply.names[0].domains[0].evidence = null;
  for (const offer of reply.names[1].domain.prices) offer.threeYearUsd = 84;
  const { page } = await openPage(t, () => ({ json: reply }));
  await search(page, 'idea', ideaText);
  await page.getByText(/No available names confirmed/).waitFor();
  assert.equal(await page.locator('#search-results article').count(), 0);
});

test('single-offer API replies show the actual purchase and renewal prices on idea and personal searches', async t => {
  const { page } = await openShortlistPage(t, call => {
    if (call.path === '/v1/generate') {
      const reply = ideas([['Mapfern', 'mapfern.com']]);
      delete reply.names[0].domain.prices;
      reply.priceSnapshot = { checkedAt: '2026-11-24' };
      return { json: reply };
    }
    if (call.path === '/v1/check') return { json: { domains: [{ ...domainRow('alexsample.me'), prices: [domainRow('alexsample.me').prices[0]] }] } };
    const row = domainRow('alexsample.me');
    const { shop, buyUrl, firstPaymentUsd, renewalUsd, minimumYears, threeYearUsd, checkedAt } = row.prices[0];
    delete row.prices;
    return { json: { results: [{ ...row, bestPrice: { shop, buyUrl, firstPaymentUsd, renewalUsd,
      minimumYears, threeYearUsd, checkedAt } }], complete: true } };
  });
  for (const [mode, input] of [['idea', ideaText], ['personal', 'Alex Sample']]) {
    await search(page, mode, input);
    await page.getByRole('article').getByText('$14.00 first year', { exact: true }).waitFor();
    await page.getByRole('link', { name: /Buy .* at Gandi/ }).waitFor();
    await page.getByRole('article').getByText('Renewal $9.00/year').waitFor();
  }
});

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

test('the hint follows typing and one click switches name and idea before, during and after a search', async t => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  let checks = 0;
  const { page, calls } = await openShortlistPage(t, async call => {
    if (call.path === '/v1/check') {
      assert.equal(call.query.get('name'), 'my trip app');
      checks += 1;
      if (checks === 1) await held;
      return { json: bareReply('mytripapp', { com: 'available' }, 'my trip app') };
    }
    assert.equal(call.path, '/v1/generate');
    assert.deepEqual(call.body, { method: 'site', idea: 'my trip app' });
    return { json: ideas([['Railnest', 'railnest.com']]) };
  });
  const field = page.getByRole('textbox', { name: 'Sniff out your .com.', exact: true });
  const hint = page.locator('#search-hint-text');
  const toIdea = page.getByRole('button', { name: 'Search as an idea' });
  const toName = page.getByRole('button', { name: 'Search as a name' });
  const sniff = page.getByRole('button', { name: 'Check', exact: true });
  const results = page.locator('#search-results');
  await field.fill('Mapfern');
  assert.equal(await hint.textContent(), 'Name search');
  await field.fill('A trip planner for people who travel by train');
  assert.equal(await hint.textContent(), 'Name ideas');
  await field.fill('');
  assert.equal(await page.locator('.search-hint').isVisible(), false);
  assert.equal(await hint.textContent(), '');

  // Before a search, the switch only changes the route; typing resets it.
  await field.fill('my trip app');
  assert.equal(await hint.textContent(), 'Name search');
  await toIdea.click();
  assert.equal(await hint.textContent(), 'Name ideas');
  assert.equal(calls.length, 0);
  await field.fill('my trip app');
  assert.equal(await hint.textContent(), 'Name search');

  // During a name check, one click runs the idea search and the late name answer is dropped.
  await sniff.click();
  await page.getByText('Checking domains and prices…').waitFor();
  await toIdea.click();
  await results.getByRole('heading', { name: 'Railnest', exact: true }).waitFor();
  release();
  await page.waitForLoadState('networkidle');
  assert.equal(await results.locator('.best-domain').getByText('mytripapp.com', { exact: true }).count(), 0);
  assert.equal(await results.getByRole('heading', { name: 'my trip app', exact: true }).count(), 0);

  // A new submission on the same text keeps the chosen route.
  await sniff.click();
  await page.waitForFunction(() => document.querySelector('.hunt-submit').getAttribute('aria-disabled') === null);
  assert.equal(calls.filter(call => call.path === '/v1/generate').length, 2);

  // After an answer, one click runs the name check and replaces the shortlist.
  await toName.click();
  await results.locator('.best-domain').getByText('mytripapp.com', { exact: true }).waitFor();
  assert.equal(await results.getByRole('heading', { name: 'Railnest', exact: true }).count(), 0);
  assert.equal(checks, 2);
  await field.press('End');
  await field.press('s');
  assert.equal(await hint.textContent(), 'Name search');
});

test('the best domain shows only a server pick that matches a confirmed row and its registrar offer', async t => {
  const exact = checkReply();
  const tampered = [
    reply => { reply.choice.pick.firstPaymentUsd = 13; },
    reply => { reply.choice.pick.shop = 'Porkbun'; reply.choice.pick.buyUrl = null; },
    reply => { reply.choice.pick.domain = 'mapfern.dev'; reply.choice.pick.buyUrl = 'https://shop.gandi.net/en/domain/suggest?search=mapfern.dev'; },
    reply => { reply.domains[0].evidence = null; },
    reply => { reply.domains[0].priceShown = false; },
    reply => { reply.choice = null; delete reply.query; }
  ].map(change => { const reply = checkReply(); change(reply); return reply; });
  const replies = [exact, ...tampered];
  const { page } = await openPage(t, call => ({ json: replies.shift() }));
  await search(page, 'name', 'Mapfern');
  await page.locator('.best-domain').getByRole('link', { name: /Buy .* at Gandi/ }).waitFor();
  assert.match(await page.locator('.best-domain').innerText(), /Preferred ending at \$60\.00 or less over 3 years/);
  for (let i = 0; i < tampered.length; i++) {
    await search(page, 'name', 'Mapfern');
    await page.getByRole('heading', { name: 'Mapfern', exact: true }).waitFor();
    assert.equal(await page.locator('.best-domain').count(), 0, 'tampered pick ' + i);
  }
  assert.equal(replies.length, 0);
});

test('the best domain shows the full two-year payments inline', async t => {
  const ai = domainRow('mapfern.ai');
  ai.prices = [price(ai.domain, {
    shop: 'Cloudflare', minimumYears: 2, firstYearUsd: 65, firstPaymentUsd: 130, renewalUsd: 70,
    renewalPaymentUsd: 140, threeYearUsd: 270, renewalJump: false, needsCloudflareDns: true,
    buyUrl: 'https://www.cloudflare.com/domains/search/?q=mapfern.ai'
  })];
  const { page } = await openPage(t, () => ({ json: {
    ...checkReply(), query: { name: 'mapfern', ascii: 'mapfern', exactDomain: 'mapfern.ai' },
    domains: [ai], choice: choiceFor(ai, 'Cloudflare'), details: { id: null, status: 'unavailable' }
  } }));
  await search(page, 'name', 'mapfern.ai');
  const best = page.locator('.best-domain');
  await best.getByRole('link', { name: /Buy .* at Cloudflare/ }).waitFor();
  const text = await best.innerText();
  assert.match(text, /\$130\.00 for 2 years/);
  assert.match(text, /Renewal \$140\.00 for 2 years/);
  assert.equal(await best.locator('.action + .offer-condition').innerText(), 'Cloudflare requires its own DNS.');
  assert.equal(await best.locator('tbody').getByText(/DNS/).count(), 0);
  assert.doesNotMatch(await page.locator('#search-results').innerText(), /No endings could be verified/);
});

// Mapfern: .com, .io, .dev and .app confirmed taken; only .xyz and .tech can be booked.
function takenHandler({ generate, seed = 'Mapfern' } = {}) {
  return call => {
    if (call.path === '/v1/generate') {
      assert.deepEqual(call.body, { method: 'site', idea: 'names like ' + seed, wanted: [seed] });
      return generate ? generate(call) : { json: ideas([
        ['Mapfern', 'mapfern.si', 'available', 95], ['Getmapfern', 'getmapfern.com', 'available', 90],
        ['Takenfern', 'takenfern.com', 'taken', 99], ['Fernly', 'fernly.com', 'available', 61],
        ['Mapwise', 'mapwise.dev', 'available', 80], ['Fernpath', 'fernpath.app', 'available', 61],
        ['Mossmap', 'mossmap.com', 'available', 70], ['Trailfern', 'trailfern.me', 'available', 55],
        ['Fernhaus', 'fernhaus.xyz', 'available', 50], ['Mapcrest', 'mapcrest.com', 'available', 45],
        ['Unsure', 'unsure.com', 'unknown', 88]
      ]) };
    }
    assert.equal(call.path, '/v1/check');
    const name = call.query.get('name');
    if (name === 'Mapfern' || name === 'mapfern') return { json: bareReply('mapfern', { xyz: 'available', tech: 'available' }, 'Mapfern') };
    if (name === 'getmapfern') return { json: bareReply('getmapfern', { com: 'available' }) };
    if (name === 'trymapfern') return { json: bareReply('trymapfern') };
    if (name === 'mapfernhq') return { json: bareReply('mapfernhq', { dev: 'available' }) };
    if (name === 'mapfernapp') return { status: 503, json: { error: 'unavailable' } };
    assert.fail('Unexpected check ' + name);
  };
}

test('a taken name shows the idea preview while close variants are still being checked', async t => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  const prefix = ['Getmapfern', 'getmapfern.com', 'available', 90];
  const fernly = ['Fernly', 'fernly.com', 'available', 61];
  const fallback = takenHandler({ generate: () => ({ json: initialIdeas([fernly]) }) });
  const { page } = await openShortlistPage(t, async call => {
    if (call.path === '/v1/generate/details') {
      await held;
      return { json: finalIdeas([fernly, prefix, ['Mapwise', 'mapwise.dev', 'available', 80]]) };
    }
    if (call.path === '/v1/check' && call.query.get('name') === 'getmapfern') await held;
    return fallback(call);
  });
  await search(page, 'name', 'Mapfern');
  const recovery = page.getByRole('region', { name: 'Similar names' });
  await recovery.getByText(collectingNames, { exact: true }).waitFor();
  assert.deepEqual(await recovery.locator('article h3').allTextContents(), ['Fernly']);
  release();
  await recovery.getByRole('heading', { name: 'Mapwise', exact: true }).waitFor();
  assert.deepEqual(await recovery.locator('article h3').allTextContents(),
    ['getmapfern', 'mapfernhq', 'Mapwise', 'Fernly']);
  assert.equal(await recovery.locator(':scope > [role=status]').textContent(), '');
});

for (const width of [390, 1440]) {
  test('a taken name brings back similar available names without another click at ' + width + 'px', async t => {
    const { page, calls } = await openShortlistPage(t, call => takenHandler()(call), { width });
    await search(page, 'name', 'Mapfern');
    const results = page.locator('#search-results');
    const recovery = results.getByRole('region', { name: 'Similar names' });
    await recovery.getByRole('heading', { name: 'Similar names', exact: true }).waitFor();
    await recovery.getByRole('heading', { name: 'Fernhaus', exact: true }).waitFor();
    await page.waitForLoadState('networkidle');
    await results.locator('.best-domain').getByText('mapfern.xyz', { exact: true }).waitFor();
    assert.deepEqual(await recovery.locator('article h3').allTextContents(),
      ['getmapfern', 'mapfernhq', 'Mapwise', 'Mossmap', 'Fernly', 'Fernpath', 'Trailfern', 'Fernhaus']);
    assert.equal(await recovery.getByRole('link', { name: /Buy .* at Gandi/ }).count(), 8);
    assert.equal(await recovery.getByText('getmapfern.com', { exact: true }).count(), 1);
    assert.equal(await recovery.locator(':scope > [role=status]').textContent(), '');
    const owner = results.locator(':scope > .wrap > article').getByRole('link', { name: 'ask your agent to draft an offer' });
    assert.equal(await owner.getAttribute('href'), '#install');
    // The ending rows stay, including the low-tier endings that can be booked.
    await results.locator('.ending-list').getByText('mapfern.tech', { exact: true }).waitFor();
    assert.equal(await results.locator(':scope article[aria-label="mapfern"] .ending-list').getByRole('link', { name: /^Buy / }).count(), 2);
    const checked = calls.filter(call => call.path === '/v1/check').map(call => call.query.get('name'));
    assert.deepEqual(checked.map(name => name.toLowerCase()).sort(),
      ['mapfern', 'getmapfern', 'mapfernapp', 'mapfernhq', 'trymapfern', 'mapwise', 'mossmap', 'fernly', 'fernpath', 'trailfern', 'fernhaus'].sort());
    await recovery.getByRole('button', { name: 'Name checks for mapwise.dev' }).click();
    await recovery.locator('a[href="https://www.instagram.com/mapwise"]').waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await recovery.evaluate(el => el.scrollIntoView({ block: 'start' }));
    await screenshot(page, 'taken-' + width);
  });
}

test('an unknown leading ending keeps the plain result instead of the taken fallback', async t => {
  const { page, calls } = await openPage(t, () => ({
    json: bareReply('mapfern', { io: 'unknown', xyz: 'available' }, 'Mapfern')
  }));
  await search(page, 'name', 'Mapfern');
  await page.locator('.best-domain').getByText('mapfern.xyz', { exact: true }).waitFor();
  await page.waitForLoadState('networkidle');
  assert.equal(await page.getByText('Similar names').count(), 0);
  assert.equal(calls.length, 1);
});

test('taken hyphenated international names get four variants without added separators', async t => {
  const name = 'Blå-Furu';
  const ascii = new URL('https://' + name + '.com').hostname.split('.')[0];
  const { page, calls } = await openPage(t, call => {
    if (call.path === '/v1/generate') {
      assert.deepEqual(call.body, { method: 'site', idea: 'names like ' + name, wanted: [name] });
      return { json: ideas([]) };
    }
    const label = call.query.get('name');
    if (label === name) return { json: bareReply(ascii, {}, name) };
    const variant = new URL('https://' + label + '.com').hostname.split('.')[0];
    return { json: bareReply(variant, { com: 'available' }, label) };
  });
  await search(page, 'name', name);
  const recovery = page.getByRole('region', { name: 'Similar names' });
  await recovery.locator('article').nth(3).waitFor();
  assert.deepEqual(calls.filter(call => call.path === '/v1/check').map(call => call.query.get('name')).sort(),
    [name, 'getblåfuru', 'tryblåfuru', 'blåfuruhq', 'blåfuruapp'].sort());
});

test('a taken exact domain leads with watch and offer actions, then normal alternative cards', async t => {
  const { page, calls } = await openPage(t, call => {
    if (call.path === '/v1/check/details') return { json: profileChecks('mapfern') };
    if (call.query.get('name') === 'mapfern.ai') return { json: exactReply('mapfern.ai', 'taken') };
    assert.equal(call.query.get('name'), 'mapfern');
    return { json: { ...bareReply('mapfern', { ai: 'available', dev: 'available', so: 'available' }),
      details: detailToken('mapfern') } };
  });
  await search(page, 'name', 'mapfern.ai');
  const results = page.locator('#search-results');
  await results.getByRole('heading', { name: 'mapfern.ai is taken.' }).waitFor();
  const watch = results.getByRole('link', { name: 'Watch mapfern.ai' });
  assert.equal(await watch.innerText(), 'Watch it');
  assert.equal(await results.locator('header').getByRole('link', { name: 'ask your agent to draft an offer' }).getAttribute('href'), '#install');
  assert.equal(await watch.getAttribute('href'), '/watch/?domain=mapfern.ai');
  await results.getByRole('heading', { name: 'Available instead' }).waitFor();
  assert.equal(await results.locator('.taken-list').getByText('.ai', { exact: true }).count(), 0);
  assert.deepEqual(await results.locator('.domain-title').allTextContents(), ['mapfern.dev', 'mapfern.so']);
  assert.equal(await results.locator('.best-domain .domain-title').innerText(), 'mapfern.dev');
  assert.equal(await results.locator('.offer-row .shop-table').count(), 2);
  await results.getByRole('button', { name: 'Name checks for mapfern.so' }).click();
  await results.getByText('US trademark: no exact live match found.').waitFor();
  assert.equal(calls.length, 3);
});

const saleListing = {
  listing_url: 'https://listings.example/mapfern.com', venue: 'own site',
  kind: 'fixed', price: 2990, currency: 'USD', checked_at: checkedAt
};

for (const [kind, fields, expected] of [
  ['fixed', {}, 'For sale on its own site · $2,990'],
  ['offer', { venue: 'Example Market', price: null, currency: null }, 'For sale on Example Market · Open to offers'],
  ['minimum', { venue: 'Example Market', price: 1200.5, currency: 'EUR' }, 'For sale on Example Market · Offers from €1,200.50'],
  ['minimum without an amount', { kind: 'minimum', price: null, currency: null }, 'For sale on its own site · Minimum offer required']
]) {
  test('a taken exact domain shows its ' + kind + ' sale terms', async t => {
    const reply = exactReply('mapfern.com', 'taken');
    reply.domains[0].sale = { ...saleListing, kind, ...fields };
    const { page } = await openPage(t, call => ({
      json: call.query.get('name') === 'mapfern.com' ? reply : bareReply('mapfern', { dev: 'available' })
    }));
    await search(page, 'name', 'mapfern.com');
    const header = page.locator('#search-results .results-head');
    await header.getByText(expected, { exact: true }).waitFor();
    const listing = header.getByRole('link', { name: 'See listing' });
    assert.equal(await listing.getAttribute('href'), saleListing.listing_url);
    assert.equal(await listing.getAttribute('target'), '_blank');
    assert.equal(await listing.getAttribute('rel'), 'noopener');
    const checked = header.locator('time');
    assert.equal(await checked.innerText(), 'Checked Nov 25, 2026');
    assert.equal(await checked.getAttribute('datetime'), '2026-11-25');
  });
}

test('a taken exact domain without a sale shows only its original actions after a listed result', async t => {
  const listed = exactReply('mapfern.com', 'taken');
  listed.domains[0].sale = saleListing;
  const bare = bareReply('mapfern', { dev: 'available' });
  bare.domains[0].sale = saleListing;
  const { page } = await openPage(t, call => {
    const name = call.query.get('name');
    if (name === 'mapfern.com') return { json: listed };
    if (name === 'mapfern.ai') return { json: exactReply('mapfern.ai', 'taken') };
    return { json: bare };
  });
  const header = page.locator('#search-results .results-head');
  await search(page, 'name', 'mapfern.com');
  await header.getByText('For sale on its own site · $2,990', { exact: true }).waitFor();
  await search(page, 'name', 'mapfern.ai');
  await header.getByRole('heading', { name: 'mapfern.ai is taken.' }).waitFor();
  assert.equal((await header.innerText()).replace(/\s+/g, ' '),
    "mapfern.ai is taken. Watch it. We email you the day it's available. Or ask your agent to draft an offer.");
});

test('when all checked endings are taken, Find new names runs an idea search for the same word', async t => {
  const { page, calls } = await openShortlistPage(t, call => {
    if (call.path === '/v1/generate') {
      assert.equal(call.body.idea, 'names like mapfern');
      return { json: ideas([['Fernpath', 'fernpath.dev', 'available', 80]]) };
    }
    if (call.query.get('name') === 'mapfern.org') return { json: exactReply('mapfern.org', 'taken') };
    assert.equal(call.query.get('name'), 'mapfern');
    return { json: bareReply('mapfern') };
  });
  await search(page, 'name', 'mapfern.org');
  await page.getByText(/^All checked endings are taken\./).waitFor();
  assert.equal(calls.length, 2);
  await page.getByRole('button', { name: 'Find new names' }).click();
  await page.locator('.domain-title').getByText('fernpath.dev').waitFor();
  assert.equal(await page.locator('#search-hint-text').innerText(), 'Name ideas');
});

test('failed close-name lookups say so and never hide the ending rows', async t => {
  const { page } = await openPage(t, call => {
    if (call.path === '/v1/check' && call.query.get('name') === 'Mapfern') {
      return { json: bareReply('mapfern', { xyz: 'available' }, 'Mapfern') };
    }
    return { status: 429, json: { error: 'rate-limited', retryAfterSeconds: 60 } };
  });
  await search(page, 'name', 'Mapfern');
  const recovery = page.getByRole('region', { name: 'Similar names' });
  await recovery.getByText(breather, { exact: true }).waitFor();
  assert.equal(await recovery.locator('article').count(), 0);
  await page.locator('.best-domain').getByText('mapfern.xyz', { exact: true }).waitFor();
});

test('editing a taken name aborts its close-name lookups before the next search', async t => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  t.after(() => release());
  let generating;
  const started = new Promise(resolve => { generating = resolve; });
  const { page } = await openPage(t, async call => {
    if (call.path === '/v1/check' && call.query.get('name') === 'Trailfin') {
      return { json: bareReply('trailfin', { com: 'available' }, 'Trailfin') };
    }
    if (call.path === '/v1/generate') {
      generating();
      await held;
    }
    return takenHandler()(call);
  });
  await search(page, 'name', 'Mapfern');
  await started;
  const results = page.locator('#search-results');
  await page.getByRole('textbox', { name: 'Sniff out your .com.' }).fill('Trail');
  await results.waitFor({ state: 'hidden' });
  await search(page, 'name', 'Trailfin');
  await results.locator('.best-domain').getByText('trailfin.com', { exact: true }).waitFor();
  release();
  await page.waitForLoadState('networkidle');
  assert.equal(await results.getByText('Similar names').count(), 0);
  assert.equal(await results.getByRole('heading', { name: 'Mapwise', exact: true }).count(), 0);
});

for (const width of [390, 1440]) {
  test('mixed result puts available domains first and loads name checks at ' + width + 'px', async t => {
    let release;
    const held = new Promise(resolve => { release = resolve; });
    t.after(release);
    const { page, calls } = await openPage(t, async call => {
      if (call.path === '/v1/check') {
        const reply = checkReply(true);
        reply.domains = ['net', 'xyz', 'com', 'app', 'io', 'dev'].map((ending, i) =>
          domainRow('mapfern.' + ending, ['taken', 'unknown', 'available', 'taken', 'available', 'available'][i]));
        reply.choice = choiceFor(reply.domains.at(-1));
        return { json: reply };
      }
      assert.equal(call.path, '/v1/check/details');
      await held;
      return { json: profileChecks('mapfern') };
    }, { width });
    await search(page, 'name', 'Mapfern');
    const results = page.locator('#search-results');
    const best = results.locator('.best-domain');
    await best.getByText('mapfern.dev', { exact: true }).waitFor();
    await page.waitForFunction(() => {
      const top = document.querySelector('.offer-row').getBoundingClientRect();
      return top.top < innerHeight && top.bottom > 0;
    });
    const details = results.locator('.detail-checks');
    assert.equal(await details.isVisible(), false);
    await best.getByRole('button', { name: /^Name checks for / }).click();
    await details.getByRole('status').filter({ hasText: /check|load/i }).waitFor();
    assert.equal(await results.getByText('mapfern.xyz', { exact: true }).count(), 0);
    const taken = results.locator('.taken-group');
    assert.deepEqual(await taken.locator('a[href^="/watch/"]').evaluateAll(nodes =>
      nodes.map(node => new URL(node.href).searchParams.get('domain')).sort()), ['mapfern.app', 'mapfern.net']);
    assert.equal(await page.locator('#real-search').isVisible(), false);
    const order = await results.locator('.domain-title').allTextContents();
    assert.deepEqual(order.slice(0, 3), ['mapfern.dev', 'mapfern.com', 'mapfern.io']);
    assert.match(await taken.innerText(), /draft an offer/);
    assert.ok(await taken.locator('a[href="#install"]').isVisible());
    release();
    await details.getByRole('link', { name: /No profile found/ }).waitFor();
    assert.equal(await details.locator('a[href*="social.example"]').count(), 0);
    assert.equal(await details.locator('a[href*="github.com"]').count(), 0);
    assert.deepEqual(await details.locator('.check-line b').allTextContents(),
      ['LinkedIn', 'X', 'Instagram', 'Threads', 'TikTok', 'YouTube', 'Facebook', 'Twitch', 'Reddit']);
    assert.ok(await details.evaluate(box => box.previousElementSibling.matches('.taken-group')));
    assert.equal(await details.locator('a[href="https://www.instagram.com/mapfern"]').count(), 1);
    assert.match(await details.innerText(), /No profile found/i);
    assert.doesNotMatch(await details.innerText(), /\bfree\b|\bavailable\b/i);
    assert.equal(calls.filter(call => call.path === '/v1/check/details').length, 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await screenshot(page, 'mixed-' + width, results);
    if (width === 390) {
      await screenshot(page, 'handle-checks-390', details);
      await page.setViewportSize({ width: 320, height: 700 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
  });

  test('generator checks each available name once at ' + width + 'px', async t => {
    const names = ['Mapfern', 'Trailfin', 'Mossfold', 'Cedarink', 'Fernpath'];
    const { page, calls } = await openPage(t, call => {
      if (call.path === '/v1/generate') {
        const reply = ideas(names.map((name, i) => [name, name.toLowerCase() + '.com', 'available', 85 - i]));
        for (const item of reply.names) {
          const stem = item.name.toLowerCase();
          item.score.reasons = ['.com is available.', 'One obvious spelling.'];
          item.domains.unshift(domainRow(stem + '.app', 'taken'), domainRow(stem + '.xyz', 'unknown'), domainRow(stem + '.dev'));
        }
        return { json: reply };
      }
      if (call.path === '/v1/check') {
        assert.equal(call.query.get('play'), 'cache');
        const stem = call.query.get('name').toLowerCase();
        return { json: { ...bareReply(stem, { com: 'available', dev: 'available', xyz: 'unknown' }), details: detailToken(stem) } };
      }
      assert.equal(call.path, '/v1/check/details');
      return { json: profileChecks(call.query.get('id')) };
    }, { width });
    await search(page, 'idea', ideaText);
    const results = page.locator('#search-results');
    const cards = results.locator('.idea-list article');
    for (let i = 0; i < 5; i++) {
      const card = cards.nth(i);
      const stem = names[i].toLowerCase();
      const toggle = card.getByRole('button', { name: 'Name checks for ' + stem + '.com' });
      if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
      await card.getByRole('link', { name: /No profile found/ }).waitFor();
      assert.match(await card.innerText(), new RegExp(stem + '\\.dev|\\.dev\\b'));
      assert.doesNotMatch(await card.innerText(), /\.xyz\b/);
    }
    const queried = () => calls.filter(call => call.path === '/v1/check/details').map(call => call.query.get('id'));
    assert.deepEqual(queried().sort(), names.map(name => name.toLowerCase()).sort());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await screenshot(page, 'generator-' + width, results);
    if (width === 390) {
      await page.setViewportSize({ width: 320, height: 700 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await cards.nth(4).getByRole('link', { name: /No profile found/ }).waitFor();
    assert.equal(queried().length, 5);
  });
}

test('available domains stay in the order returned by the API', async t => {
  const domains = ['dev', 'com', 'io'].map(ending => domainRow('mapfern.' + ending));
  const { page } = await openPage(t, () => ({ json: { domains, choice: choiceFor(domains[0]) } }));
  await search(page, 'name', 'Mapfern');
  await page.locator('.best-domain').waitFor();
  assert.deepEqual(await page.locator('#search-results .domain-title').allTextContents(), ['mapfern.dev', 'mapfern.com', 'mapfern.io']);
  assert.equal(await page.locator('.taken-group').isVisible(), false);
});

test('all taken endings have watch links and no checkout', async t => {
  const domains = ['com', 'dev', 'app'].map(ending => domainRow('mapfern.' + ending, 'taken'));
  const { page } = await openPage(t, () => ({ json: { domains, choice: null } }));
  await search(page, 'name', 'Mapfern');
  const taken = page.locator('article');
  await taken.locator('.taken-list b').waitFor();
  assert.deepEqual(await taken.locator('a[href^="/watch/"]').evaluateAll(links =>
    links.map(link => new URL(link.href).searchParams.get('domain')).sort()), domains.map(row => row.domain).sort());
  assert.equal(await page.getByRole('link', { name: /^Buy / }).count(), 0);
});

test('rate-limited name checks can be retried without rechecking domains', async t => {
  let attempts = 0;
  const { page, calls } = await openPage(t, call => {
    if (call.path === '/v1/check') return { json: checkReply(true) };
    assert.equal(call.path, '/v1/check/details');
    return ++attempts === 1 ? { status: 429, json: { error: 'rate-limited' } } : { json: profileChecks('mapfern') };
  });
  await search(page, 'name', 'Mapfern');
  const details = page.locator('.detail-checks');
  await page.getByRole('button', { name: /^Name checks for / }).first().click();
  await details.getByText(breather, { exact: true }).waitFor();
  assert.ok(await page.locator('.best-domain a.action').isVisible());
  await details.getByRole('button', { name: /retry/i }).click();
  await details.getByRole('link', { name: /No profile found/ }).waitFor();
  assert.deepEqual(calls.map(call => call.path), ['/v1/check', '/v1/check/details', '/v1/check/details']);
});

test('a late handle response cannot attach itself to the next name', async t => {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  t.after(release);
  const { page } = await openPage(t, async call => {
    if (call.path === '/v1/check') {
      const name = call.query.get('name').toLowerCase();
      return { json: { ...bareReply(name, { com: 'available' }), details: detailToken(name) } };
    }
    const name = call.query.get('id');
    if (name === 'mapfern') await held;
    return { json: profileChecks(name) };
  });
  const started = page.waitForRequest(req => req.url() === api + '/v1/check/details?id=mapfern');
  await search(page, 'name', 'Mapfern');
  await started;
  await search(page, 'name', 'Trailfin');
  await page.getByRole('button', { name: 'Name checks for trailfin.com' }).click();
  const details = page.locator('.detail-checks');
  await details.locator('a[href="https://www.instagram.com/trailfin"]').waitFor();
  release();
  await page.waitForLoadState('networkidle');
  assert.equal(await details.locator('a[href="https://www.instagram.com/mapfern"]').count(), 0);
  assert.ok(await page.locator('.best-domain').getByText('trailfin.com', { exact: true }).isVisible());
});

test('an all-taken name ignores a details token even when the API supplies one', async t => {
  const { page, calls } = await openPage(t, call => ({
    json: call.path === '/v1/check' ? {
      domains: [domainRow('mapfern.io', 'taken')], details: detailToken('mapfern')
    } : profileChecks('mapfern')
  }));
  await page.locator('#name').fill('mapfern.io');
  await page.locator('#name').press('Enter');
  await page.getByRole('link', { name: 'Watch mapfern.io' }).waitFor();
  await page.waitForLoadState('networkidle');
  assert.deepEqual(calls.map(call => [call.path, call.query.get('name')]), [
    ['/v1/check', 'mapfern.io'], ['/v1/check', 'mapfern']
  ]);
  assert.equal(await page.locator('.detail-checks').count(), 0);
});

test('a suggested name uses the refreshed domain variations before loading its apps and handles', async t => {
  const { page, calls } = await openPage(t, call => {
    if (call.path === '/v1/generate') return { json: ideas([['Mapfern', 'mapfern.dev'], ['Trailfin', 'trailfin.io']]) };
    if (call.path === '/v1/check/details') return { json: profileChecks(call.query.get('id')) };
    const name = call.query.get('name').toLowerCase();
    return { json: { ...bareReply(name, name === 'mapfern' ? { dev: 'available', app: 'available' } : {}),
      details: detailToken(name) } };
  });
  await search(page, 'idea', ideaText);
  await page.waitForLoadState('networkidle');
  const open = page.locator('article[aria-label="Mapfern"]');
  assert.deepEqual((await open.locator('.taken-list > a').allTextContents()).slice(0, 3), ['.com', '.ai', '.io']);
  assert.equal(await open.getByRole('link', { name: 'Buy mapfern.app at Gandi' }).count(), 1);
  const taken = page.locator('article[aria-label="Trailfin"]');
  assert.equal(await taken.locator('.detail-checks, .offer-row').count(), 0);
  assert.deepEqual(calls.filter(call => call.path === '/v1/check/details').map(call => call.query.get('id')), ['mapfern']);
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

for (const reducedMotion of ['reduce', 'no-preference']) {
  test('first answer fits the phone and announces the outcome with motion ' + reducedMotion, async t => {
    const reply = checkReply();
    reply.domains = ['com', 'io', 'ai', 'dev', 'net'].map(ending => domainRow('mapfern.' + ending));
    reply.domains[2].eligibility = { need: 'Local registration required.' };
    reply.domains[4].eligibility = {};
    reply.domains[3].prices.forEach(offer => { offer.checkedAt = '2026-11-24'; });
    const { page } = await openPage(t, () => ({ json: reply }), { reducedMotion });
    await page.locator('#name').fill('Mapfern');
    if (reducedMotion === 'reduce') await page.locator('#name').press('Enter');
    else await page.locator('.hunt-submit').first().click();
    await page.locator('.best-domain a.action').waitFor();
    await page.waitForFunction(() => {
      const rect = document.querySelector('.best-domain').getBoundingClientRect();
      return rect.top >= 0 && rect.bottom <= innerHeight;
    });
    assert.equal(await page.locator('.results-head h2').evaluate(node => node === document.activeElement), true);
    assert.match(await page.locator('#result-announcement').textContent(), /mapfern.com.*available/i);
    assert.match(await page.locator('.offer-row').filter({ hasText: 'mapfern.ai' }).innerText(), /Local registration required/);
    const restricted = page.locator('.offer-row').filter({ hasText: 'mapfern.net' });
    assert.equal(await restricted.getByRole('link', { name: /^Buy / }).count(), 0);
    assert.match(await restricted.innerText(), /Check who can buy this domain/);
    assert.equal(await page.locator('.quote-caption').count(), 1);
    assert.match(await page.locator('.quote-caption').innerText(), /Nov 24, 2026 and Nov 25, 2026/);
  });
}

test('a taken exact domain lands with its watch link and a failed retry keeps the field in view', async t => {
  const domain = 'mapfern.org';
  const responses = [{ json: { domains: [domainRow(domain, 'taken')] } }, { status: 503, json: {} }, { status: 503, json: {} }];
  const { page } = await openPage(t, () => responses.shift(), { reducedMotion: 'reduce' });
  const field = page.locator('#name');
  await field.fill(domain);
  await field.press('Enter');
  const watch = page.getByRole('link', { name: 'Watch ' + domain });
  await watch.waitFor();
  assert.equal(await watch.innerText(), 'Watch it');
  await page.getByText('Couldn’t check other endings.', { exact: true }).waitFor();
  const inView = node => {
    const rect = node.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight;
  };
  assert.ok(await watch.evaluate(inView));
  assert.match(await page.locator('#result-announcement').innerText(), /mapfern.org: Taken/);
  await field.press('Enter');
  const error = page.getByRole('status').filter({ hasText: 'Couldn’t finish the search.' });
  await error.waitFor();
  assert.equal(await field.inputValue(), domain);
  assert.ok(await field.evaluate(node => node === document.activeElement));
  for (const node of [field, page.getByRole('button', { name: 'Check' }), error]) {
    assert.ok(await node.evaluate(inView));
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

for (const width of [390, 1440]) {
  test('domain cards put the pick, apps and exact US filing before shop comparisons at ' + width, async t => {
    const reply = checkReply(true);
    const row = reply.domains[0];
    row.prices[1].threeYearUsd = 12;
    row.prices[1].renewalUsd = 5;
    row.prices.push(price(row.domain, { shop: 'Dynadot', threeYearUsd: 60, renewalUsd: 27,
      buyUrl: 'https://www.dynadot.com/domain/search?domain=' + row.domain }),
      price(row.domain, { shop: 'Cloudflare', threeYearUsd: 50, needsCloudflareDns: true,
        buyUrl: 'https://www.cloudflare.com/domains/search/?q=' + row.domain }));
    const other = domainRow('mapfern.io');
    other.prices[0].buyUrl = 'https://www.gandi.net/en-US/domain/tld/io';
    other.prices[1].buyUrl = 'https://porkbun.com/checkout/search?q=' + other.domain;
    other.prices[1].threeYearUsd = 14;
    other.prices[1].renewalUsd = 6;
    other.prices.push(price(other.domain, { shop: 'Namecheap', threeYearUsd: 78,
      buyUrl: 'https://www.namecheap.com/domains/registration/results/?domain=' + other.domain }));
    reply.domains.unshift(other);
    const details = profileChecks('mapfern');
    details.appStore = { status: 'no_match_found', matches: [] };
    details.googlePlay = { status: 'taken', link: 'https://play.google.com/store/search?q=mapfern' };
    details.trademarks.us = { status: 'exact_match_found', marks: [
      { mark: 'MAPFERN', owner: 'Example Company', url: 'https://tsdr.uspto.gov/#caseNumber=12345678' }
    ] };
    const late = width === 390;
    for (const key of ['appStore', 'googlePlay', 'trademarks']) {
      reply[key] = late ? key === 'trademarks' ? { us: { status: 'pending' } } : { status: 'pending' } : details[key];
    }
    let release;
    const held = new Promise(resolve => { release = resolve; });
    t.after(release);
    const { page } = await openPage(t, async call => {
      if (call.path === '/v1/check') return { json: reply };
      await held;
      return { json: late ? details : { ...details, appStore: { status: 'unknown' }, googlePlay: { status: 'unknown' },
        trademarks: { us: { status: 'unknown' } } } };
    }, { width });
    await search(page, 'name', 'Mapfern');
    const results = page.locator('#result-pages');
    const toggles = results.getByRole('button', { name: /^Name checks for / });
    await toggles.first().waitFor();
    assert.equal(await results.getByRole('link', { name: /^Buy / }).count(), 2);
    const filing = results.getByRole('link', { name: /filing/i });
    if (late) {
      await results.getByText('Trademark check still running.').waitFor();
      assert.equal(await results.getByText('Still checking', { exact: true }).count(), 2);
    } else {
      await filing.waitFor();
      await results.getByText('Search aid, not legal advice.').waitFor();
    }
    release();
    await filing.waitFor();
    assert.match(await results.innerText(), /Example Company/);
    assert.match(await filing.getAttribute('href'), /^https:\/\/tsdr\.uspto\.gov\//);
    const buy = results.getByRole('link', { name: 'Buy mapfern.com at Gandi' });
    assert.ok(await buy.evaluate(node => Boolean(document.querySelector('.trademark-warning').compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)));
    assert.deepEqual(await results.locator('.domain-title').allTextContents(), ['mapfern.com', 'mapfern.io']);
    const card = results.locator('.best-domain');
    assert.match(await card.innerText(), /Hound’s pick.*App Store \(iOS\).*No matching app found.*Google Play \(Android\).*Taken.*Example Company.*Buy at Gandi/s);
    assert.equal(await buy.innerText(), 'Buy at Gandi');
    await screenshot(page, 'trademark-order-' + width, card);
    assert.match(await card.locator('.three-year').innerText(), /\$32\.00 over 3 years at Gandi/);
    assert.deepEqual(await card.locator('tbody th .shop-name').allTextContents(), ['Porkbun', 'Gandi', 'Spaceship', 'Cloudflare', 'Dynadot']);
    assert.match(await card.locator('tbody tr').first().innerText(), /Cheapest.*Price only/s);
    assert.equal(await card.locator('tbody tr:visible').count(), 3);
    await card.getByRole('button', { name: '+2 more shops' }).click();
    assert.equal(await card.locator('tbody tr:visible').count(), 5);
    await card.getByRole('button', { name: 'Show fewer shops' }).click();
    assert.equal(await card.locator('tbody tr:visible').count(), 3);
    assert.equal(await card.locator('.renewal-warning').count(), 0);
    assert.equal(await card.getByText(/DNS/).count(), 0);
    const otherCard = results.locator('[data-domain="mapfern.io"]');
    assert.equal(await otherCard.locator('.action').getAttribute('href'), other.prices[1].buyUrl);
    await otherCard.getByRole('button', { name: '+1 more shop', exact: true }).click();
    for (const quote of other.prices) {
      assert.equal(await otherCard.getByRole('link', { name: quote.shop, exact: true }).getAttribute('href'), quote.buyUrl);
    }
    assert.equal(await otherCard.getByText('Price only').count(), 0);
    assert.equal(await otherCard.locator('.renewal-warning').count(), 0, 'exactly 3x needs no warning');
    const panel = results.locator('.detail-checks');
    assert.equal(await panel.isVisible(), false);
    assert.equal(await toggles.first().getAttribute('aria-expanded'), 'false');
    await toggles.first().click();
    assert.ok((await panel.boundingBox()).y >= (await card.boundingBox()).y + (await card.boundingBox()).height - 1);
    assert.equal(await toggles.first().getAttribute('aria-expanded'), 'true');
    await toggles.nth(1).click();
    assert.equal(await toggles.first().getAttribute('aria-expanded'), 'false');
    assert.equal(await toggles.nth(1).getAttribute('aria-expanded'), 'true');
    await toggles.nth(1).click();
    assert.equal(await results.locator('.detail-checks:visible').count(), 0);
    assert.equal((await results.innerText()).match(/USD before tax/g).length, 1);
    assert.match(await results.innerText(), /1 ending couldn’t be checked/);
  });
}

test('a renewal jump names only the shop linked by Buy', async t => {
  const reply = checkReply();
  const row = reply.domains[0];
  row.prices[1].renewalUsd = 7;
  row.prices[1].threeYearUsd = 16;
  row.prices[1].buyUrl = 'https://porkbun.com/checkout/search?q=' + row.domain;
  const { page } = await openPage(t, () => ({ json: reply }));
  await search(page, 'name', 'Mapfern');
  const card = page.locator('.best-domain');
  await card.getByRole('link', { name: 'Buy mapfern.com at Porkbun' }).waitFor();
  assert.equal(await card.locator('.renewal-warning').innerText(), 'Renewal at Porkbun costs more than 3 times the first year.');
});

test('one to six domains keep the shared checks below every card', async t => {
  const endings = ['com', 'dev', 'net', 'app', 'io', 'co'];
  let count = 1;
  const { page } = await openPage(t, () => ({ json: {
    ...checkReply(), domains: endings.slice(0, count).map(ending => domainRow('mapfern.' + ending))
  } }), { width: 1440 });
  for (; count <= endings.length; count++) {
    await search(page, 'name', 'Mapfern');
    const cards = page.locator('.ending-list .offer-row');
    await cards.nth(count - 1).waitFor();
    await cards.first().getByRole('button', { name: /^Name checks for / }).click();
    const { bounds, panelTop } = await cards.evaluateAll(nodes => ({
      bounds: nodes.map(node => node.getBoundingClientRect().toJSON()),
      panelTop: document.querySelector('.detail-checks').getBoundingClientRect().top
    }));
    const columns = count === 4 ? 2 : Math.min(count, 3);
    assert.equal(bounds.filter(rect => rect.top === bounds[0].top).length, columns);
    assert.ok(panelTop >= Math.max(...bounds.map(rect => rect.bottom)) - 1);
  }
});

test('Name ideas opens the website generator and explains when the free generator is unavailable', async t => {
  const { page, calls } = await openShortlistPage(t, call => {
    assert.equal(call.path, '/v1/generate');
    return { json: { ...finalIdeas([]), namingStatus: 'generation-unavailable' } };
  });
  await search(page, 'idea', ideaText);
  await page.getByText('Name ideas are temporarily unavailable. Try again later.', { exact: true }).waitFor();
  assert.equal(calls[0].body.method, 'site');
  assert.equal(await page.locator('#search-results article').count(), 0);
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
