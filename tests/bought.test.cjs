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
      assert.ok(phone.width <= (width === 1440 ? 270 : 240), 'phone width at ' + width);
      assert.equal(await page.locator('.yes').innerText(), 'Bought in 9 seconds');
      assert.equal(await page.locator('.price-lines dd').count(), 6);
      const lastReply = await page.locator('.outgoing').last().boundingBox();
      const composer = await page.locator('.composer').boundingBox();
      const gap = composer.y - lastReply.y - lastReply.height;
      assert.ok(gap >= 0 && gap <= 8, 'reply fits directly above the composer');
      if (width === 1440) {
        const card = await page.locator('.price-card').boundingBox();
        assert.ok(card.x >= phone.x + phone.width && card.height <= phone.height);
        assert.ok(Math.abs((card.y + card.height / 2) - (phone.y + phone.height / 2)) <= 1);
      }
    }
  } finally {
    await close();
  }
});
