const { after, before, test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdirSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { deflateSync } = require('node:zlib');
const { webkit } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const site = 'https://domainhound.dev';
const api = 'https://search-api.example';
const checkedAt = '2026-11-25T12:00:00.000Z';
const breather = 'Too many searches. Try again in a few minutes.';
let browser;
before(async () => { browser = await webkit.launch({ headless: true }); });
after(async () => { await browser?.close(); });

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
    if (url.pathname === '/') {
      // Exercise the configurable API origin; never contact the hosted service.
      const html = readFileSync(path.join(root, 'index.html'), 'utf8')
        .replace(/(<meta name="domain-hound-api" content=")[^"]+/, '$1' + api);
      return route.fulfill({ contentType: 'text/html', body: html });
    }
    const file = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
    return route.fulfill({ path: path.join(root, file) });
  });
  await page.goto(site);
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

// After a result, the header shows Search again; it opens the same form.
async function openSearch(page) {
  const again = page.locator('.hero').getByRole('link', { name: 'Search again', exact: true });
  if (await again.isVisible()) await again.click();
}

async function search(page, mode, value) {
  if (mode === 'personal') {
    const field = page.getByRole('textbox', { name: 'What’s your full name?', exact: true });
    if (!await field.isVisible()) {
      await openSearch(page);
      await page.locator('#name').focus();
      await page.getByText('Use my own name', { exact: true }).click();
    }
    await field.fill(value);
    await page.getByRole('button', { name: 'Find my domain', exact: true }).click();
    return;
  }
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Or try it here', exact: true }).fill(value);
  const wanted = mode === 'name' ? 'Name search' : 'Name ideas';
  if (await page.locator('#search-hint-text').textContent() !== wanted) {
    await page.getByRole('button', { name: mode === 'name' ? 'Search as a name' : 'Search as an idea' }).click();
  }
  await page.getByRole('button', { name: 'Check', exact: true }).click();
}

// Each idea or similar name is one row: its name in the summary.
const rowNames = scope => scope.locator('.item > summary > b');
const nameRow = (scope, name) => scope.locator('.item > summary > b', { hasText: new RegExp('^' + name + '$') });

// Name checks sit in one disclosure per name.
async function openChecks(scope) {
  const box = scope.locator('details.signals').first();
  await box.waitFor({ state: 'attached' });
  if (!await box.evaluate(node => node.open)) await box.locator(':scope > summary').click();
  return box;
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
    const row = (await openChecks(page)).locator('.check-line').filter({ hasText: 'App Store (iOS)' });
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
      await page.getByText('US trademark · No exact live match').waitFor();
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
    const row = (await openChecks(page)).locator('.check-line').filter({ hasText: 'Google Play (Android)' });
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

test('all four setup choices share two columns on a 320px phone', async t => {
  const { page } = await openPage(t, () => assert.fail('Unexpected search'), { width: 320 });
  await page.evaluate(() => document.fonts.ready);
  const [claude, chatgpt, codex, more] = await page.locator('.clients > *').evaluateAll(choices =>
    choices.map(choice => choice.getBoundingClientRect().toJSON()));
  assert.equal(chatgpt.top, claude.top);
  assert.equal(more.top, codex.top);
  assert.ok(codex.top >= claude.bottom);
  assert.equal(codex.left, claude.left);
  assert.equal(more.left, chatgpt.left);
  for (const choice of [claude, chatgpt, codex, more]) {
    assert.ok(Math.abs(choice.width - claude.width) < 1);
    assert.ok(choice.height >= 44);
  }
});

test('homepage artwork, labels and promise follow the viewport', async t => {
  const { page } = await openPage(t, () => assert.fail('Unexpected search'));
  for (const width of [320, 321, 390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(() => document.fonts.ready);
    const watch = page.locator('.mast a[href="/watch/"]');
    assert.equal(await watch.innerText(), width === 320 ? 'Watch' : 'Watch a domain');
    assert.equal(await page.locator('#setup-label').innerText(), 'Use it in your AI chat. Free.');
    const heading = page.locator('#how-it-works h2');
    assert.equal(await heading.textContent(), 'Money never changes what we recommend.');
    assert.equal(await heading.evaluate(el => getComputedStyle(el).fontSize), width === 1440 ? '56px' : '36px');
    const price = await page.locator('.tag-price').boundingBox();
    const rule = await page.locator('.tools').boundingBox();
    assert.ok(Math.abs(price.x + price.width - rule.x - rule.width) < 1, 'price aligns with the setup rule');
    const art = await page.locator('.etching').boundingBox();
    if (width === 1440) {
      const name = await page.locator('.find-tag a').boundingBox();
      assert.ok(name.x - art.x - art.width >= 15, 'clearance for the leading hound');
    } else {
      assert.ok(art.height >= (width === 390 ? 160 : 130), 'engraving height');
      assert.equal(await page.locator('.tag-price').evaluate(el => getComputedStyle(el).fontSize), '20px');
    }
  }
});

for (const width of [320, 390, 768, 1440]) {
  test('homepage keeps whole words at double text size at ' + width + 'px', async t => {
    const { page } = await openPage(t, () => assert.fail('Unexpected search'), { width });
    const issues = await page.evaluate(async () => {
      await document.fonts.ready;
      const elements = [...document.querySelectorAll('body, body *')];
      const sizes = elements.map(el => parseFloat(getComputedStyle(el).fontSize));
      elements.forEach((el, i) => el.style.setProperty('font-size', sizes[i] * 2 + 'px', 'important'));

      const problems = [];
      const range = document.createRange();
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.parentElement.closest('script, style, .sr-only')) continue;
        for (const match of node.textContent.matchAll(/\S+/g)) {
          range.setStart(node, match.index);
          range.setEnd(node, match.index + match[0].length);
          const rects = [...range.getClientRects()].filter(rect => rect.width > 0);
          if (new Set(rects.map(rect => rect.top)).size > 1) problems.push('split ' + match[0]);
          const cell = node.parentElement.closest('li, .clients > *, .case-inner > div');
          const bounds = cell?.getBoundingClientRect() ?? { left: 0, right: innerWidth };
          if (rects.some(rect => rect.left < bounds.left - 1 || rect.right > bounds.right + 1)) {
            problems.push('overflow ' + match[0]);
          }
        }
      }
      const clients = [...document.querySelector('.clients').children];
      const longest = clients.find(el => el.textContent === 'ChatGPT');
      range.selectNodeContents(longest);
      const required = range.getBoundingClientRect().width + 32 + 2; // Padding and borders.
      if (clients.some(el => el.getBoundingClientRect().width + 1 < required)) problems.push('narrow client');
      const [watch, logo, setup] = [...document.querySelector('.mast').children].map(el => el.getBoundingClientRect());
      if (innerWidth <= 390 && (logo.bottom > Math.min(watch.top, setup.top) || watch.right > setup.left)) problems.push('masthead rows');
      if (document.documentElement.scrollWidth > innerWidth) problems.push('page overflow');
      return problems;
    });
    assert.deepEqual(issues, []);
  });
}

