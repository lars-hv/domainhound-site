import { suffixRules } from './registry-suffixes.mjs';

const bootstrap = 'https://data.iana.org/rdap/dns.json';
const search = '/#search';
const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const special = new Set('localhost local test example invalid internal onion arpa home lan corp intranet private localdomain'.split(' '));
const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// Match the registry portion, including wildcard and exception rules from the ICANN list.
export function parseDomain(input) {
  const raw = typeof input === 'string' ? input.trim().replace(/\.$/, '') : '';
  if (!raw || raw.length > 253 || /[\s/:@?#%\[\]\\]/u.test(raw)) throw new TypeError('Enter a name or domain.');
  let host = new URL('https://' + raw).hostname.toLowerCase().replace(/\.$/, '');
  if (special.has(host) && host !== 'example') throw new TypeError('Enter a public domain.');
  if (!host.includes('.')) host += '.com';
  const parts = host.split('.');
  const ending = parts.at(-1);
  if (host.length > 253 || !parts.every(p => label.test(p)) || !/^(?:[a-z]{2,63}|xn--[a-z0-9-]+)$/.test(ending) || special.has(ending))
    throw new TypeError('Enter a valid public domain.');
  let suffixLength = 1;
  for (let i = 0; i < parts.length - 1; i++) {
    const suffix = parts.slice(i).join('.');
    if (suffixRules.has('!' + suffix)) { suffixLength = parts.length - i - 1; break; }
    if (suffixRules.has(suffix) || suffixRules.has('*.' + parts.slice(i + 1).join('.'))) {
      suffixLength = parts.length - i;
      break;
    }
  }
  if (parts.length === suffixLength + 2 && parts[0] === 'www') return parts.slice(1).join('.');
  if (parts.length !== suffixLength + 1) throw new TypeError('Enter the registrable domain without a subdomain.');
  return host;
}

function publicHttps(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
        url.hostname.includes('.') && /^[a-z0-9.-]+$/i.test(url.hostname) &&
        /[a-z]/i.test(url.hostname.split('.').at(-1)) && !special.has(url.hostname.split('.').at(-1))) return url;
  } catch { /* Malformed public records can omit a link. */ }
  return null;
}

async function readJson(url, fetchImpl, signal, accept) {
  const deadline = AbortSignal.timeout(6500);
  const requestSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const response = await fetchImpl(url, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store',
    referrerPolicy: 'no-referrer', redirect: 'error', headers: { Accept: accept }, signal: requestSignal });
  const jsonType = /^application\/(?:rdap\+|problem\+)?json(?:\s*;|$)/i.test(response.headers.get('content-type') || '');
  const text = jsonType ? await response.text() : '';
  const body = text.length > 0 && text.length < 1_000_000 ? JSON.parse(text) : null;
  return { status: response.status, body, emptyRdap: !text && /^application\/rdap\+json\b/i.test(response.headers.get('content-type') || '') };
}

function domainRecord(body, domain) {
  return body?.objectClassName === 'domain' && body.ldhName?.toLowerCase() === domain;
}

function referralFor(record, domain) {
  for (const link of record.links || []) {
    if (link.rel !== 'related' || link.type !== 'application/rdap+json') continue;
    const url = publicHttps(link.href);
    if (url && !url.search && !url.hash && url.pathname.toLowerCase().endsWith('/domain/' + domain)) return url.href;
  }
  return null;
}

function dates(record, at) {
  function event(action) {
    const item = record.events?.find(e => e.eventAction === action);
    const ms = Date.parse(item?.eventDate);
    return Number.isFinite(ms) ? new Date(ms) : null;
  }
  const start = event('registration'), end = event('expiration'), now = new Date(at);
  const ageDays = start ? Math.max(0, Math.floor((Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate()) -
    Date.UTC(start.getUTCFullYear(),start.getUTCMonth(),start.getUTCDate())) / 86400000)) : 0;
  let years = start ? now.getUTCFullYear() - start.getUTCFullYear() : 0;
  if (start && (now.getUTCMonth() < start.getUTCMonth() ||
      (now.getUTCMonth() === start.getUTCMonth() && now.getUTCDate() < start.getUTCDate()))) years--;
  const age = years > 0 ? years + (years === 1 ? ' year ago' : ' years ago') :
    ageDays === 0 ? 'today' : ageDays + (ageDays === 1 ? ' day ago' : ' days ago');
  const registered = start && start <= now ? 'Taken ' + age + ', on ' + dateFormat.format(start) + '.' : 'Registration date unavailable.';
  const statuses = (record.status || []).map(s => String(s).toLowerCase().replace(/[\s_-]/g, ''));
  let timing = end ? 'Registry expiry ' + dateFormat.format(end) + '.' : 'Expiry date unavailable.';
  if (statuses.includes('redemptionperiod')) timing += ' The owner can still restore it during redemption.';
  else if (statuses.includes('pendingdelete')) timing += ' Pending deletion. It may become available after the registry releases it.';
  else if (statuses.includes('expired') || (end && end <= now)) timing += ' The owner may still renew. A release date is unconfirmed.';
  let registration = null;
  if (start && start <= now) {
    const year = start.getUTCFullYear();
    const anniversary = Date.UTC(year + 1, start.getUTCMonth(), start.getUTCDate());
    const checkDay = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    registration = { date: dateFormat.format(start), days: ageDays, year, olderThanOneYear: checkDay > anniversary };
  }
  return { registered, timing, registration };
}

