const { test } = require('node:test');
const assert = require('node:assert/strict');
const recorded = Object.fromEntries(['free','taken','other-uk','other-org'].map(key => [key, require('./fixtures/taken/' + key + '.json')]));
const clock = '2026-12-01T00:40:00Z';

function fixtureFetch(fixture, extras = {}) {
  const calls = [];
  async function fetchImpl(url, options) {
    url = String(url);
    calls.push(url);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    if (Object.hasOwn(extras, url)) return Response.json(extras[url]);
    if (url === fixture.fixtureSource) return new Response(typeof fixture.body === 'string' ? fixture.body : JSON.stringify(fixture.body),
      { status: fixture.status, headers: { 'content-type': fixture.contentType } });
    throw new TypeError('Unreachable in this fixture.');
  }
  return { fetchImpl, calls, now: clock };
}
const directory = 'https://data.iana.org/rdap/dns.json';

test('normalize a brand, IDN or registrable domain, including compound suffixes', async () => {
  const { parseDomain } = await import('../taken/lookup.mjs');
  assert.equal(parseDomain(' Example '), 'example.com');
  assert.equal(parseDomain('WWW.Example.CO.UK.'), 'example.co.uk');
  assert.equal(parseDomain('bücher.de'), 'xn--bcher-kva.de');
  for (const input of ['co.uk', 'shop.example.com', '127.0.0.1', 'foo.local', 'some/name', 'x@y.com', 'https://example.com:8080']) assert.throws(() => parseDomain(input));
});

test('an authoritative empty Verisign 404 returns a dated price and a clean search link', async () => {
  const { lookup } = await import('../taken/lookup.mjs');
  const f = recorded.free, domain = f.fixtureSource.split('/').at(-1);
  const deps = fixtureFetch(f);
  const result = await lookup(domain, deps);
  assert.equal(result.state,'free');
  assert.match(result.rows[1].text,/\$9\.48.*\$10\.68/);
  assert.deepEqual(result.rows[1].links.map(l => l.url),['/#search']);
  assert.deepEqual(deps.calls,[f.fixtureSource]);
  for (const bad of [{status:404,contentType:'text/html',body:'<p>Not found</p>'},{status:404,body:{}},{status:404,body:{errorCode:404,description:['Name is reserved']}},{status:429,body:{errorCode:429}}]) {
    const uncertain = await lookup(domain, fixtureFetch({...f,...bad}));
    assert.equal(uncertain.state,'unknown');
    assert.match(uncertain.rows[0].links[0].url,/lookup.icann.org/);
  }
});

test('captured registry record survives inaccessible optional sources', async () => {
  const {lookup} = await import('../taken/lookup.mjs');
  const result = await lookup('example.com', fixtureFetch(recorded.taken));
  assert.equal(result.state,'taken');
  assert.match(result.rows.find(r => r.label === 'Current registration').text,/31 years ago, on 14 Aug 1995/);
  assert.match(result.rows.find(r => r.label === 'Expiry').text,/13 Aug 2027/);
  assert.ok(result.rows.every(row => row.source && Number.isFinite(Date.parse(row.checkedAt))));
});

test('IANA selects the registry, propagates registry errors and handles missing endings', async () => {
  const {lookup} = await import('../taken/lookup.mjs');
  const uk=recorded['other-uk'], org=recorded['other-org'];
  const services=[ [['uk'],['https://rdap.nominet.uk/uk/']], [['org'],['https://rdap.publicinterestregistry.org/rdap/']] ];
  for(const [name, fixture, state] of [['example.org',org,'unknown'],[uk.body.ldhName.toLowerCase(),uk,'taken'],['example.unknownending',uk,'unknown']]) {
    const deps=fixtureFetch(fixture,{[directory]:{services}});
    const result=await lookup(name,deps);
    assert.equal(result.state,state);
    assert.equal(deps.calls[0],directory);
    if(!name.endsWith('.unknownending')) assert.equal(deps.calls[1],fixture.fixtureSource);
  }
});