for (const width of [390, 1440]) {
  test('homepage search and installer at ' + width + 'px', async t => {
    const { page } = await openPage(t, () => assert.fail('Unexpected search'), { width });
    const hero = page.locator('.hero');
    const field = hero.getByRole('textbox', { name: 'Or try it here', exact: true });
    const submit = hero.getByRole('button', { name: 'Check', exact: true });
    await field.waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await hero.locator('h1').textContent(), 'Name it already.');
    assert.equal(await hero.locator('.subline').innerText(), 'Find a startup name you can actually buy.');
    assert.equal(await field.inputValue(), '');
    assert.equal(await field.getAttribute('placeholder'), 'Name or idea');
    assert.equal(await page.locator('#watch-domain').inputValue(), '');
    assert.match(await page.locator('#real-search').innerText(), /tripfixer\.app[\s\S]*\$8\.28[\s\S]*\$14\.49/i);
    const closingAction = page.locator('#close').getByRole('link', { name: 'Use it in your AI chat. Free.', exact: true });
    assert.equal(await closingAction.getAttribute('href'), '#install');
    assert.equal((await closingAction.boundingBox()).height, 48);
    if (width === 1440) {
      const size = selector => page.locator(selector).evaluate(el => parseFloat(getComputedStyle(el).fontSize));
      assert.equal(await size('.case h2'), 36);
      assert.ok(await size('.case blockquote') < 36);
    }
    assert.deepEqual(await page.locator('.clients > *').allTextContents(), ['Claude', 'ChatGPT', 'Codex', 'More']);
    assert.equal(await hero.getByRole('link', { name: 'Watch a domain' }).getAttribute('href'), '/watch/');
    const study = require('../data/sf/endings.json');
    const otherShare = Math.round(100 * (study.websites - study.endings['.com'].count) / study.websites);
    assert.equal(await page.locator('.study-stat strong').textContent(), otherShare + '%');
    assert.equal(await page.getByRole('link', { name: 'Read the study' }).getAttribute('href'), '/sf/');
    assert.ok(await field.evaluate(node => node.getBoundingClientRect().bottom <= Math.min(innerHeight, 800)));
    assert.equal(await page.locator('#faq').count(), 0);
    const graph = await page.locator('script[type="application/ld+json"]').evaluate(node =>
      JSON.parse(node.textContent)['@graph'].map(entity => entity['@type']));
    assert.deepEqual(graph, ['Organization', 'WebSite', 'SoftwareApplication', 'SoftwareSourceCode']);
    await screenshot(page, 'front-' + width);
    await closingAction.focus();
    await closingAction.press('Enter');
    assert.ok(await page.locator('#install').evaluate(el => el === document.activeElement));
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
    assert.match(await best.innerText(), /\$14\.00 first year.*then \$9\.00\/yr/s);
    await results.locator('.endings').getByRole('link', { name: 'Watch mapfern.dev' }).waitFor();
    await results.evaluate(el => el.scrollIntoView({ block: 'start' }));
    await screenshot(page, 'name-' + width);
    // Agent setup moved from the result cards to the AI entry in the header.
    const entry = page.locator('.hero').getByRole('navigation', { name: 'AI chat setup' });
    await entry.getByRole('button', { name: 'More' }).click();
    const more = page.getByRole('dialog', { name: 'More AI setups' });
    assert.equal(await more.getByRole('link', { name: 'Claude Code' }).getAttribute('href'), '/docs/claude-code/');
    await more.getByRole('button', { name: 'Close' }).click();
    assert.equal(await page.locator('#close').isVisible(), false);
    await page.getByRole('link', { name: 'Domain Hound home' }).click();
    await page.locator('#close').getByRole('link', { name: 'Use it in your AI chat. Free.' }).click();
    await page.locator('#install').getByRole('link', { name: 'Codex', exact: true }).waitFor();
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
  assert.match(await results.locator('.best-domain').innerText(), /then \$9\.00\/yr/);
  assert.match(await results.innerText(), /App Store/);
  assert.match(await results.innerText(), /trademark/i);
  assert.equal(new URL(page.url()).search, '');
  assert.equal(new URL(page.url()).pathname, '/');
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
    // Client registry evidence is never re-encoded into a receipt; the server's own receipt stays.
    body.share = seen ? null : { url: receipt(name, name + '.com') };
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
    assert.equal(await page.locator('.result-sharing').getByRole('link', { name: 'Share results' }).getAttribute('href'),
      receipt(name, name + '.com'));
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
  // The requested domain is the answer card; the pick is the first other ending.
  await page.locator('.receipt').getByRole('heading', { name: 'mapfern.dev', exact: true }).waitFor();
  assert.deepEqual(await page.locator('.domain-title').allTextContents(), ['mapfern.dev', 'mapfern.com', 'mapfern.so']);
  assert.equal(await page.locator('.best-domain .domain-title').textContent(), 'mapfern.com');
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
  assert.equal(await page.locator('.receipt').getByText('mapfern.com', { exact: true }).count(), 1);
  assert.equal(await page.getByRole('link', { name: /^Buy /i }).count(), 1);
  await page.getByRole('link', { name: 'Watch mapfern.dev' }).waitFor();
  assert.equal(await page.getByText('mapfern.app', { exact: true }).count(), 0);
  await openChecks(page);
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

  const more = page.locator('.shop-comparison summary').first();
  await Promise.all([captureBeacon(page, 'more_shops', []), more.click()]);
  await more.click();
  // Leave the synthetic registrar link in place without navigating outside the test.
  await page.evaluate(() => document.addEventListener('click', event => event.preventDefault(), { once: true }));
  await Promise.all([captureBeacon(page, 'buy', ['gandi', 'com']), page.getByRole('link', { name: /Buy mapfern.com at Gandi/ }).click()]);
  await Promise.all([captureBeacon(page, 'guide_opened', []), page.goto(site + '/guides/domain-renewal-prices/')]);
  assert.deepEqual(beacons.filter(row => row.event !== 'outcome').map(row => row.event).sort(),
    ['buy', 'guide_opened', 'more_shops', 'search', 'share_created']);
  assert.doesNotMatch(JSON.stringify(beacons), /mapfern|https:/i);
});

test('internal mode labels beacons and API calls until cleared', async t => {
  const { page } = await openPage(t, () => ({ json: checkReply() }));
  await page.goto(site + '/?internal=1');
  await page.goto(site);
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
  await page.goto(site);
  await checkTraffic(null);
});

test('search has a readable fallback when scripts are off', async t => {
  const { page } = await openPage(t, () => assert.fail('Unexpected request'), { javaScriptEnabled: false });
  assert.match(await page.locator('#search').innerText(), /Turn on JavaScript to search/i);
  const setup = page.locator('#install');
  for (const client of ['Claude', 'Codex']) {
    const guide = setup.getByRole('link', { name: client, exact: true });
    assert.equal(await guide.getAttribute('href'), '/docs/' + client.toLowerCase() + '/');
    assert.ok(await guide.isVisible());
  }
  assert.equal(await setup.getByRole('button').count(), 0);
});

