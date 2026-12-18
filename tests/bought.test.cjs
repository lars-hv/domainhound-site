const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { webkit } = require('playwright-core');
const { launchBrowser } = require('../scripts/browser-launch.cjs');

const site = 'https://site.example';
const articleUrl = 'https://domainhound.dev/bought/';
const proofTitle = 'An AI named our product and bought the .com.';
const proofUrl = site + '/#proof';

async function routeSite(page) {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== site) return route.abort();
    const file = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
    return route.fulfill({ path: path.join(__dirname, '..', file) });
  });
}

test('the purchase replay fits a compact phone beside the six-shop card', async () => {
  const { browser, close } = await launchBrowser(webkit, { headless: true });
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    await routeSite(page);
    const replay = page.frameLocator('#proof');
    const proof = replay.locator('#proof');
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(proofUrl);
      await page.evaluate(() => document.fonts.ready);
      const phone = await proof.locator('.phone').boundingBox();
      assert.equal(phone.width, width === 1440 ? 260 : 240, 'phone width at ' + width);
      assert.equal(Math.round(phone.height), width === 1440 ? 546 : 540, 'phone height at ' + width);
      assert.equal(await replay.locator('.reply .yes').innerText(), 'Buy at Spaceship');
      const confirmation = replay.locator('.thread > .outgoing + .incoming:last-child');
      assert.equal(await replay.locator('.outgoing .bubble').last().innerText(), 'Yes, buy it.');
      assert.equal(await confirmation.innerText(), 'Bought in 9 seconds.');
      assert.equal(await confirmation.locator('svg use').getAttribute('href'), '#step-check');
      assert.equal(await proof.getByRole('heading', { name: 'The same domain at 6 shops', exact: true }).count(), 1);
      assert.equal(await proof.locator('.price-lines dd').count(), 6);
      const lastReply = await confirmation.boundingBox();
      const composer = await replay.locator('.composer').boundingBox();
      const gap = composer.y - lastReply.y - lastReply.height;
      assert.ok(gap >= 0 && gap <= 8, 'reply fits directly above the composer');
      assert.ok(await replay.locator('.screen, .thread').evaluateAll(elements =>
        elements.every(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)
      ), 'no inner scroll at ' + width);
      if (width === 1440) {
        const card = await proof.locator('.price-card').boundingBox();
        assert.ok(card.x >= phone.x + phone.width, 'the card is beside the phone');
        assert.ok(card.y >= phone.y && card.y + card.height <= phone.y + phone.height,
          'the card fits between the top and bottom of the phone');
        assert.ok(Math.abs((card.y + card.height / 2) - (phone.y + phone.height / 2)) <= 1,
          'the card is centered beside the phone');
      }
    }

    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.reload();
    await replay.locator('.phone').scrollIntoViewIfNeeded();
    await page.frame({ url: site + '/bought/replay.html' }).waitForFunction(() =>
      document.querySelector('.phone').shadowRoot.querySelector('.receipt').getAnimations().length > 0);
    const receipt = replay.locator('.receipt');
    const followsApproval = await receipt.evaluate(el => {
      const approval = el.previousElementSibling.getAnimations()[0];
      const confirmation = el.getAnimations()[0];
      return confirmation.effect.getTiming().delay >= approval.effect.getComputedTiming().endTime;
    });
    assert.ok(followsApproval, 'confirmation appears after the approval finishes');
    assert.equal(await replay.locator('.reply .yes').innerText(), 'Buy at Spaceship');
    const finalOpacity = await receipt.evaluate(async el => {
      await Promise.all(el.getAnimations().map(animation => animation.finished));
      return getComputedStyle(el).opacity;
    });
    assert.equal(finalOpacity, '1');
    assert.equal(await replay.locator('.reply .yes').innerText(), 'Buy at Spaceship');
  } finally {
    await close();
  }
});

