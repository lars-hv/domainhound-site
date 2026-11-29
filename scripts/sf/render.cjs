const fs = require('node:fs');
const path = require('node:path');
const { webkit } = require('playwright-core');

const root = path.resolve(__dirname, '../..');
const stage = process.argv[2];
const output = stage || path.join(root, 'sf');
const input = path.join(stage || path.join(root, 'data/sf'), 'endings.json');
const data = JSON.parse(fs.readFileSync(input));
const readData = file => JSON.parse(fs.readFileSync(path.join(path.dirname(input), file)));
const { companies, as_of: directoryDate } = readData('companies.json');
const checks = readData('com-taken.json');
const examples = readData('examples.json');
const byId = new Map(companies.map(row => [row.id, row]));
const nonCom = companies.filter(row => row.ending !== '.com');
const expected = new Set(nonCom.map(row => row.id));
if (companies.length !== data.websites || directoryDate !== data.source.updated.slice(0, 10) ||
    checks.length !== expected.size || !checks.every(row => {
      const startup = byId.get(row.id);
      return expected.delete(row.id) && startup.domain === row.listed_domain &&
        row.com === startup.company.toLowerCase().replace(/[^a-z0-9]/g, '') + '.com' &&
        ['registered', 'unregistered'].includes(row.registration);
    })) throw new Error('Incomplete or inconsistent directory and registry snapshots');
const registered = checks.filter(row => row.registration === 'registered').length;
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const { batches, endings } = data;
const count = number => number.toLocaleString('en-US');
const percentage = (part, total) => {
  const value = 100 * part / total;
  return value.toFixed(value >= 10 ? 0 : 1) + '%';
};
const years = Map.groupBy(batches, row => row.batch.split(' ')[1]);
const stamp = new Date(data.source.updated);

function annualBar([year, rows]) {
  let total = 0, com = 0, ai = 0;
  for (const row of rows) {
    total += row.websites;
    com += row.endings['.com']?.count ?? 0;
    ai += row.endings['.ai']?.count ?? 0;
  }
  const other = total - com - ai;
  const aiShare = Math.round(100 * ai / total) + '%';
  const yearLabel = year === '2026' ? '2026 so far' : year;
  const label = `${yearLabel}, ${total} websites: .com ${com} (${percentage(com, total)}), .ai ${ai} (${aiShare}), other endings ${other} (${percentage(other, total)})`;
  return `<div class="year" role="img" aria-label="${label}">
    <div class="stack"><span class="com" style="flex-grow:${com}"></span>
      <span class="ai" style="flex-grow:${ai}">${aiShare}</span>
      <span class="rest" style="flex-grow:${other}"></span></div>
    <span class="year-label">${yearLabel}</span></div>`;
}

function sortedEndings(entries) {
  return Object.entries(entries).sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]));
}

const topTen = sortedEndings(endings).slice(0, 10);
const topThree = topTen.slice(0, 3).map(([ending, value], i) => ({
  rank: i + 1, ending: escape(ending), startups: `· ${count(value.count)} startups ·`,
  share: percentage(value.count, data.websites)
}));

const groups = Object.entries(examples).map(([ending, rows]) => {
  const items = rows.map(({ id }) => {
    const row = byId.get(id);
    if (row?.ending !== ending) throw new Error('Example outside ending group: ' + id);
    return `<li><b>${escape(row.company)}</b><span>${escape(row.domain)}</span></li>`;
  });
  return `<section><h4>${ending}</h4><ul>${items.join('')}</ul></section>`;
}).join('\n');

// Use the audit's definition of a recognizable addition to the full directory name.
const prefixes = new Set('get try use join go with hey meet the my we hello visit ask build run'.split(' '));
const suffixes = new Set(('app hq labs lab ai inc co team io tech run health systems cloud data pro now ' +
  'online software dev studio os group hub it digital works tools finance').split(' '));
let exactOther = 0;
let modifiedCom = 0;
const additions = new Map();
for (const { company, domain, ending } of companies) {
  const label = domain.slice(0, -ending.length).split('.').at(-1);
  const stem = label.replaceAll('-', '');
  const name = company.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!name) continue;
  if (stem === name || company.trim().toLowerCase() === label + ending) {
    if (ending !== '.com') exactOther++;
    continue;
  }
  if (ending !== '.com') continue;
  const matches = new Set();
  for (let i = stem.indexOf(name); i >= 0; i = stem.indexOf(name, i + 1)) {
    const before = stem.slice(0, i);
    const after = stem.slice(i + name.length);
    if ((before && !prefixes.has(before)) || (after && !suffixes.has(after))) continue;
    if (before) matches.add(before);
    if (after) matches.add('-' + after);
  }
  if (matches.size) modifiedCom++;
  for (const word of matches) additions.set(word, (additions.get(word) || 0) + 1);
}
const modifierExamples = [
  ['use', 'usepylon.com'], ['-ai', 'berryai.com'], ['try', 'trysalient.com'], ['get', 'getversive.com'],
  ['with', 'withchima.com'], ['-hq', 'aidyhq.com'], ['-labs', 'nessielabs.com'], ['-app', 'parrotapp.com']
];
const modifiers = modifierExamples.map(([word, example]) =>
  `<li><b>${word}</b> · <span>${additions.get(word) || 0}</span> · ${example}</li>`).join('\n');