for (const width of [390, 1440]) {
  test('agent setup buttons, clipboard and terms at ' + width + 'px', async t => {
    const { page, beacons } = await openPage(t, () => assert.fail('Unexpected search'), { width });
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
      value: { writeText(text) { window.copiedSetup = text; } }
    }));
    const setup = page.locator('#install');
    const url = 'https://domainhound-mcp.domainhound.workers.dev/mcp';
    const open = setup.getByRole('button', { name: 'ChatGPT' });
    await open.focus();
    await open.press('Enter');
    const chat = page.getByRole('dialog', { name: 'ChatGPT setup' });
    const instructions = await chat.innerText();
    for (const text of ['Business', 'Enterprise', 'Connection', 'No authentication', 'Create as a plugin', '@Domain Hound']) {
      assert.ok(instructions.includes(text));
    }
    await Promise.all([captureBeacon(page, 'copy_confirmed', []), chat.getByRole('button', { name: 'Copy URL' }).click()]);
    assert.equal(await page.evaluate(() => window.copiedSetup), url);
    await page.keyboard.press('Escape');
    assert.ok(await open.evaluate(node => node === document.activeElement));
    await setup.getByRole('button', { name: 'More' }).click();
    const more = page.getByRole('dialog', { name: 'More AI setups' });
    assert.equal(await more.getByRole('link', { name: 'Claude Code' }).getAttribute('href'), '/docs/claude-code/');
    await more.getByText('Codex app', { exact: true }).click();
    await more.getByText(/Settings > MCP servers > Add server > STDIO/).waitFor();
    await more.getByText('Other MCP clients', { exact: true }).click();
    await Promise.all([captureBeacon(page, 'copy_confirmed', []), more.getByRole('button', { name: 'Copy config' }).click()]);
    assert.equal(await page.evaluate(() => JSON.parse(window.copiedSetup).mcpServers['domain-hound'].command), 'npx');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await more.getByRole('button', { name: 'Close' }).click();
    assert.ok(beacons.some(row => row.event === 'install' && row.values[0] === 'chatgpt'));
    await page.locator('footer').getByRole('link', { name: 'Terms', exact: true }).click();
    await page.getByRole('heading', { name: 'Terms', exact: true }).waitFor();
    await page.getByText('Last updated 2 December 2026').waitFor();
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
  await nameRow(results, 'Trailfin').waitFor();
  release();
  await page.waitForLoadState('networkidle');
  assert.equal(await results.locator('.idea-list > li').count(), 1);
  assert.equal(await results.locator('.receipt[aria-label="mapfern"]').count(), 0);
  assert.ok(await nameRow(results, 'Trailfin').isVisible());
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
  await page.locator('.shop-comparison summary').click();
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
          name === 'Trailfin' ? 'The GitHub handle is taken.' : name === 'Mossfold' ? 'The .com is taken.' : 'One obvious spelling.'] };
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
    const cardNames = rowNames(results);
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
    const control = previewRow.locator('.item > summary');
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
    await nameRow(results, 'Cedarink').waitFor();
    // Response order, never re-sorted by score.
    assert.deepEqual(await cardNames.allTextContents(), ['Trailfin', 'Mapfern', 'Mossfold', 'Cedarink', 'Paperclip', 'Driftpen']);
    assert.equal(await results.locator('.idea-progress').textContent(), '');
    assert.doesNotMatch(await results.innerText(), /Some domains couldn’t be checked/);
    assert.doesNotMatch(await results.innerText(), /score|\/100/i);
    assert.equal(await before.evaluate(row => row.contains(document.activeElement)), true);
    const animations = await page.evaluate(() => Number(document.documentElement.dataset.cardAnimations));
    // The two preview rows keep their places, so nothing moves.
    assert.equal(animations, 0);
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
  assert.deepEqual(await rowNames(results).allTextContents(), ['Mapfern']);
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
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Or try it here', exact: true }).fill('Cedar');
  assert.equal(await results.getByText(collectingNames, { exact: true }).count(), 0);
  release();
  await page.waitForLoadState('networkidle');
  assert.deepEqual(await rowNames(results).allTextContents(), ['Trailfin']);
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
    const cards = results.locator('.idea-list > li');
    await cards.first().waitFor();
    assert.equal(await cards.count(), 3);
    assert.deepEqual(await rowNames(results).allTextContents(), ['Mossfold', 'Trailfin', 'Mapfern']);
    const card = cards.filter({ has: nameRow(page, 'Mapfern') });
    assert.equal(await card.locator('.reason-list').isVisible(), false);
    await card.locator('.item > summary').click();
    const content = await card.innerText();
    for (const pattern of [/mapfern.com/, /\$14\.00 first year/, /then \$9\.00\/yr/,
      /US trademarks not checked/]) assert.match(content, pattern);
    assert.doesNotMatch(content, /74\/100|Workable/);
    assert.equal(await card.locator('.reason-list li').count(), 3);
    assert.equal(await card.getByRole('link', { name: 'View domain offers', exact: true }).getAttribute('href'),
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
    await nameRow(results, 'Flintmap').waitFor();
    assert.deepEqual(calls.filter(call => call.path === '/v1/generate')[1].body, { idea: ideaText, round: 2, wanted: ['Mapfern', 'Trailfin'], avoid: ['Mossfold'] });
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
    await page.goto(site + '/#panel-personal');
    await search(page, mode, 'Alex Sample');
    await page.getByText('alexsample.me', { exact: true }).waitFor();
    const book = page.getByRole('link', { name: /Buy .* at Gandi/ });
    assert.equal(await book.getAttribute('href'), domainRow('alexsample.me').prices[0].buyUrl);
    const how = page.getByRole('region', { name: 'How the Hound works' });
    const note = page.locator('.buyline .referral-note');
    assert.equal(await how.isVisible(), false);
    assert.equal(await note.innerText(), 'We may earn a referral. It never changes the order. How the Hound works');
    await note.getByRole('link').click();
    assert.equal(await how.isVisible(), true);
    await page.goBack();
    assert.equal(await how.isVisible(), false);
    assert.equal(await book.isVisible(), true);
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
        { platform: 'Community', state: 'check', link: 'http://social.example/reader' },
        { platform: 'Reader', state: 'check', link: 'https://reader.example/profile?name=mapfern' }
      ]
    } };
  }, { apple: route => route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' } }) });
  await search(page, 'name', 'Mapfern');
  await openChecks(page);
  await page.getByRole('link', { name: /No profile found/ }).waitFor();
  const details = page.locator('.signals .handle-list');
  await page.getByText('US trademark · No exact live match').waitFor();
  assert.equal(new URL(await page.getByRole('link', { name: "App Store (iOS) · Couldn't check" }).getAttribute('href')).hostname,
    'apps.apple.com');
  assert.equal(await details.locator('a[href*="social.example"]').count(), 0);
  assert.equal(await details.locator('a[href="https://reader.example/profile?name=mapfern"]').count(), 0);
  assert.equal(await page.getByRole('link', { name: "Google Play (Android) · Couldn't check Google Play · Search Google Play" }).getAttribute('href'),
    'https://play.google.com/store/search?q=mapfern');
  assert.equal(new URL(await details.getByRole('link', { name: "LinkedIn · Couldn't check · Search LinkedIn" }).getAttribute('href')).searchParams.get('keywords'), 'mapfern');
  assert.doesNotMatch(await details.innerText(), /Google Play/);
  assert.match(await details.innerText(), /LinkedIn\s+Couldn't check/);
  // A link-only platform says so instead of reporting a failed check.
  assert.equal(await details.getByRole('link', { name: 'Instagram · Check on Instagram' }).getAttribute('href'),
    'https://www.instagram.com/mapfern');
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
  await openChecks(page);
  await page.getByRole('link', { name: 'Google Play (Android) · Taken on Google Play · Search Google Play', exact: true }).waitFor();
  const details = page.locator('.signals .handle-list');
  for (const label of ['LinkedIn · Found in 2021',
    'Reddit · No page found in public archives · Search Reddit', 'Twitch · No profile found', 'Threads · Taken',
    'Facebook · Check on Facebook']) {
    await details.getByRole('link', { name: label, exact: true }).waitFor();
  }
  assert.doesNotMatch(await details.innerText(), /Check yourself/i);
});

test('an invalid exact domain shows an input error before reaching the API', async t => {
  const { page, calls } = await openPage(t, () => ({ status: 400, json: { error: 'invalid-name' } }));
  await page.locator('#name').fill('bad..com');
  await page.locator('#name').press('Enter');
  await page.locator('#main-search [role="status"]').filter({ hasText: 'Enter a valid name or domain' }).waitFor();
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
    const results = page.locator('#search-results');
    if (mode === 'idea') await results.locator('.item > summary').first().click();
    await results.getByText(/\$14\.00 first year/).waitFor();
    await page.getByRole('link', { name: /Buy .* at Gandi/ }).waitFor();
    await results.getByText(/then \$9\.00\/yr/).waitFor();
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
    ['Name my trip app.', 'name'], ['A planner for trains. Simple.', 'name'],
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
    assert.deepEqual(call.body, { idea: 'my trip app' });
    return { json: ideas([['Railnest', 'railnest.com']]) };
  });
  const field = page.getByRole('textbox', { name: 'Or try it here', exact: true });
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
  await nameRow(results, 'Railnest').waitFor();
  release();
  await page.waitForLoadState('networkidle');
  assert.equal(await results.locator('.best-domain').getByText('mytripapp.com', { exact: true }).count(), 0);
  assert.equal(await results.getByRole('heading', { name: 'my trip app', exact: true }).count(), 0);

  // A new submission on the same text keeps the chosen route.
  await openSearch(page);
  await sniff.click();
  await page.waitForFunction(() => document.querySelector('.hunt-submit').getAttribute('aria-disabled') === null);
  assert.equal(calls.filter(call => call.path === '/v1/generate').length, 2);

  // After an answer, one click runs the name check and replaces the shortlist.
  await openSearch(page);
  await toName.click();
  await results.locator('.best-domain').getByText('mytripapp.com', { exact: true }).waitFor();
  assert.equal(await nameRow(results, 'Railnest').count(), 0);
  await openSearch(page);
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
  await page.locator('.best-domain .shop-comparison summary').click();
  assert.match(await page.locator('.best-domain').innerText(), /Preferred ending at \$60\.00 or less over 3 years/);
  for (let i = 0; i < tampered.length; i++) {
    await search(page, 'name', 'Mapfern');
    await page.locator('.receipt .results-head h2').waitFor();
    assert.equal(await page.locator('.best-domain').count(), 0, 'tampered pick ' + i);
  }
  assert.equal(replies.length, 0);
});