test('the homepage offers a domain check and one setup block with the naming guides', async () => {
  const { browser, close } = await launchBrowser(webkit, { headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await routeSite(page);
    await page.goto(site);
    const hero = page.locator('[data-section="hero"]');
    assert.equal(await hero.locator('.mast p').innerText(),
      "Check any name. Taken? We watch it and email you the day it's available. Already own domains? We show what you overpay.");
    assert.equal(await hero.getByRole('button', { name: 'Check', exact: true }).count(), 1);
    assert.equal(await hero.getByRole('textbox', { name: 'Type a name or a domain', exact: true }).count(), 1);
    assert.equal(await page.locator('footer a[href*="spaceship.com"]').count(), 0);

    const setup = page.locator('[data-section="steps"] #install');
    assert.deepEqual(await setup.getByRole('link').allTextContents(),
      ['Add to Claude', 'Add to ChatGPT', 'Codex and Claude Code']);
    await setup.getByText('Codex and Claude Code').click();
    assert.equal(page.url(), site + '/setup/#terminal');
    assert.deepEqual(await page.locator('pre code').allTextContents(), [
      'codex mcp add domain-hound --url https://mcp.domainhound.dev/mcp',
      'claude mcp add --transport http domain-hound https://mcp.domainhound.dev/mcp'
    ]);
    for (const client of ['claude', 'chatgpt']) {
      const url = client === 'claude' ? 'https://claude.ai/directory/domain-hound' : '/docs/chatgpt/';
      assert.equal(await page.locator('[data-client="' + client + '"]').getAttribute('href'), url);
    }

    for (const [client, domainCheck, mobilePath] of [
      ['claude', 'Use Domain Hound to check if example.com is available.', /Connect on web or desktop\.\s+Use on iOS or Android/],
      ['chatgpt', 'Is brightboard.com available?', /Custom MCP setup is web-only/],
      ['codex', 'Use Domain Hound to check whether example.com is available.', /iPhone.*ChatGPT mobile app/]
    ]) {
      await page.goto(site + '/docs/');
      await page.locator('a[href="/docs/' + client + '/"]').first().click();
      assert.equal(page.url(), site + '/docs/' + client + '/');
      const body = await page.locator('main').innerText();
      assert.match(body, mobilePath, client + ' mobile setup');
      const prompt = body.indexOf('Find a name for my [product], with a .com I can buy.');
      assert.ok(prompt >= 0 && body.indexOf(domainCheck) > prompt, client + ' prompt order');
    }
  } finally {
    await close();
  }
});

test('the purchase URL sends desktop and mobile visitors to the homepage proof', async () => {
  const { browser, close } = await launchBrowser(webkit, { headless: true });
  try {
    for (const hasTouch of [false, true]) {
      const page = await browser.newPage({
        hasTouch, javaScriptEnabled: false, viewport: { width: hasTouch ? 390 : 1440, height: 844 }
      });
      await routeSite(page);
      await page.goto(site + '/bought/');
      await page.waitForURL(proofUrl, { timeout: 5000 });
      const heading = page.frameLocator('#proof').getByRole('heading', { name: proofTitle, exact: true });
      await heading.waitFor();
      const position = await heading.boundingBox();
      assert.ok(position.y >= 0 && position.y + position.height <= 844, 'the proof heading is in view');
      await page.close();
    }
  } finally {
    await close();
  }
});

test('the purchase redirect retains its share title, description and 1200 by 630 image', () => {
  const { readFileSync } = require('node:fs');
  const dir = path.join(__dirname, '..', 'bought');
  const html = readFileSync(path.join(dir, 'index.html'), 'utf8');
  for (const format of ['og', 'twitter']) {
    const attr = format === 'og' ? 'property' : 'name';
    const value = key => html.match(new RegExp(attr + '="' + format + ':' + key + '" content="([^"]+)"'))?.[1];
    assert.equal(value('title'), proofTitle);
    assert.equal(value('description'),
      'We told Claude what we were building. Domain Hound checked every name. We said yes once.');
    assert.equal(value('image'), articleUrl + 'og.png');
    assert.match(value('image:alt'), /runwaykeeper\.com.*\$9\.68.*Bought/i);
  }
  assert.match(html, /<a href="\/#proof">An AI named our product and bought the \.com\.<\/a>/);
  assert.match(html, /property="og:image:width" content="1200"/);
  assert.match(html, /property="og:image:height" content="630"/);
  const png = readFileSync(path.join(dir, 'og.png'));
  assert.equal(png.toString('ascii', 1, 4), 'PNG');
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
});
