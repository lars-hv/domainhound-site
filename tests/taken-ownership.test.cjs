// Offline tests for taken/ownership.mjs. Every request goes to a local fake; nothing leaves the machine.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const checkedAt = '2026-11-30T09:15:00.000Z';
const domain = 'example.com';
const page = `https://${domain}/`;
const registryUrl = 'https://rdap.registry.example/domain/example.com';
const registrarUrl = 'https://rdap.registrar.example/domain/example.com';
function doh(name, type, values, { status = 0, question = name } = {}) {
  const code = { NS: 2, CNAME: 5 }[type];
  return {
    Status: status,
    Question: [{ name: question + '.', type: code }],
    Answer: values.map(data => ({ name: name + '.', type: code, TTL: 300, data: data + '.' })),
  };
}

function json(body) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/dns-json' } });
}

function html(body, status = 200) {
  return new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

// A fake network: DoH answers by resolver, one page answer, and a log of every call.
function network({ ns = ['ns1.dns-host.example', 'ns2.dns-host.example'], cname = [], page: pageAnswer, cloudflare, google } = {}) {
  const calls = [];
  const answer = (url, type) => {
    const name = new URL(url).searchParams.get('name');
    return type === 'NS' ? doh(name, 'NS', ns) : doh(name, 'CNAME', cname);
  };
  const fetchImpl = async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const parsed = new URL(url);
    const type = parsed.searchParams.get('type');
    if (parsed.origin === 'https://cloudflare-dns.com' && parsed.pathname === '/dns-query') {
      return cloudflare ? cloudflare(url, type) : json(answer(url, type));
    }
    if (parsed.origin === 'https://dns.google' && parsed.pathname === '/resolve') {
      return google ? google(url, type) : json(answer(url, type));
    }
    if (url === page) {
      if (typeof pageAnswer === 'function') return pageAnswer(init);
      return pageAnswer ?? html('<html><body></body></html>');
    }
    throw new Error('Unexpected request: ' + url);
  };
  return { fetchImpl, calls };
}

async function run(net, extra = {}) {
  const {ownershipRows} = await import('../taken/ownership.mjs');
  return ownershipRows({domain,record:{ldhName:domain},registryUrl,registrarUrl,checkedAt,fetchImpl:net.fetchImpl,...extra});
}
const rowFor = (rows, label) => rows.find(r => r.label === label);
function holder(fields) {
  return {ldhName:domain,entities:[{roles:['registrant'],vcardArray:['vcard',fields]}]};
}

test('a matching buy-now listing leads to the marketplace, site and public registrar contact form in order', async () => {
  const net = network({page:html('<h1>example.com is for sale</h1><b>Buy now: $2,500</b><a href="https://www.afternic.com/forsale/example.com">Listing</a><a href="/contact">Contact</a>')});
  const registrarRecord = holder([['org',{},'text','Example Studio'],['contact-uri',{},'uri','https://registrar.example/contact/example.com']]);
  const result = await run(net,{registrarRecord});
  assert.match(result.saleRows[0].text,/Afternic/);
  assert.match(rowFor(result.saleRows,'Asking price').text,/\$2,500/);
  assert.match(rowFor(result.ownerRows,'Registrant organisation').text,/Example Studio/);
  assert.deepEqual(result.contactRows.map(r=>r.label),['Marketplace','Site contact','Owner contact','Broker','Payment']);
  assert.equal(result.contactRows[2].links[0].url,'https://registrar.example/contact/example.com');
  for(const {init} of net.calls) {
    assert.equal(init.mode,'cors');
    assert.equal(init.credentials,'omit');
    assert.equal(init.referrerPolicy,'no-referrer');
    assert.equal(init.cache,'no-store');
    assert.equal(init.method,'GET');
  }
  assert.equal(net.calls.filter(c=>c.url===page).length,1);
});

test('a CNAME parking signal survives blocked HTML, with its own evidence and no invented owner or price',async()=>{
  const net=network({cname:['park.bodis.com'], page:()=>{throw new TypeError('Blocked by CORS.');}});
  const result=await run(net,{registrarRecord:holder([['org',{},'text','REDACTED FOR PRIVACY'],['fn',{},'text','Private contact']])});
  const signal=rowFor(result.saleRows,'Sale signal');
  assert.match(signal.text,/Bodis parking/);
  assert.match(signal.url,/type=CNAME/);
  assert.match(rowFor(result.ownerRows,'Owner type').text,/Parked/);
  assert.equal(result.saleRows.at(-1).links[0].label,'Check the page');
  assert.doesNotMatch(JSON.stringify(result),/Private contact|asking price|listed for sale/i);
});

test('the domain website can list its own price, while product prices, installments and other names are ignored',async()=>{
  const sale='example.com is for sale. Buy now: $1,400';
  const own=await run(network({page:html(sale)}));
  assert.match(rowFor(own.saleRows,'Asking price').text,/\$1,400/);
  for (const body of ['Shop example.com. Buy now: $29',sale+' per month',
    'another.com is for sale. Buy now: $1,400',sale+' but no longer listed',
    '<script>'+sale+'</script><a href="https://dan.com/buy-domain/another.com">Another listing</a>']) {
    const result=await run(network({page:html(body)}));
    assert.doesNotMatch(JSON.stringify(result.saleRows),/Buy now for \$/);
  }
});

test('a redirected page counts only for the matching domain on an identified marketplace',async()=>{
  async function from(url, body) {
    const response=html(body); Object.defineProperty(response,'url',{value:url});
    return run(network({page:response}));
  }
  const offer='example.com is for sale. Buy now for $4,000';
  const genuine=await from('https://www.godaddy.com/forsale/example.com',offer);
  assert.match(genuine.saleRows[0].text,/GoDaddy/);
  for(const url of ['https://www.godaddy.com/forsale/another.com','https://other.example/']) {
    const ignored=await from(url,offer);
    assert.equal(ignored.contactRows.some(r=>r.label==='Marketplace'),false);
  }
});
