const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { webkit } = require('playwright-core');
const { launchBrowser } = require('../scripts/browser-launch.cjs');

const site = 'https://site.example';
const articleUrl = 'https://domainhound.dev/bought/';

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
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(site + '/bought/');
      await page.evaluate(() => document.fonts.ready);
      const phone = await page.locator('.phone').boundingBox();
      assert.equal(phone.width, width === 1440 ? 260 : 240, 'phone width at ' + width);
      assert.equal(Math.round(phone.height), width === 1440 ? 546 : 540, 'phone height at ' + width);
      assert.equal(await page.locator('.reply .yes').innerText(), 'Buy at Spaceship');
      const confirmation = page.locator('.thread > .outgoing + .incoming:last-child');
      assert.equal(await page.locator('.outgoing .bubble').last().innerText(), 'Yes, buy it.');
      assert.equal(await confirmation.innerText(), 'Bought in 9 seconds.');
      assert.equal(await confirmation.locator('svg use').getAttribute('href'), '#step-check');
      assert.equal(await page.locator('.price-lines dd').count(), 6);
      const lastReply = await confirmation.boundingBox();
      const composer = await page.locator('.composer').boundingBox();
      const gap = composer.y - lastReply.y - lastReply.height;
      assert.ok(gap >= 0 && gap <= 8, 'reply fits directly above the composer');
      assert.ok(await page.locator('.screen, .thread').evaluateAll(elements =>
        elements.every(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)
      ), 'no inner scroll at ' + width);
      if (width === 1440) {
        const card = await page.locator('.price-card').boundingBox();
        assert.ok(card.x >= phone.x + phone.width && card.height <= phone.height);
        assert.ok(Math.abs((card.y + card.height / 2) - (phone.y + phone.height / 2)) <= 1);
      }
    }

    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto(site + '/bought/');
    await page.locator('.phone').scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector('.phone').shadowRoot
      .querySelector('.receipt').getAnimations().length > 0);
    const receipt = page.locator('.receipt');
    const followsApproval = await receipt.evaluate(el => {
      const approval = el.previousElementSibling.getAnimations()[0];
      const confirmation = el.getAnimations()[0];
      return confirmation.effect.getTiming().delay >= approval.effect.getComputedTiming().endTime;
    });
    assert.ok(followsApproval, 'confirmation appears after the approval finishes');
    assert.equal(await page.locator('.reply .yes').innerText(), 'Buy at Spaceship');
    const finalOpacity = await receipt.evaluate(async el => {
      await Promise.all(el.getAnimations().map(animation => animation.finished));
      return getComputedStyle(el).opacity;
    });
    assert.equal(finalOpacity, '1');
    assert.equal(await page.locator('.reply .yes').innerText(), 'Buy at Spaceship');
  } finally {
    await close();
  }
});

test('the hero leads to the purchase connection and a naming prompt in each guide', async () => {
  const { browser, close } = await launchBrowser(webkit, { headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await routeSite(page);
    for (const [client, domainCheck] of [
      ['claude', 'Use Domain Hound to check if example.com is available.'],
      ['chatgpt', 'Is brightboard.com available?'],
      ['codex', 'Use Domain Hound to check whether example.com is available.']
    ]) {
      await page.goto(site + '/bought/');
      const hero = page.locator('[data-section="hero"]');
      assert.equal(await hero.locator('.subline').innerText(),
        'We told Claude what we were building. Domain Hound checked every name. We said yes once: runwaykeeper.com, $9.68.');
      assert.equal(await hero.locator('#setup-label').innerText(), 'Find your name in your AI chat. Free.');
      const note = hero.locator('#install .small');
      assert.equal(await note.innerText(), 'To buy in the chat too, connect Spaceship.');
      assert.equal(await note.getByRole('link', { name: 'connect Spaceship' }).getAttribute('href'),
        'https://www.spaceship.com/knowledgebase/ai-apps-supported-by-spaceship-and-spacemail-mcp/');
      assert.equal(await page.locator('footer a[href*="spaceship.com"]').count(), 0);
      await hero.locator('[data-client="' + client + '"]').click();
      assert.equal(page.url(), site + '/docs/' + client + '/');
      const contact = page.locator('h1 + p');
      assert.equal(await contact.innerText(), 'Setting up on a phone? Send yourself this link.');
      const mail = new URL(await contact.getByRole('link').getAttribute('href'));
      assert.equal(mail.protocol, 'mailto:');
      assert.equal(mail.pathname, '');
      assert.equal(mail.searchParams.get('body'), 'https://domainhound.dev/docs/' + client + '/');
      const body = await page.locator('main').innerText();
      const prompt = body.indexOf('Find a name for my [product], with a .com I can buy.');
      assert.ok(prompt >= 0 && body.indexOf(domainCheck) > prompt, client + ' prompt order');
    }
  } finally {
    await close();
  }
});

test('the closing button copies by keyboard and opens native sharing on touch', async () => {
  const { browser, close } = await launchBrowser(webkit, { headless: true });
  try {
    for (const hasTouch of [false, true]) {
      const page = await browser.newPage({ hasTouch });
      await routeSite(page);
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', { value: {
          writeText: async url => { window.copiedUrl = url; }
        } });
        Object.defineProperty(navigator, 'share', { configurable: true, value: async ({ url }) => {
          window.sharedUrl = url;
        } });
      });
      await page.goto(site + '/bought/');
      const closeBand = page.locator('[data-section="cta"]');
      const button = closeBand.getByRole('button');
      assert.equal(await button.innerText(), 'Copy link');
      if (hasTouch) {
        await button.tap();
        assert.equal(await page.evaluate(() => window.sharedUrl), articleUrl);
        assert.equal(await page.evaluate(() => window.copiedUrl), undefined);
        await page.evaluate(() => Object.defineProperty(navigator, 'share', { value: undefined }));
        await button.tap();
      } else {
        await closeBand.getByRole('link', { name: 'Codex' }).focus();
        await page.keyboard.press('Tab');
        assert.ok(await button.evaluate(el => el === document.activeElement));
        await page.keyboard.press('Enter');
        assert.equal(await page.evaluate(() => window.sharedUrl), undefined);
      }
      assert.equal(await page.evaluate(() => window.copiedUrl), articleUrl);
      assert.equal(await button.innerText(), 'Copied');
      await closeBand.getByRole('button', { name: 'Copy link', exact: true }).waitFor({ timeout: 3000 });
      await page.close();
    }
  } finally {
    await close();
  }
});

test('share metadata describes and links the 1200 by 630 article image', () => {
  const { readFileSync } = require('node:fs');
  const dir = path.join(__dirname, '..', 'bought');
  const html = readFileSync(path.join(dir, 'index.html'), 'utf8');
  for (const format of ['og', 'twitter']) {
    const attr = format === 'og' ? 'property' : 'name';
    const value = key => html.match(new RegExp(attr + '="' + format + ':image' + key + '" content="([^"]+)"'))?.[1];
    assert.equal(value(''), articleUrl + 'og.png');
    assert.match(value(':alt'), /runwaykeeper\.com.*\$9\.68.*Bought/i);
  }
  assert.match(html, /property="og:image:width" content="1200"/);
  assert.match(html, /property="og:image:height" content="630"/);
  const png = readFileSync(path.join(dir, 'og.png'));
  assert.equal(png.toString('ascii', 1, 4), 'PNG');
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
});