test('the best domain shows the full two-year payments inside Compare shops', async t => {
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
  // The answer card shows the real first payment for the two-year minimum and its renewal payment.
  assert.match(await best.locator('.price').innerText(), /\$130\.00 upfront for 2 years.*Renewal payment \$140\.00 for 2 years/s);
  assert.match(await best.innerText(), /Cloudflare DNS required/);
  await best.getByText('Compare 1 shop').click();
  const text = await best.locator('.shop-comparison').innerText();
  assert.match(text, /\$130\.00 upfront for 2 years/);
  assert.match(text, /Renewal payment \$140\.00/);
  assert.match(await best.locator('tbody').innerText(), /Cloudflare DNS required/);
  assert.doesNotMatch(await page.locator('#search-results').innerText(), /No endings could be verified/);
});

// Mapfern: .com, .io, .dev and .app confirmed taken; only .xyz and .tech can be booked.
function takenHandler({ generate, seed = 'Mapfern' } = {}) {
  return call => {
    if (call.path === '/v1/generate') {
      assert.deepEqual(call.body, { idea: 'names like ' + seed, wanted: [seed] });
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
  assert.deepEqual(await rowNames(recovery).allTextContents(), ['Fernly']);
  release();
  await nameRow(recovery, 'Mapwise').waitFor();
  // Generated names keep the response order.
  assert.deepEqual(await rowNames(recovery).allTextContents(),
    ['getmapfern', 'mapfernhq', 'Fernly', 'Mapwise']);
  assert.equal(await recovery.locator(':scope > [role=status]').textContent(), '');
});

for (const width of [390, 1440]) {
  test('a taken name brings back similar available names without another click at ' + width + 'px', async t => {
    const { page, calls } = await openShortlistPage(t, call => takenHandler()(call), { width });
    await search(page, 'name', 'Mapfern');
    const results = page.locator('#search-results');
    const recovery = results.getByRole('region', { name: 'Similar names' });
    await recovery.getByRole('heading', { name: 'Similar names', exact: true }).waitFor();
    await nameRow(recovery, 'Fernhaus').waitFor();
    await page.waitForLoadState('networkidle');
    await results.locator('.best-domain').getByText('mapfern.xyz', { exact: true }).waitFor();
    assert.deepEqual(await rowNames(recovery).allTextContents(),
      ['getmapfern', 'mapfernhq', 'Fernly', 'Mapwise', 'Fernpath', 'Mossmap', 'Trailfern', 'Fernhaus']);
    assert.equal(await recovery.locator('a[aria-label^="Buy "][aria-label$=" at Gandi"]').count(), 8);
    assert.equal(await recovery.locator('.item > summary .rowvalue', { hasText: /^getmapfern\.com$/ }).count(), 1);
    assert.equal(await recovery.locator(':scope > [role=status]').textContent(), '');
    assert.equal(await results.getByRole('link', { name: 'ask your agent to draft an offer' }).count(), 0);
    // The ending rows stay, including the low-tier endings that can be booked.
    await results.locator('.endings').getByText('.tech', { exact: true }).waitFor();
    assert.equal(await results.locator('.receipt, .endings').locator('a[aria-label^="Buy "]').count(), 2);
    const checked = calls.filter(call => call.path === '/v1/check').map(call => call.query.get('name'));
    assert.deepEqual(checked.map(name => name.toLowerCase()).sort(),
      ['mapfern', 'getmapfern', 'mapfernapp', 'mapfernhq', 'trymapfern', 'mapwise', 'mossmap', 'fernly', 'fernpath', 'trailfern', 'fernhaus'].sort());
    const mapwise = recovery.locator('.idea-list > li').filter({ has: nameRow(page, 'Mapwise') });
    await mapwise.locator('.item > summary').click();
    await openChecks(mapwise);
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
      assert.deepEqual(call.body, { idea: 'names like ' + name, wanted: [name] });
      return { json: ideas([]) };
    }
    const label = call.query.get('name');
    if (label === name) return { json: bareReply(ascii, {}, name) };
    const variant = new URL('https://' + label + '.com').hostname.split('.')[0];
    return { json: bareReply(variant, { com: 'available' }, label) };
  });
  await search(page, 'name', name);
  const recovery = page.getByRole('region', { name: 'Similar names' });
  await rowNames(recovery).nth(3).waitFor();
  assert.deepEqual(calls.filter(call => call.path === '/v1/check').map(call => call.query.get('name')).sort(),
    [name, 'getblåfuru', 'tryblåfuru', 'blåfuruhq', 'blåfuruapp'].sort());
});

test('a taken exact domain leads with watch and offer actions, then normal alternative cards', async t => {
  const { page, calls } = await openPage(t, call => {
    if (call.path === '/v1/check/details') return { json: profileChecks('mapfern') };
    const name = call.query.get('name');
    if (name === 'mapfern.ai') return { json: exactReply('mapfern.ai', 'taken') };
    // Two priced endings: the close variants top the alternatives up to three.
    if (name === 'getmapfern') return { json: bareReply(name, { com: 'available' }) };
    if (['trymapfern', 'mapfernhq', 'mapfernapp'].includes(name)) return { json: bareReply(name) };
    assert.equal(name, 'mapfern');
    return { json: { ...bareReply('mapfern', { ai: 'available', dev: 'available', so: 'available' }),
      details: detailToken('mapfern') } };
  });
  await search(page, 'name', 'mapfern.ai');
  const results = page.locator('#search-results');
  await results.locator('.receipt').getByRole('heading', { name: 'mapfern.ai', exact: true }).waitFor();
  assert.equal(await results.locator('.receipt .verdict').innerText(), 'Taken');
  const watch = results.getByRole('link', { name: 'Watch mapfern.ai' });
  assert.equal(await watch.innerText(), 'Watch mapfern.ai');
  assert.equal(await results.getByRole('link', { name: 'ask your agent to draft an offer' }).count(), 0);
  assert.equal(await page.locator('#watch-domain').inputValue(), 'mapfern.ai');
  assert.equal(await watch.getAttribute('href'), '#watch-domain');
  const alternatives = results.locator('.alternatives');
  await nameRow(alternatives, 'getmapfern\\.com').waitFor();
  assert.deepEqual(await rowNames(alternatives).allTextContents(), ['mapfern.dev', 'mapfern.so', 'getmapfern.com']);
  assert.equal(await alternatives.locator('[role=status]').textContent(), '');
  assert.equal(await results.locator('.best-domain .domain-title').count(), 0);
  assert.equal(await results.locator('.offer-row .shop-table').count(), 3);
  await openChecks(results);
  await results.getByText('US trademark · No exact live match').waitFor();
  assert.equal(calls.length, 7);
  await watch.click();
  await page.locator('#watch-domain').waitFor();
  assert.ok(await page.locator('#watch-domain').evaluate(node => node === document.activeElement));
});