const pricePage = 'https://www.spaceship.com/domain-search/pricing/';
// Regular registration examples from the public shop, in USD. Includes dated promotions.
const catalog = {
  com: [9.48,10.68], net: [11.20,11.20], ai: [79.98,79.98], io: [31.98,51.75],
  me: [8.70,15.53], co: [3.11,31.05], dev: [8.28,12.42], app: [8.28,14.49], si: [10.98,11.98],
};
async function freePrice(domain, checkedAt, premium, fetchImpl, signal) {
  const suffix = domain.split('.').slice(1).join('.');
  let checked = ['com', 'net'].includes(suffix) ? '2026-12-01T00:27:00Z' : '2026-11-24T18:15:47Z';
  let source = 'Spaceship price list', url = pricePage;
  let price = catalog[suffix];
  if (Date.parse(checkedAt) - Date.parse(checked) >= 45 * 86400000) price = null;
  if (!premium && !price) {
    // Only the public price table is requested. No search term is sent to the shop.
    const feed = 'https://api.porkbun.com/api/json/v3/pricing/get';
    try {
      const { status, body } = await readJson(feed, fetchImpl, signal, 'application/json');
      const offer = body?.status === 'SUCCESS' && body.pricing?.[suffix];
      const amounts = [Number(offer?.registration), Number(offer?.renewal)];
      if (status === 200 && amounts.every(n => Number.isFinite(n) && n > 0)) {
        price = amounts;
        checked = checkedAt;
        source = 'Porkbun price list';
        url = 'https://porkbun.com/products/domains';
      }
    } catch (error) { if (signal?.aborted) throw error; }
  }
  const showPrice = !premium && price;
  const text = showPrice ? 'Standard .' + suffix + ' list price: $' + price[0].toFixed(2) + ' first year, $' + price[1].toFixed(2) + ' renewal (USD). Confirm this name’s price at checkout.' :
    'Exact price unavailable. Check this name’s price and availability in Domain Hound search.';
  const offer = showPrice ? {
    shop: source.replace(' price list', ''), firstYear: price[0].toFixed(2), renewal: price[1].toFixed(2),
    checked: dateFormat.format(new Date(checked)),
  } : null;
  return { label: 'Registration price', offer, text, source: showPrice ? source : 'Domain Hound search',
    url: showPrice ? url : search, checkedAt: showPrice ? checked : checkedAt, links: [{ label: 'Check the price and buy', url: search }] };
}

export async function lookup(input, { signal, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  signal?.throwIfAborted();
  const domain = parseDomain(input);
  const tld = domain.split('.').at(-1);
  const checkedAt = new Date(typeof now === 'function' ? now() : now).toISOString();
  const row = (label,text,source,url) => ({label,text,source,url,checkedAt});
  let url = bootstrap, source = 'IANA registry directory';
  function unknown(text) {
    const entry = row('Availability',text,source,url);
    entry.links = [{label:'Open ICANN Lookup',url:'https://lookup.icann.org/en/lookup?name=' + domain}];
    return {domain,state:'unknown',rows:[entry]};
  }
  let record;
  try {
    let base;
    if (['com','net'].includes(tld)) base = 'https://rdap.verisign.com/' + tld + '/v1/';
    else {
      const directory = await readJson(bootstrap,fetchImpl,signal,'application/json');
      if (directory.status !== 200) return unknown('Couldn’t read the registry directory.');
      const service = directory.body?.services?.find(([endings]) => endings.includes(tld));
      base = service?.[1]?.find(value => publicHttps(value));
      if (!base) return unknown('No public HTTPS registry lookup listed for .' + tld + '.');
    }
    url = new URL('domain/' + domain,base.replace(/\/?$/, '/')).href;
    source = 'Registry · ' + new URL(url).hostname;
    const {status,body,emptyRdap} = await readJson(url,fetchImpl,signal,'application/rdap+json');
    const verisign = ['com','net'].includes(tld);
    if (status === 404 && ((verisign && emptyRdap) || body?.errorCode === 404)) {
      const notice = JSON.stringify([body?.title,body?.description,body?.remarks,body?.notices]);
      if (/reserved|blocked|not available for registration/i.test(notice)) return unknown('The registry flags this name as restricted.');
      return {domain,state:'free', rows:[
        row('Availability','No registry record. The shop confirms whether you can register it.',source,url),
        await freePrice(domain,checkedAt,/premium/i.test(notice),fetchImpl,signal),
      ]};
    }
    if (status === 429) return unknown('The registry rate limit was reached. Try again later.');
    if (status !== 200 || !domainRecord(body,domain)) return unknown('The registry did not return a matching record.');
    record = body;
  } catch (error) {
    if (signal?.aborted) throw error;
    return unknown('Couldn’t read the registry from this browser.');
  }
  let registrarRecord = null;
  const registrarUrl = referralFor(record,domain);
  if (registrarUrl && registrarUrl !== url) {
    try {
      const {status,body} = await readJson(registrarUrl,fetchImpl,signal,'application/rdap+json');
      if (status === 200 && domainRecord(body,domain)) registrarRecord = body;
    } catch (error) { if (signal?.aborted) throw error; }
  }
  const { ownershipRows } = await import('./ownership.mjs');
  const {saleRows, ownerRows, contactRows} = await ownershipRows({domain,record,registrarRecord,registryUrl:url,registrarUrl,fetchImpl,signal,checkedAt});
  const { registered, timing, registration } = dates(record,checkedAt);
  return {domain,state:'taken',registration,rows:[row('Availability','Taken.',source,url), ...saleRows,...ownerRows,
    row('Current registration',registered,source,url),row('Expiry',timing,source,url), ...contactRows]};
}
