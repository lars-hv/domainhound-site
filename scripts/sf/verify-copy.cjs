const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { webkit } = require('playwright-core');
const { companies } = require('../../data/sf/companies.json');
const examples = require('../../data/sf/examples.json');

const [copyPath, artifactDirectory] = process.argv.slice(2);
if (!copyPath || !artifactDirectory) {
  throw new Error('Usage: node scripts/sf/verify-copy.cjs /path/to/locked-copy.md /path/to/offline-artifact');
}

const copy = fs.readFileSync(copyPath, 'utf8');
const lines = copy.trim().split(/\r?\n/);
const exampleText = Object.entries(examples).flatMap(([ending, rows]) => [ending,
  ...rows.flatMap(({ id }) => {
    const { company, domain } = companies.find(row => row.id === id);
    return [company, domain];
  })]);
// COPY-v14 incorporates the earlier ranking labels and annual chart by reference.
const previous = fs.readFileSync(path.join(path.dirname(copyPath), 'COPY-v13.md'), 'utf8');
const ranking = previous.match(/^\(bar list, same data: (.+)\)$/m)[1].split(', ');
const annual = previous.match(/^\(annual chart: (.+)\)$/m)[1].split(', ');
const leaders = copy.match(/^\(The top 3 block, unchanged: (.+)\)$/m)[1].split(' / ');
const visible = ['DomainHound'];
for (const line of lines.slice(lines.findIndex(line => line.startsWith('KICKER: ')))) {
  if (!line || /^(Remove:|Rule \(|\(Share card:|\(Small ranked list,)/.test(line)) continue;
  if (line.startsWith('(The top 3 block,')) {
    visible.push('The top 3', ...leaders);
  } else if (line.startsWith('(The top 10 endings')) {
    visible.push('The top 10 endings', ...ranking);
  } else if (line.startsWith('(The five startup lists ')) {
    visible.push(line.match(/heading "([^"]+)"\.\)$/)[1], ...exampleText);
  } else if (line.startsWith('(The annual chart')) {
    visible.push(...annual, line.match(/note: "([^"]+)"\)$/)[1]);
  } else if (line.startsWith('(Caricature B,')) {
    visible.push(line.match(/Caption: "([^"]+)"\)$/)[1]);
  } else {
    assert.ok(!line.startsWith('('), `Unrecognized copy instruction: ${line}`);
    visible.push(line.replace(/^(## |KICKER: |H1: |H: |DEK: |BIG: |BUTTON: |FOOTER: |- )/, '')
      .replace('taken. / Here’s', 'taken. Here’s'));
  }
}
const normalize = value => value.replace(/\s+/g, ' ').trim();
const headline = lines.find(line => line.startsWith('H1: ')).slice(4).replace(' / ', ' ');
const dek = lines.find(line => line.startsWith('DEK: ')).slice(5);
const metadata = {
  'name="description"': dek,
  'property="og:title"': headline,
  'property="og:description"': dek,
  'property="og:image:alt"': [headline, 'The top 3', ...leaders].join(' ')
};
const root = path.resolve(__dirname, '../..');
const artifact = pathToFileURL(path.resolve(artifactDirectory, 'index.html')).href;

(async () => {
  const browser = await webkit.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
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
      assert.doesNotMatch(await page.content(), /raised|funding|Form D/i);
    }
    console.log('0 unexpected strings');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