const siCount = endings['.si']?.count ?? 0;
const checkDate = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles'
});
const dates = [...new Set(checks.map(row => checkDate.format(new Date(row.checked_utc))))];
// The Nov 29 audit reconfirmed every result in the original Nov 27 snapshot.
const confirmedDates = directoryDate === '2026-11-27' && dates.length === 1 && dates[0] === 'Nov 27, 2026'
  ? ['Nov 29, 2026'] : dates;
const lead = 'Your .com is taken.';
const subhead = `Here’s what ${count(data.websites)} SF startups did.`;
const headline = `${lead} ${subhead}`;
const leaders = topThree.map(({ rank, ending, startups, share }) =>
  `<li><span class="rank" aria-hidden="true">${rank}</span> <b class="ending">${ending}</b> <span class="count">${startups}</span> <span class="share">${share}</span></li>`).join('\n');
const values = {
  lead, subhead, headline, dek: 'More than half of them aren’t on .com. You don’t need it either.',
  edition: stamp.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
  shareAlt: `${headline} The top 3 ${topThree.map(row => Object.values(row).join(' ')).join(' ')}`,
  leaders, groups, modifiers, exactOther, exactShare: percentage(exactOther, nonCom.length),
  comCount: endings['.com'].count, modifiedCom, modifiedShare: percentage(modifiedCom, endings['.com'].count),
  nonComShare: percentage(nonCom.length, data.websites),
  ranking: topTen.map(([ending, { count }]) => `<li><b class="ending">${escape(ending)}</b>
      <span class="track" aria-hidden="true"><i style="width:${100 * count / topTen[0][1].count}%"></i></span>
      <span class="share">${percentage(count, data.websites)}</span></li>`).join('\n'),
  registered, nonCom: nonCom.length, takenPct: percentage(registered, nonCom.length),
  siUsage: `${count(siCount)} of ${count(data.websites)} ${siCount === 1 ? 'is' : 'are'}`,
  checked: confirmedDates.join(' / '),
  directoryDay: stamp.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }),
  bars: [...years].map(annualBar).join('\n'),
  source: escape(data.source.snapshot.replace('raw.githubusercontent.com/yc-oss/api/', 'github.com/yc-oss/api/blob/')),
};

async function render() {
  const html = fs.readFileSync(path.join(__dirname, 'page.tmpl'), 'utf8').replace(/{{(\w+)}}/g, (_, key) => {
    if (!(key in values)) throw new Error('Missing template value ' + key);
    return values[key];
  }).replace(/^[ \t]+$/gm, '');
  // Raster social cards work in link unfurlers without client JavaScript.
  const browser = await webkit.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
    const font = fs.readFileSync(path.join(root, 'assets/mulish-latin-wght-normal.woff2')).toString('base64');
    const palette = fs.readFileSync(path.join(root, 'assets/palette.css'), 'utf8')
      .replace('mulish-latin-wght-normal.woff2', 'data:font/woff2;base64,' + font);
    const skin = fs.readFileSync(path.join(root, 'sf/palette.css'), 'utf8');
    const bridge = html.match(/<svg class="postcard-scene"[\s\S]*?<\/svg>/)[0];
    await page.setContent(`<style>${palette}${skin}
      *{box-sizing:border-box}body{margin:0;padding:32px 54px;background:var(--paper);color:var(--pine);font:750 27px Mulish,sans-serif}
      main{display:grid;grid-template-columns:1.08fr 1fr;align-items:center;gap:48px;height:566px}
      h1{font-size:78px;line-height:.95;letter-spacing:-3px;margin:0 0 18px}p{margin:0}
      aside{background:var(--mist);border:2px solid var(--pine);padding:16px 24px;transform:rotate(-2deg)}
      h2{margin:0;border-bottom:2px solid;font-size:30px}ol{list-style:none;margin:0;padding:0}
      li{display:grid;grid-template-columns:22px auto 1fr 70px;align-items:baseline;gap:10px;border-bottom:1px solid var(--mint)}
      .ending{font-size:44px}.rank,.count,.share{font:700 21px monospace}.share{text-align:right}
      svg{display:block;width:100%;height:84px}
    </style><main><div><h1>${lead}</h1><p>${subhead}</p></div>
    <aside><h2>The top 3</h2><ol>${leaders}</ol>${bridge}</aside></main>`);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: path.join(output, 'share.png') });
    fs.writeFileSync(path.join(output, 'index.html'), html);
  } finally {
    await browser.close();
  }
}
render().catch(error => { console.error(error); process.exitCode = 1; });