test('when all checked endings are taken, Find new names runs an idea search for the same word', async t => {
  const { page, calls } = await openShortlistPage(t, call => {
    if (call.path === '/v1/generate') {
      assert.equal(call.body.idea, 'names like mapfern');
      return { json: ideas([['Fernpath', 'fernpath.dev', 'available', 80]]) };
    }
    const name = call.query.get('name');
    if (name === 'mapfern.org') return { json: exactReply('mapfern.org', 'taken') };
    if (name !== 'mapfern') return { json: bareReply(name) };
    return { json: bareReply('mapfern') };
  });
  await search(page, 'name', 'mapfern.org');
  await page.getByText(/^All checked endings are taken\./).waitFor();
  await page.waitForLoadState('networkidle');
  // The exact check, the endings, then the four close variants, all taken.
  assert.equal(calls.length, 6);
  assert.equal(await page.locator('.alternatives').isVisible(), false);
  await page.getByRole('button', { name: 'Find new names' }).click();
  await nameRow(page.locator('#search-results'), 'Fernpath').waitFor();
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
  await openSearch(page);
  await page.getByRole('textbox', { name: 'Or try it here' }).fill('Trail');
  await results.waitFor({ state: 'hidden' });
  await search(page, 'name', 'Trailfin');
  await results.locator('.best-domain').getByText('trailfin.com', { exact: true }).waitFor();
  release();
  await page.waitForLoadState('networkidle');
  assert.equal(await results.getByText('Similar names').count(), 0);
  assert.equal(await nameRow(results, 'Mapwise').count(), 0);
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
    const details = results.locator('.signals');
    assert.equal(await details.evaluate(box => box.open), false);
    await openChecks(best);
    await details.getByRole('status').filter({ hasText: /check|load/i }).waitFor();
    assert.equal(await results.getByText('mapfern.xyz', { exact: true }).count(), 0);
    const taken = results.locator('.endings');
    assert.deepEqual(await taken.locator('a[href^="/watch/"]').evaluateAll(nodes =>
      nodes.map(node => new URL(node.href).searchParams.get('domain')).sort()), ['mapfern.app', 'mapfern.net']);
    assert.match(await taken.innerText(), /\.xyz\s+Couldn't check/);
    assert.equal(await page.locator('#real-search').isVisible(), false);
    const order = await results.locator('.domain-title').allTextContents();
    assert.deepEqual(order.slice(0, 3), ['mapfern.dev', 'mapfern.com', 'mapfern.io']);
    release();
    await details.getByRole('link', { name: /No profile found/ }).waitFor();
    assert.equal(await details.locator('a[href*="social.example"]').count(), 0);
    assert.deepEqual(await details.locator('.handle-list .check-line b').allTextContents(),
      ['LinkedIn', 'Instagram', 'X', 'TikTok', 'YouTube', 'GitHub', 'Threads', 'Facebook', 'Twitch', 'Reddit']);
    assert.ok(await details.evaluate(box => box.closest('.receipt') !== null));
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
    const cards = results.locator('.idea-list > li');
    for (let i = 0; i < 5; i++) {
      const card = cards.nth(i);
      const stem = names[i].toLowerCase();
      await card.locator('.item > summary').click();
      await openChecks(card);
      await card.getByRole('link', { name: /No profile found/ }).first().waitFor();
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
    await cards.nth(4).getByRole('link', { name: /No profile found/ }).first().waitFor();
    assert.equal(queried().length, 5);
  });
}

test('available domains stay in the order returned by the API', async t => {
  const domains = ['dev', 'com', 'io'].map(ending => domainRow('mapfern.' + ending));
  const { page } = await openPage(t, () => ({ json: { domains, choice: choiceFor(domains[0]) } }));
  await search(page, 'name', 'Mapfern');
  await page.locator('.best-domain').waitFor();
  assert.deepEqual(await page.locator('#search-results .domain-title').allTextContents(), ['mapfern.dev', 'mapfern.com', 'mapfern.io']);
  assert.equal(await page.getByRole('link', { name: /^Watch / }).count(), 0);
});

test('all taken endings have watch links and no checkout', async t => {
  const domains = ['com', 'dev', 'app'].map(ending => domainRow('mapfern.' + ending, 'taken'));
  const { page } = await openPage(t, () => ({ json: { domains, choice: null } }));
  await search(page, 'name', 'Mapfern');
  const taken = page.locator('#search-results');
  await taken.locator('.endings').getByText('Taken', { exact: true }).first().waitFor();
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
  const details = await openChecks(page);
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
  await page.locator('.receipt').getByRole('heading', { name: 'trailfin.com', exact: true }).waitFor();
  const details = await openChecks(page);
  await details.locator('a[href="https://www.instagram.com/trailfin"]').waitFor();
  release();
  await page.waitForLoadState('networkidle');
  assert.equal(await details.locator('a[href="https://www.instagram.com/mapfern"]').count(), 0);
  assert.ok(await page.locator('.best-domain').getByText('trailfin.com', { exact: true }).isVisible());
});

test('a bare all-taken name ignores a details token; a taken exact domain still loads its handles', async t => {
  const { page, calls } = await openPage(t, call => {
    if (call.path === '/v1/check/details') return { json: profileChecks('mapfern') };
    const name = call.query.get('name');
    if (call.path === '/v1/generate') return { json: ideas([]) };
    if (name === 'mapfern.io') return { json: { ...exactReply('mapfern.io', 'taken'), details: detailToken('mapfern') } };
    return { json: { ...bareReply(name.toLowerCase()), details: detailToken(name.toLowerCase()) } };
  });
  await page.locator('#name').fill('mapfern.io');
  await page.locator('#name').press('Enter');
  await page.getByRole('link', { name: 'Watch mapfern.io' }).waitFor();
  await page.waitForLoadState('networkidle');
  assert.deepEqual(calls.map(call => call.path + ' ' + (call.query.get('name') ?? call.query.get('id'))).sort(), [
    '/v1/check mapfern.io', '/v1/check mapfern', '/v1/check/details mapfern',
    '/v1/check getmapfern', '/v1/check trymapfern', '/v1/check mapfernhq', '/v1/check mapfernapp'
  ].sort());
  assert.match(await page.locator('.signals > summary').innerText(), /YouTube · Taken/);
  calls.length = 0;
  await search(page, 'name', 'Mapfern');
  await page.locator('.receipt').getByRole('heading', { name: 'mapfern', exact: true }).waitFor();
  await page.waitForLoadState('networkidle');
  assert.equal(calls.filter(call => call.path === '/v1/check/details').length, 0);
  // Without a details token, the handles say so plainly instead of loading.
  assert.match(await page.locator('.signals > summary').innerText(), /GitHub · Couldn't check/);
});

test('an exact domain missing from the reply is unconfirmed and never headlines another ending', async t => {
  const { page } = await openPage(t, call => {
    const name = call.query.get('name');
    if (name === 'mapfern.org') return { json: { query: { name: 'mapfern', ascii: 'mapfern', exactDomain: 'mapfern.org' }, domains: [] } };
    return { json: bareReply('mapfern', { dev: 'available' }) };
  });
  await search(page, 'name', 'mapfern.org');
  const card = page.locator('.receipt');
  await card.getByRole('heading', { name: 'mapfern.org', exact: true }).waitFor();
  assert.equal(await card.locator('.verdict').innerText(), 'Couldn’t confirm');
  assert.deepEqual(await rowNames(card.locator('.alternatives')).allTextContents(), ['mapfern.dev']);
});

test('EU trademark answers survive the details merge and list their filings', async t => {
  const reply = checkReply(true);
  reply.trademarks = { us: { status: 'pending' }, eu: { status: 'pending' } };
  const details = simpleDetails('mapfern', { trademarks: {
    us: { status: 'no_exact_match_found', marks: [] },
    eu: { status: 'exact_match_found', marks: [{ mark: 'MAPFERN', owner: 'Example GmbH', status: 'registered',
      url: 'https://euipo.europa.eu/eSearch/#details/trademarks/000000001' }] } } });
  const { page } = await openPage(t, call => ({ json: call.path === '/v1/check' ? reply : details }));
  await search(page, 'name', 'Mapfern');
  const summary = page.locator('.signals > summary');
  await summary.getByText('EU trademark · Exact match').waitFor();
  assert.match(await summary.innerText(), /US trademark · No exact match/);
  await openChecks(page);
  assert.equal(await page.locator('.signals .filings a').getAttribute('href'),
    'https://euipo.europa.eu/eSearch/#details/trademarks/000000001');
  assert.match(await page.locator('.signals .filings').innerText(), /Example GmbH · live/);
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
  await open.locator('.taken-list').waitFor({ state: 'attached' });
  assert.deepEqual((await open.locator('.taken-list > a').allTextContents()).slice(0, 3), ['.com', '.ai', '.io']);
  assert.equal(await open.locator('a[aria-label="Buy mapfern.app at Gandi"]').count(), 1);
  const taken = page.locator('article[aria-label="Trailfin"]');
  assert.equal(await taken.locator('.offer-row').count(), 0);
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
      const setup = document.querySelector('.result-mast .ai').getBoundingClientRect();
      return setup.top >= 0 && rect.top >= setup.bottom && rect.bottom <= innerHeight;
    });
    assert.equal(await page.locator('.results-head h2').evaluate(node => node === document.activeElement), true);
    assert.match(await page.locator('#result-announcement').textContent(), /mapfern.com.*available/i);
    assert.match(await page.locator('.offer-row[data-domain="mapfern.ai"]').textContent(), /Local registration required/);
    const restricted = page.locator('.offer-row[data-domain="mapfern.net"]');
    assert.equal(await restricted.locator('a[aria-label^="Buy "]').count(), 0);
    assert.match(await restricted.textContent(), /Check who can buy this domain/);
    // Each offer dates its own winning quote beside Buy.
    assert.equal(await page.locator('.receipt .buyline .quote-caption').innerText(), 'Price checked Nov 25');
    assert.equal(await page.locator('.offer-row[data-domain="mapfern.dev"] .quote-caption').textContent(), 'Price checked Nov 24');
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
  assert.equal(await watch.innerText(), 'Watch ' + domain);
  await page.getByText('Couldn’t check other endings.', { exact: true }).waitFor();
  const inView = node => {
    const rect = node.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight;
  };
  assert.ok(await watch.evaluate(inView));
  assert.match(await page.locator('#result-announcement').innerText(), /mapfern.org: Taken/);
  await openSearch(page);
  assert.ok(await field.evaluate(node => node === document.activeElement));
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
    const summary = results.locator('.signals > summary');
    await summary.waitFor();
    assert.equal(await results.locator('a[aria-label^="Buy "]').count(), 1);
    const filing = results.locator('.signals .filings a[href^="https://tsdr"]');
    if (late) {
      await summary.getByText('US trademark · Still checking').waitFor();
      assert.match(await summary.innerText(), /App Store, Google Play · Still checking/);
    } else {
      await summary.getByText('US trademark · Exact match').waitFor();
    }
    release();
    await summary.getByText('US trademark · Exact match').waitFor();
    // The available card has one checks entry; its filings sit inside it.
    assert.equal(await results.locator('details.filings').count(), 0);
    await openChecks(results);
    await filing.waitFor();
    await results.getByText('Search aid, not legal advice.').waitFor();
    assert.match(await filing.innerText(), /Example Company/);
    assert.match(await filing.getAttribute('href'), /^https:\/\/tsdr\.uspto\.gov\//);
    assert.deepEqual(await results.locator('.domain-title').allTextContents(), ['mapfern.com', 'mapfern.io']);
    const card = results.locator('.best-domain');
    assert.ok(await card.evaluate(node => Boolean(node.querySelector('.drawer').compareDocumentPosition(node.querySelector('.signals')) & Node.DOCUMENT_POSITION_FOLLOWING)));
    assert.match(await summary.innerText(), /App Store · No match.*Google Play · Taken.*US trademark · Exact match/s);
    assert.equal(await card.getByRole('link', { name: /^Buy / }).count(), 0, 'winning quote has no checkout URL');
    assert.equal(await card.locator('.first-price').innerText(), '$2.00 first year');
    assert.equal(await card.locator('.renewal').innerText(), 'then $5.00/yr');
    await screenshot(page, 'trademark-order-' + width, card);
    assert.equal(await card.locator('tbody tr:visible').count(), 0);
    const compare = card.locator('.shop-comparison summary');
    await compare.click();
    assert.deepEqual(await card.locator('tbody th .shop-name').allTextContents(), ['Porkbun', 'Gandi', 'Spaceship', 'Cloudflare', 'Dynadot']);
    assert.match(await card.locator('tbody tr').first().innerText(), /Lowest over 3 years.*Price only/s);
    assert.equal(await card.getByRole('link', { name: 'Gandi', exact: true }).getAttribute('href'), row.prices[0].buyUrl);
    assert.equal(await card.locator('tbody tr:visible').count(), 5);
    await compare.click();
    assert.equal(await card.locator('tbody tr:visible').count(), 0);
    assert.doesNotMatch(await card.innerText(), /DNS/);
    const otherCard = results.locator('[data-domain="mapfern.io"]');
    assert.equal(await otherCard.locator('.action').getAttribute('href'), other.prices[1].buyUrl);
    await results.locator('.endings .item > summary', { hasText: '.io' }).click();
    await otherCard.locator('.shop-comparison summary').click();
    for (const quote of other.prices) {
      assert.equal(await otherCard.getByRole('link', { name: quote.shop, exact: true }).getAttribute('href'), quote.buyUrl);
    }
    assert.equal(await otherCard.getByText('Price only').count(), 0);
    // One checks entry per name, in the answer card only.
    assert.equal(await results.locator('.signals').count(), 1);
    assert.ok(await card.locator('.signals').evaluate(node => node.open));
    await card.locator('.signals > summary').click();
    assert.equal(await results.locator('.handle-list:visible').count(), 0);
    assert.match(await results.locator('.endings').innerText(), /\.app\s+Couldn't check/);
  });
}

test('the cheaper first year wins a three year tie and yields to a strictly cheaper total', async t => {
  const row = domainRow('mapfern.com');
  row.prices = [
    price(row.domain, { shop: 'Porkbun', firstYearUsd: 2, firstPaymentUsd: 2, renewalUsd: 14,
      renewalPaymentUsd: 14, threeYearUsd: 30, buyUrl: 'https://porkbun.com/checkout/search?q=' + row.domain }),
    price(row.domain, { firstYearUsd: 10, firstPaymentUsd: 10, renewalUsd: 10,
      renewalPaymentUsd: 10, threeYearUsd: 30 }),
  ];
  const { page } = await openPage(t, () => ({ json: { ...checkReply(), domains: [row], choice: null } }));
  await search(page, 'name', 'Mapfern');
  const card = page.locator('.offer-row');
  assert.equal(await card.locator('.action').innerText(), 'Buy at Porkbun');
  assert.equal(await card.locator('.renewal').innerText(), 'then $14.00/yr');
  Object.assign(row.prices[1], { renewalUsd: 9, renewalPaymentUsd: 9, threeYearUsd: 28 });
  await search(page, 'name', 'Mapfern');
  await card.getByRole('link', { name: 'Buy mapfern.com at Spaceship' }).waitFor();
  assert.equal(await card.locator('.first-price').innerText(), '$10.00 first year');
  assert.equal(await card.locator('.renewal').innerText(), 'then $9.00/yr');
  assert.doesNotMatch(await card.innerText(), /Porkbun/);
});

test('a renewal jump shows the same shop’s actual renewal', async t => {
  const reply = checkReply();
  const row = reply.domains[0];
  row.prices[1].renewalUsd = 7;
  row.prices[1].threeYearUsd = 16;
  row.prices[1].buyUrl = 'https://porkbun.com/checkout/search?q=' + row.domain;
  const { page } = await openPage(t, () => ({ json: reply }));
  await search(page, 'name', 'Mapfern');
  const card = page.locator('.best-domain');
  await card.getByRole('link', { name: 'Buy mapfern.com at Porkbun' }).waitFor();
  assert.equal(await card.locator('.renewal').innerText(), 'then $7.00/yr');
});

test('one to six domains keep the shared checks below every card', async t => {
  const endings = ['com', 'dev', 'net', 'app', 'io', 'co'];
  let count = 1;
  const { page } = await openPage(t, () => ({ json: {
    ...checkReply(), domains: endings.slice(0, count).map(ending => domainRow('mapfern.' + ending))
  } }), { width: 1440 });
  for (; count <= endings.length; count++) {
    await search(page, 'name', 'Mapfern');
    // One answer card with the shared checks, then one row per other ending below it.
    await page.locator('.receipt').getByRole('heading', { name: 'mapfern.com', exact: true }).waitFor();
    const rows = page.locator('.endings > .item');
    assert.equal(await rows.count(), count - 1);
    await openChecks(page);
    const { checksBottom, rowTops } = await page.evaluate(() => ({
      checksBottom: document.querySelector('.receipt .signals').getBoundingClientRect().bottom,
      rowTops: [...document.querySelectorAll('.endings > .item')].map(node => node.getBoundingClientRect().top)
    }));
    assert.ok(rowTops.every(top => top >= checksBottom - 1));
    assert.ok(rowTops.every((top, i) => i === 0 || top > rowTops[i - 1]));
  }
});

for (const width of [320, 390, 1440]) {
  test('one shop supplies both prices and checkout at ' + width + 'px', async t => {
    const domain = 'previewkestrel.dev';
    const row = domainRow(domain);
    row.prices = [
      price(domain, { shop: 'Dynadot', firstYearUsd: 5.60, firstPaymentUsd: 5.60, renewalUsd: 12.50,
        renewalPaymentUsd: 12.50, threeYearUsd: 30.60, buyUrl: 'https://www.dynadot.com/domain/search?domain=' + domain,
        checkedAt: '2026-11-30' }),
      price(domain, { shop: 'Cloudflare', firstYearUsd: 8.20, firstPaymentUsd: 8.20, renewalUsd: 12.20,
        renewalPaymentUsd: 12.20, threeYearUsd: 32.60, buyUrl: 'https://www.cloudflare.com/domains/search/?q=' + domain,
        needsCloudflareDns: true, checkedAt: '2026-11-30' }),
    ];
    const { page } = await openPage(t, () => ({ json: {
      query: { name: 'previewkestrel', ascii: 'previewkestrel', exactDomain: domain }, checkedAt, complete: true,
      domains: [row], choice: choiceFor(row, 'Dynadot'),
    } }), { width });
    await search(page, 'name', domain);
    const card = page.locator('[data-domain="' + domain + '"]');
    assert.equal(await card.locator('.first-price').innerText(), '$5.60 first year');
    assert.equal(await card.locator('.renewal').innerText(), 'then $12.50/yr');
    assert.equal(await card.locator('.action').innerText(), 'Buy at Dynadot');
    assert.doesNotMatch(await card.innerText(), /Cloudflare|DNS|3 years/);
    assert.equal(await card.locator('.buyline .quote-caption').innerText(), 'Price checked Nov 30');
    await card.getByText('Compare 2 shops', { exact: true }).click();
    assert.match(await card.locator('tbody tr').nth(1).innerText(), /Cloudflare DNS required/);
    await card.getByText('Compare 2 shops', { exact: true }).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await screenshot(page, 'simple-price-' + width, card);
  });
}

// Approved simplified result screens (v2 mocks, 2026-11-30).
function simpleDetails(name, overrides = {}) {
  return {
    complete: true, name, appStore: { status: 'no_match_found', matches: [] },
    googlePlay: { status: 'not-found', link: 'https://play.google.com/store/search?q=' + name },
    trademarks: { us: { status: 'no_exact_match_found', marks: [], searchUrl: 'https://tmsearch.uspto.gov/' } },
    handles: [
      { platform: 'LinkedIn', state: 'unknown', why: 'link only',
        link: 'https://www.linkedin.com/search/results/companies/?keywords=' + name },
      ...['Instagram', 'X', 'TikTok', 'YouTube', 'GitHub'].map(platform => ({ platform, state: 'not-found',
        link: { Instagram: 'https://www.instagram.com/', X: 'https://x.com/', TikTok: 'https://www.tiktok.com/@',
          YouTube: 'https://www.youtube.com/@', GitHub: 'https://github.com/' }[platform] + name }))
    ],
    ...overrides
  };
}

function simpleHandler(bare, details) {
  return call => {
    if (call.path === '/v1/check/details') return { json: details };
    assert.equal(call.path, '/v1/check');
    const name = call.query.get('name');
    if (name.includes('.')) {
      const row = bare.domains.find(item => item.domain === name);
      return { json: { query: { name: bare.query.name, ascii: bare.query.ascii, exactDomain: name }, domains: [row] } };
    }
    return { json: bare };
  };
}

for (const width of [390, 1440]) {
  test('available state: one answer card, ordered checks, other endings one row each and the AI entry at ' + width + 'px', async t => {
    const com = domainRow('mapfern.com');
    const ai = domainRow('mapfern.ai');
    ai.prices = [price(ai.domain, { minimumYears: 2, firstYearUsd: 79.98, firstPaymentUsd: 159.96, renewalUsd: 79.98,
      renewalPaymentUsd: 159.96, threeYearUsd: 319.92, renewalJump: false })];
    const io = domainRow('mapfern.io');
    const bare = { query: { name: 'mapfern', ascii: 'mapfern', exactDomain: null }, checkedAt, complete: true,
      domains: [com, ai, io, domainRow('mapfern.dev', 'taken'), domainRow('mapfern.app', 'unknown')],
      choice: choiceFor(com), share: { url: receipt('mapfern', com.domain) }, details: detailToken('mapfern') };
    const { page } = await openPage(t, simpleHandler(bare, simpleDetails('mapfern')), { width });
    await search(page, 'name', 'mapfern.com');
    const results = page.locator('#search-results');
    const card = results.locator('.receipt');
    await card.getByRole('heading', { name: 'mapfern.com', exact: true }).waitFor();
    assert.equal(await card.locator('.verdict').innerText(), 'Available');
    assert.equal(await card.locator('.first-price').innerText(), '$14.00 first year');
    assert.equal(await card.locator('.renewal').innerText(), 'then $9.00/yr');
    assert.equal(await card.getByRole('link', { name: /^Buy / }).innerText(), 'Buy at Gandi');
    assert.equal(await card.locator('.buyline .quote-caption').innerText(), 'Price checked Nov 25');
    assert.equal(await card.locator('.shop-comparison summary').innerText(), 'Compare 3 shops');
    const summary = card.locator('.signals summary');
    await summary.getByText(/No profile found/).waitFor();
    const text = (await summary.innerText()).replace(/\s+/g, ' ');
    const order = ['App Store', 'Google Play', 'LinkedIn', 'Instagram', 'US trademark', 'EU trademark'].map(word => text.indexOf(word));
    assert.ok(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])), text);
    assert.match(text, /LinkedIn · Check on LinkedIn/);
    assert.match(text, /EU trademark · Couldn't check/);
    assert.doesNotMatch(await results.innerText(), /still need|Name score|Unchecked/i);
    await summary.click();
    assert.equal(await card.getByRole('link', { name: /LinkedIn · Check on LinkedIn/ }).getAttribute('href'),
      'https://www.linkedin.com/search/results/companies/?keywords=mapfern');
    const endings = results.locator('.endings');
    assert.match(await endings.locator('h3').innerText(), /Other endings\s*Due upfront/);
    const rows = endings.locator(':scope > .item');
    assert.equal(await rows.count(), 4);
    assert.deepEqual((await rows.locator('.rowhead').allInnerTexts()).map(row => row.replace(/\s+/g, ' ').trim()), [
      '.ai Available $159.96 for 2 yrs', '.io Available $14.00', '.dev Taken Watch', ".app Couldn't check"]);
    await rows.first().locator(':scope > summary').click();
    await rows.first().getByRole('link', { name: 'Buy mapfern.ai at Spaceship' }).waitFor();
    assert.match(await rows.first().innerText(), /\$159\.96 upfront for 2 years/);
    const chat = results.getByRole('navigation', { name: 'AI chat setup' });
    assert.ok(await page.locator('.hero').getByRole('navigation', { name: 'AI chat setup' }).isVisible());
    const entry = page.locator('.hero nav[aria-label="AI chat setup"]');
    assert.deepEqual(await entry.locator('a, button').allInnerTexts(), ['Claude', 'ChatGPT', 'Codex', 'More']);
    assert.equal(await entry.getByRole('link', { name: 'Claude' }).getAttribute('href'), '/docs/claude/');
    assert.equal(await entry.getByRole('link', { name: 'Codex' }).getAttribute('href'), '/docs/codex/');
    const again = page.locator('.hero').getByRole('link', { name: 'Search again', exact: true });
    assert.equal(await page.locator('#main-search').isVisible(), false);
    const form = await again.boundingBox();
    const box = await entry.boundingBox();
    if (width === 1440) assert.ok(box.x >= form.x + form.width - 1 && box.y < form.y + form.height, 'beside search');
    else assert.ok(box.y >= form.y + form.height - 1, 'below search');
    assert.equal(await page.locator('.hero h1').isVisible(), false);
    assert.equal(await chat.count(), 0);
    await entry.getByRole('button', { name: 'More' }).click();
    const more = page.getByRole('dialog', { name: 'More AI setups' });
    await more.waitFor();
    for (const label of ['Claude Code', 'Codex app', 'Other MCP clients']) await more.getByText(label, { exact: true }).first().waitFor();
    await more.getByRole('button', { name: 'Close' }).click();
    await entry.getByRole('button', { name: 'ChatGPT' }).click();
    await page.getByRole('dialog', { name: 'ChatGPT setup' }).getByText('Add custom MCP server').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await results.locator('.result-sharing').getByRole('link', { name: 'Share results' }).getAttribute('href'),
      receipt('mapfern', com.domain));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await screenshot(page, 'state-available-' + width);
    await again.click();
    assert.ok(await page.locator('#name').evaluate(node => node === document.activeElement));
    assert.ok(await page.locator('#main-search').isVisible());
  });
}

