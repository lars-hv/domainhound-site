const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { webkit } = require('playwright-core');
const { launchBrowser } = require('../scripts/browser-launch.cjs');

test('the purchase replay fits a compact phone beside the six-shop card', async () => {
  const { browser, close } = await launchBrowser(webkit, { headless: true });
  try {
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    const site = 'https://site.example';
    await page.route(site + '/**', route => {
      const file = new URL(route.request().url()).pathname;
      return route.fulfill({ path: path.join(__dirname, '..', file.endsWith('/') ? file + 'index.html' : file) });
    });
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
