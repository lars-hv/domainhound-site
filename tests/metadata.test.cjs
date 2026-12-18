const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');

const read = path => readFileSync(new URL(path, `file://${__dirname}/`), 'utf8');

test('every sitemap page provides a social card and parseable structured data', () => {
  const urls = [...read('../sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)];
  assert.ok(urls.length > 0);
  for (const [, url] of urls) {
    const { pathname } = new URL(url);
    const html = read('..' + pathname + 'index.html');
    assert.match(html, /<meta name="twitter:card" content="summary_large_image">/, pathname);
    const graph = html.match(/<script type="application\/ld\+json">([^]*?)<\/script>/)?.[1];
    assert.ok(graph, pathname + ' needs structured data');
    assert.equal(JSON.parse(graph)['@context'], 'https://schema.org', pathname);
  }
});

test('the approved home page places its setup links in one block', () => {
  const home = read('../index.html');
  const title = 'Domain Hound: Name it already.';
  assert.ok(home.includes(`<title>${title}</title>`));
  assert.ok(home.includes(`<meta property="og:title" content="${title}">`));
  assert.ok(home.includes(`<meta name="twitter:title" content="${title}">`));
  const graph = JSON.parse(home.match(/<script type="application\/ld\+json">([^]*?)<\/script>/)[1]);
  assert.deepEqual(graph['@graph'].map(entity => entity['@type']),
    ['Organization', 'WebSite', 'SoftwareApplication', 'SoftwareSourceCode']);
  assert.ok(home.includes('/assets/front/assets/rider-and-pack.webp'));
  assert.equal(home.match(/id="install"/g)?.length, 1);
  for (const href of ['https://claude.ai/directory/domain-hound', '/docs/chatgpt/', '/setup/#terminal', '/setup/']) {
    assert.equal(home.split(`href="${href}"`).length - 1, 1, href);
  }
  assert.equal(home.match(/<form\b/g)?.length, 1);
  assert.match(home, /id="domain-check"/);
  assert.match(home, /<iframe\b[^>]*\bid="proof"/);
});

test('search and installation pages are indexed and the docs index lists each guide', () => {
  const docs = read('../docs/index.html');
  const sitemap = read('../sitemap.xml');
  for (const path of ['/', '/docs/', '/docs/claude/', '/docs/chatgpt/', '/docs/claude-code/', '/docs/codex/', '/docs/npm/']) {
    assert.ok(sitemap.includes(`<loc>https://domainhound.dev${path}</loc>`), path);
    assert.ok(read(`..${path}index.html`).includes(`rel="canonical" href="https://domainhound.dev${path}"`), path);
    if (path !== '/docs/') assert.ok(docs.includes(`href="${path}"`), path);
  }
});

test('the legacy search redirect points crawlers to the homepage', () => {
  const redirect = read('../search/index.html');
  assert.match(redirect, /<meta name="robots" content="noindex">/);
  assert.match(redirect, /<link rel="canonical" href="https:\/\/domainhound\.dev\/">/);
  assert.doesNotMatch(read('../sitemap.xml'), /<loc>https:\/\/domainhound\.dev\/search\/<\/loc>/);
});
