const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { webkit } = require('playwright-core');

test('a visitor can edit or cancel without sending stale results, names or analytics to the site', async () => {
  const browser = await webkit.launch({ headless: true });
  try {
    const origin = 'https://site.invalid';
    const page = await browser.newPage({viewport:{width:320,height:720}});
    const seen = [], errors = [];
    let release;
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const u = new URL(route.request().url());
      seen.push(u.href);
      if (u.origin === origin && !u.search && !u.pathname.includes('example.com')) {
        const file = u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname;
        return route.fulfill({path:path.join(__dirname, '..', file), ...(file.endsWith('.mjs') && {contentType:'text/javascript'})});
      }
      if (u.hostname !== 'rdap.verisign.com') return route.abort();
      if (u.pathname.endsWith('/example.com')) {
        await new Promise(resolve => { release = resolve; });
      }
      return route.fulfill({ status:429,contentType:'application/rdap+json',body:'{"errorCode":429}' }).catch(() => {});
    });
    await page.goto(origin+'/taken/');
    const input = page.getByLabel('Name or domain');
    await input.fill('example');
    const pending = page.waitForRequest('https://rdap.verisign.com/com/v1/domain/example.com', {timeout:5000});
    await input.press('Enter');
    await pending;
    await page.getByRole('button',{name:'Cancel check'}).click();
    assert.match(await page.locator('#status').innerText(),/cancelled/i);
    await input.fill('example.net');
    await input.press('Enter');
    await page.getByRole('heading',{name:'example.net',exact:true}).waitFor();
    release();
    await page.waitForLoadState('networkidle');
    assert.match(await page.locator('#results').innerText(),/rate limit/i);
    assert.doesNotMatch(await page.locator('#results').innerText(),/example\.com/i);
    assert.equal(await page.locator('#results a[href*="lookup.icann.org"]').count(),1);
    assert.equal(page.url(),origin+'/taken/');
    assert.deepEqual(await page.evaluate(()=>[document.documentElement.scrollWidth,localStorage.length,sessionStorage.length,document.cookie]),[320,0,0,'']);
    assert.ok(!seen.some(url => /workers\.dev|tracking|analytics/.test(url)));
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});