test('taken state: verdict, live alternatives, checks, one trademark line with every filing, plain Watch and Share', async t => {
  const bare = bareReply('mapfern', { ai: 'available', dev: 'available', so: 'available', me: 'available' });
  bare.share = { url: receipt('mapfern', 'mapfern.dev') };
  bare.details = detailToken('mapfern');
  const marks = ['12345678', '23456789', '34567890'].map((serial, i) => ({ mark: 'MAPFERN', owner: 'Owner ' + (i + 1),
    serial, url: 'https://tsdr.uspto.gov/#caseNumber=' + serial }));
  const details = simpleDetails('mapfern', {
    appStore: { status: 'taken', matches: [{ url: 'https://apps.apple.com/us/app/id123' }] },
    trademarks: { us: { status: 'exact_match_found', marks }, eu: { status: 'no_exact_match_found', marks: [], searchUrl: 'https://euipo.europa.eu/eSearch/' } }
  });
  const { page } = await openPage(t, simpleHandler(bare, details));
  await search(page, 'name', 'mapfern.com');
  const results = page.locator('#search-results');
  const card = results.locator('.receipt');
  await card.getByRole('heading', { name: 'mapfern.com', exact: true }).waitFor();
  assert.equal(await card.locator('.verdict').innerText(), 'Taken');
  const alternatives = card.locator('.alternatives');
  assert.match(await alternatives.locator('h3').innerText(), /Alternatives\s*Due upfront/);
  const rows = alternatives.locator(':scope > .item');
  assert.deepEqual(await rows.locator(':scope > summary b').allInnerTexts(), ['mapfern.dev', 'mapfern.ai', 'mapfern.so', 'mapfern.me']);
  assert.equal(await rows.locator(':scope > summary .rowvalue').first().innerText(), '$14.00');
  await rows.first().locator(':scope > summary').click();
  await rows.first().getByRole('link', { name: 'Buy mapfern.dev at Gandi' }).waitFor();
  assert.match(await card.locator('.signals summary').innerText(), /EU trademark · No exact match/);
  const filings = card.locator('details.filings');
  await filings.waitFor();
  assert.equal(await filings.locator('summary').innerText(), '3 exact US trademark matches. Review before choosing.');
  await filings.locator('summary').click();
  assert.deepEqual(await filings.getByRole('link').evaluateAll(nodes => nodes.map(node => node.href)),
    marks.map(mark => mark.url));
  assert.match(await filings.innerText(), /Owner 1 · 12345678/);
  const placed = await card.evaluate(node => [...node.querySelectorAll('.alternatives, .signals, .filings')].map(el => el.className));
  assert.deepEqual(placed.map(name => name.split(' ').find(word => ['alternatives', 'signals', 'filings'].includes(word))),
    ['alternatives', 'signals', 'filings']);
  assert.match((await card.locator('.signals summary').innerText()).replace(/\s+/g, ' '), /App Store · Taken.*LinkedIn · Check on LinkedIn/);
  await screenshot(page, 'state-taken-390');
  const minor = results.locator('.result-sharing');
  const watch = minor.getByRole('link', { name: 'Watch mapfern.com' });
  assert.equal(await watch.innerText(), 'Watch mapfern.com');
  assert.equal(await minor.getByRole('link', { name: 'Share results' }).getAttribute('href'), bare.share.url);
  assert.equal(await minor.locator('.action, button').count(), 0);
  assert.equal(await results.getByText(/Similar names|Name score/).count(), 0);
  await watch.click();
  assert.equal(await page.locator('#watch-domain').inputValue(), 'mapfern.com');
  const otherWatch = page.getByRole('link', { name: 'Watch mapfern.io', exact: true });
  assert.ok(await otherWatch.isVisible());
  assert.equal(await otherWatch.getAttribute('href'), '/watch/?domain=mapfern.io');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});

