const { test } = require('node:test');
const assert = require('node:assert/strict');

const worker = 'https://domainhound-mcp.domainhound.workers.dev';
const domain = 'mapfern.com';
const disclosure = 'Some links earn us a referral fee. You pay the same, and it never changes what we recommend.';
const go = worker + '/go/spaceship?d=' + domain + '&s=website';
const direct = 'https://shop.example/search?q=' + domain;
const quote = { shop: 'Spaceship', minimumYears: 1, firstYearUsd: 10, firstPaymentUsd: 10,
  renewalUsd: 12, renewalPaymentUsd: 12, threeYearUsd: 34, buyUrl: direct };
const paid = { ...quote, buyUrl: go, paidLink: true, referralDisclosure: disclosure };
const row = { domain, status: 'available', priceShown: true, evidence: 'rdap-404', checkedAt: '2026-11-25' };

test('all website price responses accept only the matching, disclosed Worker redirect', async t => {
  const api = 'https://fixture.example';
  let reply;
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.origin, api);
    return Response.json(reply);
  });
  globalThis.document = { querySelector: () => ({ content: api }) };
  globalThis.location = new URL('https://site.example/');
  t.after(() => { delete globalThis.document; delete globalThis.location; });
  const { runSearch } = await import('../assets/search-api.mjs');

  const alt = { ...quote, shop: 'Dynadot', firstYearUsd: 14, firstPaymentUsd: 14, threeYearUsd: 38 };
  const prices = [alt, paid];
  for (const [mode, data] of [
    ['name', { domains: [{ ...row, prices }], choice: { pick: { ...paid, domain } } }],
    ['idea', { names: [{ name: 'Mapfern', domain: { domain, prices }, domains: [row] }] }],
    ['personal', { results: [{ ...row, prices }] }],
    ['idea', { names: [{ name: 'Mapfern', domain: { domain, ...paid }, domains: [row] }] }],
    ['personal', { results: [{ ...row, bestPrice: paid }] }],
  ]) {
    reply = data;
    const { items: [item], best } = await runSearch(mode, { name: 'mapfern', idea: 'forest trails', fullName: 'Alex Sample' });
    assert.equal(item.offer.buyUrl, go);
    assert.equal(item.offer.paidLink, true);
    assert.equal(item.offer.referralDisclosure, disclosure);
    assert.equal(item.offer.threeYearUsd, 34);
    if (mode === 'name') assert.equal(best.pickPrice.buyUrl, go);
    if (item.quotes.length > 1) {
      assert.deepEqual(item.quotes.map(offer => offer.shop), ['Spaceship', 'Dynadot']);
      assert.equal(item.quotes[1].buyUrl, direct);
    }
  }

  for (const alternate of [alt, { ...alt, paidLink: true, referralDisclosure: disclosure,
    buyUrl: go.replace('/spaceship', '/dynadot') }]) {
    reply = { domains: [{ ...row, prices: [alternate, quote] }], choice: { pick: { ...quote, domain } } };
    const { items: [item], best } = await runSearch('name', { name: 'mapfern' });
    assert.deepEqual(item.quotes.map(offer => [offer.shop, offer.threeYearUsd]), [['Spaceship', 34], ['Dynadot', 38]]);
    assert.equal(best.pickPrice.buyUrl, direct);
    assert.ok(!item.offer.paidLink);
    assert.equal(Boolean(item.quotes[1].paidLink), alternate.paidLink === true);
  }

  for (const invalid of [
    { referralDisclosure: '<b>different words</b>' }, { referralDisclosure: undefined },
    { paidLink: 'true' }, { paidLink: false }, { paidLink: undefined },
    { buyUrl: go.replace('/spaceship', '/dynadot') }, { buyUrl: go.replace(domain, 'other.example') },
    { buyUrl: go.replace('website', 'npm') }, { buyUrl: go + '&s=website' },
    { buyUrl: go.replace('&s=website', '') },
    { buyUrl: go + '&d=' + domain }, { buyUrl: go + '&extra=1' }, { buyUrl: go + '#frag' },
    { buyUrl: go.replace(worker, api) }, { buyUrl: go.replace('https:', 'http:') },
    { buyUrl: go.replace('https://', 'https://user@') },
    { buyUrl: 'https://untrusted.example/checkout' }, { buyUrl: direct }, { buyUrl: null },
  ]) {
    const malformed = { ...paid, ...invalid };
    reply = { domains: [{ ...row, prices: [malformed, alt] }], choice: { pick: { ...malformed, domain } } };
    const { items: [item], best } = await runSearch('name', { name: 'mapfern' });
    const first = item.quotes[0];
    assert.ok(!first.paidLink, JSON.stringify(invalid));
    assert.ok(!first.referralDisclosure, JSON.stringify(invalid));
    assert.equal(first.threeYearUsd, 34);
    if (invalid.buyUrl === null) {
      assert.equal(first.buyUrl, null);
      assert.equal(item.offer.shop, 'Dynadot');
    } else {
      const plain = 'https://www.spaceship.com/domain-search/?query=' + domain;
      assert.equal(item.offer.buyUrl, plain);
      assert.equal(best.pickPrice.buyUrl, plain);
    }
  }
});
