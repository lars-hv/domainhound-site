const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { webkit } = require('playwright-core');
const { launchBrowser } = require('../browser-launch.cjs');
const { companies } = require('../../data/sf/companies.json');
const examples = require('../../data/sf/examples.json');

const [copyPath, artifactDirectory] = process.argv.slice(2);
if (!copyPath || !artifactDirectory) {
  throw new Error('Usage: node scripts/sf/verify-copy.cjs /path/to/locked-copy.md /path/to/offline-artifact');
}

const copy = fs.readFileSync(copyPath, 'utf8');
const lines = copy.trim().split(/\r?\n/);
const exampleText = withTeamSizes => Object.entries(examples).flatMap(([ending, rows]) => [ending,
  ...rows.flatMap(({ id, team_size }) => {
    const { company, domain } = companies.find(row => row.id === id);
    const lines = [company, domain];
    if (withTeamSizes && team_size != null) lines.push(`${team_size.toLocaleString('en-US')} people`);
    return lines;
  })]);
// WebKit reads the masthead's two positioned word strips as one string.
const visible = ['DomainHound'];
for (const line of lines) {
  if (!line || /^(# |Numbers: |Share card: |Remove: |\(On the site: )/.test(line)) continue;
  if (line.startsWith('(bar list, same data: ')) {
    visible.push(...line.slice('(bar list, same data: '.length, -1).split(', '));
  } else if (line.startsWith('(keep the five lists exactly as v9: ')) {
    visible.push(...exampleText(false));
  } else if (line === '(five lists with YC team sizes)') {
    visible.push(...exampleText(true));
  } else if (line.startsWith('(annual chart: ')) {
    visible.push(...line.slice('(annual chart: '.length, -1).split(', '));
  } else if (line.startsWith('(Caricature of Trump beside this text,')) {
    const caption = line.match(/Caption: "([^"]+)"\)$/);
    assert.ok(caption, 'Missing illustration caption');
    visible.push('SI', caption[1]);
  } else {
    assert.ok(!line.startsWith('('), `Unrecognized copy instruction: ${line}`);
    visible.push(line.replace(/^(## |KICKER: |H1: |H: |DEK: |BIG: |BUTTON: |FOOTER: |Sources line, small: )/, '')
      .replace('Method (small, bottom)', 'Method')
      .replace('taken. / Here’s', 'taken. Here’s'));
  }
}
const normalize = value => value.replace(/\s+/g, ' ').trim();
const headline = lines.find(line => line.startsWith('H1: ')).slice(4).replace(' / ', ' ');
const dek = lines.find(line => line.startsWith('DEK: ')).slice(5);
const leaders = lines.filter(line => /^[123] \./.test(line));
const metadata = {
  'name="description"': dek,
  'property="og:title"': headline,
  'property="og:description"': dek,
  'property="og:image:alt"': [headline, 'The top 3', ...leaders].join(' ')
};
const root = path.resolve(__dirname, '../..');
const artifact = pathToFileURL(path.resolve(artifactDirectory, 'index.html')).href;

(async () => {
  const { browser, close } = await launchBrowser(webkit, { headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.route('https://site.example/**', route => {
      const pathname = new URL(route.request().url()).pathname;
      return route.fulfill({ path: path.join(root, pathname.endsWith('/') ? pathname + 'index.html' : pathname) });
    });
    for (const url of ['https://site.example/sf/', artifact]) {
      await page.goto(url);
      assert.equal(normalize(await page.locator('body').innerText()), normalize(visible.join(' ')), url);
      assert.equal(await page.title(), headline);
      for (const [attribute, value] of Object.entries(metadata)) {
        assert.equal(await page.locator(`meta[${attribute}]`).getAttribute('content'), value);
      }
      assert.equal(await page.locator('#candidate').getAttribute('placeholder'), null);
      assert.doesNotMatch(await page.content(), /\b(?:rais(?:ed|ing)|fund(?:ed|ing)|Form D)\b|\x24/i);
    }
    console.log('0 unexpected strings');
  } finally {
    await close();
  }
})().catch(error => { console.error(error); process.exitCode ??= 1; });