test('ideas state: every qualified name in response order, one row with its domain, reasons and receipt on tap, shortlist sharing', async t => {
  const reply = ideas([['Trailfin', 'trailfin.com', 'available', 40], ['Mapfern', 'mapfern.com', 'available', 90],
    ['Takenname', 'takenname.dev', 'taken', 99], ['Mossfold', 'mossfold.app', 'available', 70]]);
  const { page } = await openShortlistPage(t, () => ({ json: reply }));
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText(text) { window.copiedList = text; return Promise.resolve(); } }
  }));
  await search(page, 'idea', ideaText);
  const results = page.locator('#search-results');
  const rows = results.locator('.idea-list > li');
  await rows.nth(2).waitFor();
  assert.equal(await rows.count(), 3);
  assert.deepEqual((await rows.locator('.item > summary').allInnerTexts()).map(row => row.replace(/\s+/g, ' ').trim()),
    ['Trailfin trailfin.com', 'Mapfern mapfern.com', 'Mossfold mossfold.app']);
  assert.doesNotMatch(await results.innerText(), /score|\/100/i);
  const first = rows.first();
  assert.equal(await first.getByRole('link', { name: /^Buy / }).isVisible(), false);
  await first.locator('.item > summary').click();
  await first.getByText('The GitHub handle is taken.').waitFor();
  await first.getByRole('link', { name: 'Buy trailfin.com at Gandi' }).waitFor();
  assert.equal(await first.getByRole('link', { name: 'View domain offers' }).getAttribute('href'), receipt('Trailfin', 'trailfin.com'));
  await screenshot(page, 'state-ideas-390');
  await results.locator('.result-sharing').getByRole('button', { name: 'Share results' }).click();
  const dialog = page.getByRole('dialog', { name: 'Share the shortlist' });
  assert.deepEqual(await dialog.getByRole('link').evaluateAll(nodes => nodes.map(node => [node.textContent, node.href])), [
    ['Trailfin', receipt('Trailfin', 'trailfin.com')], ['Mapfern', receipt('Mapfern', 'mapfern.com')],
    ['Mossfold', receipt('Mossfold', 'mossfold.app')]]);
  await dialog.getByRole('button', { name: 'Copy shortlist' }).click();
  await dialog.getByText('Copied.').waitFor();
  assert.equal(await page.evaluate(() => window.copiedList), [
    'Trailfin ' + receipt('Trailfin', 'trailfin.com'), 'Mapfern ' + receipt('Mapfern', 'mapfern.com'),
    'Mossfold ' + receipt('Mossfold', 'mossfold.app')].join('\n'));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
});
