// Sale, owner and contact evidence for one taken domain, read from public data in the buyer's browser.
// Network use: public DNS-over-HTTPS (Cloudflare, then Google) and exactly one GET of https://<domain>/.
// The page is read as text only: nothing on it runs, loads or is inserted anywhere.

const DNS_TIMEOUT_MS = 4000;
const PAGE_TIMEOUT_MS = 6000;
const DNS_MAX_BYTES = 64 * 1024;
const PAGE_MAX_BYTES = 512 * 1024;
const LIVE_TEXT_CHARS = 200;

const PROVIDER_SOURCES = {
  afternic: 'https://www.afternic.com/sales-landers',
  atom: 'https://www.atom.com/help/article/sellers-how-to-update-your-name-servers',
  sedo: 'https://sedo.com/services/parking/GoDaddy.pdf',
};

const RESOLVERS = [
  { name: 'Cloudflare', url: (name, type) =>
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}` },
  { name: 'Google', url: (name, type) =>
    `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}` },
];
const TYPE_CODES = { NS: 2, CNAME: 5 };

// Name server or CNAME targets under these domains. Matching is by registrable suffix, so a provider's
// exact host names may change without breaking the signal. 'lander' = a for-sale page service,
// 'parking' = ad parking, 'hosting' = a site builder or app host (a sign the name is in use).
const DNS_PROVIDERS = [
  { suffix: 'afternic.com', provider: 'Afternic (GoDaddy)', kind: 'lander', source: PROVIDER_SOURCES.afternic },
  { suffix: 'dan.com', provider: 'Dan.com', kind: 'lander' },
  { suffix: 'smartname.com', provider: 'GoDaddy Aftermarket', kind: 'lander' },
  { suffix: 'uniregistrymarket.link', provider: 'GoDaddy Aftermarket', kind: 'lander' },
  { suffix: 'squadhelp.com', provider: 'Atom', kind: 'lander', source: 'https://www.atom.com/help/article/how-to-verify-your-standard-premium-domains' },
  { suffix: 'atom.com', provider: 'Atom', kind: 'lander', source: PROVIDER_SOURCES.atom },
  { suffix: 'hugedomains.com', provider: 'HugeDomains', kind: 'lander' },
  { suffix: 'sedoparking.com', provider: 'Sedo', kind: 'parking', source: PROVIDER_SOURCES.sedo },
  { suffix: 'bodis.com', provider: 'Bodis', kind: 'parking' },
  { suffix: 'parkingcrew.net', provider: 'ParkingCrew', kind: 'parking' },
  { suffix: 'above.com', provider: 'Above.com', kind: 'parking' },
  { suffix: 'myshopify.com', provider: 'Shopify', kind: 'hosting' },
  { suffix: 'vercel-dns.com', provider: 'Vercel', kind: 'hosting' },
  { suffix: 'vercel.app', provider: 'Vercel', kind: 'hosting' },
  { suffix: 'netlify.app', provider: 'Netlify', kind: 'hosting' },
  { suffix: 'github.io', provider: 'GitHub Pages', kind: 'hosting' },
  { suffix: 'squarespace.com', provider: 'Squarespace', kind: 'hosting' },
  { suffix: 'wixdns.net', provider: 'Wix', kind: 'hosting' },
  { suffix: 'webflow.io', provider: 'Webflow', kind: 'hosting' },
  { suffix: 'pages.dev', provider: 'Cloudflare Pages', kind: 'hosting' },
  { suffix: 'herokudns.com', provider: 'Heroku', kind: 'hosting' },
  { suffix: 'ghs.googlehosted.com', provider: 'Google Sites', kind: 'hosting' },
];

// Marketplace listing pages that name one domain. A link counts only on the exact host (or www.),
// over https, with the path or query naming this domain.
const MARKETPLACES = [
  { provider: 'Afternic', host: 'afternic.com', match: (url, d) => pathName(url, /^\/(?:forsale|domain)\/([^/]+)\/?$/i) === d },
  { provider: 'GoDaddy', host: 'godaddy.com', match: (url, d) => pathName(url, /^\/forsale\/([^/]+)\/?$/i) === d },
  { provider: 'Dan.com', host: 'dan.com', match: (url, d) => pathName(url, /^\/buy-domain\/([^/]+)\/?$/i) === d },
  { provider: 'Sedo', host: 'sedo.com', match: (url, d) =>
    /^\/search\/details\/?$/i.test(url.pathname) && lower(url.searchParams.get('domain')) === d },
  { provider: 'HugeDomains', host: 'hugedomains.com', match: (url, d) => {
    if (!/^\/domain_profile\.cfm$/i.test(url.pathname)) return false;
    const name = lower(url.searchParams.get('d'));
    const ending = lower(url.searchParams.get('e'));
    return name === d || (!!ending && `${name}.${ending}` === d);
  } },
  { provider: 'DomainMarket', host: 'domainmarket.com', match: (url, d) => pathName(url, /^\/buynow\/([^/]+)\/?$/i) === d },
  // Atom lists names by brand, so the label must equal this domain's name and the link must sit on this domain's own page.
  { provider: 'Atom', host: 'atom.com', match: (url, d) => pathName(url, /^\/name\/([^/]+)\/?$/i) === d.slice(0, -4) && d.endsWith('.com') },
];
const SALE_PATTERNS = [
  /\bth(?:is|e)\s+domain(?:\s+name)?\s+(?:is|may\s+be|might\s+be|could\s+be)\s+(?:for\s+sale|available\s+for\s+(?:purchase|sale))/i,
  /\b(?:buy|purchase|make\s+an\s+offer\s+(?:on|for)|inquire\s+about|enquire\s+about)\s+th(?:is|e)\s+domain\b/i,
  /\bdomain(?:\s+name)?\s+(?:is\s+)?for\s+sale\b/i,
];
const PARKING_TEXT = /\b(?:related\s+searches|related\s+links|sponsored\s+listings|this\s+(?:web\s*page|domain)\s+is\s+parked|parked\s+free|domain\s+parking)\b/i;
const CONTACT_PATH = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?(?:contact|contact-us|kontakt|get-in-touch)(?:\/|\.html?)?$/i;
const PRICE = /(?:US\$|\$|USD\s?|€|EUR\s?|£|GBP\s?)\s?(\d{1,3}(?:[,.  ]\d{3})+|\d{2,7})(?:[.,]\d{2})?(?!\d)/g;
const REDACTED_ORG = /redacted|not\s+disclosed|data\s+protected|non-public|statutory\s+masking|gdpr|hidden/i;
const PRIVACY_ORG = /privacy|proxy|whoisguard|whois\s*protect|identity\s*protect|domain\s*protection|private\s+by\s+design|withheld/i;

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

function lower(value) {
  return typeof value === 'string' ? value.trim().toLowerCase().replace(/\.$/, '') : '';
}

function validHost(value) {
  const host = lower(value);
  if (!host || host.length > 253) return '';
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every(label => LABEL.test(label))) return '';
  return /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(labels.at(-1)) ? host : '';
}

function pathName(url, pattern) {
  try {
    const match = pattern.exec(decodeURIComponent(url.pathname));
    return match ? lower(match[1]) : null;
  } catch {
    return null;
  }
}

function under(host, suffix) {
  return host === suffix || host.endsWith('.' + suffix);
}

function utc(value) {
  const date = value ? new Date(value) : new Date();
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function clean(value, max = 120) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

// Only https links without credentials or odd ports leave this module.
export function secureUrl(value, base) {
  try {
    const url = new URL(value, base);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && validHost(url.hostname)
      ? url.href : null;
  } catch {
    return null;
  }
}

function row(label, text, source, url, checkedAt, links = []) {
  const safeLinks = links
    .map(link => ({ label: link.label, url: secureUrl(link.url) }))
    .filter(link => link.url);
  const out = { label, text, source, url: secureUrl(url) || '', checkedAt };
  if (safeLinks.length) out.links = safeLinks;
  return out;
}

function abortError(signal) {
  return signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
}

function deadline(signal, ms) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(new DOMException('Timed out', 'TimeoutError')); }, ms);
  const forward = () => controller.abort(abortError(signal));
  if (signal?.aborted) forward();
  else signal?.addEventListener?.('abort', forward, { once: true });
  return {
    signal: controller.signal,
    timedOut: () => timedOut,
    done() { clearTimeout(timer); signal?.removeEventListener?.('abort', forward); },
  };
}

const REQUEST = { method: 'GET', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' };

async function readLimited(response, max) {
  const reader = response.body?.getReader?.();
  if (!reader) {
    const text = String(await response.text());
    return { text: text.slice(0, max), truncated: text.length > max };
  }
  const chunks = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > max) {
      chunks.push(value.subarray(0, max - size));
      size = max;
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return { text: new TextDecoder('utf-8').decode(bytes), truncated };
}

// --- DNS ----------------------------------------------------------------------------------------

function parseDoh(data, name, type) {
  const code = TYPE_CODES[type];
  if (!data || typeof data !== 'object' || ![0, 3].includes(data.Status)) return null;
  const question = Array.isArray(data.Question) ? data.Question : [];
  if (question.length !== 1 || lower(question[0]?.name) !== name || question[0]?.type !== code) return null;
  const answers = Array.isArray(data.Answer) ? data.Answer : [];
  const values = answers
    .filter(answer => lower(answer?.name) === name && answer?.type === code)
    .map(answer => validHost(answer.data))
    .filter(Boolean);
  return { status: data.Status, values: [...new Set(values)].sort() };
}

async function dohQuery(fetchImpl, name, type, signal) {
  for (const resolver of RESOLVERS) {
    const url = resolver.url(name, type);
    const limit = deadline(signal, DNS_TIMEOUT_MS);
    try {
      const response = await fetchImpl(url, {
        ...REQUEST, redirect: 'error', headers: { accept: 'application/dns-json' }, signal: limit.signal,
      });
      if (!response?.ok) continue;
      const { text, truncated } = await readLimited(response, DNS_MAX_BYTES);
      if (truncated) continue;
      const parsed = parseDoh(JSON.parse(text), name, type);
      if (parsed) return { ...parsed, resolver: resolver.name, url, checkedAt: utc() };
    } catch {
      if (signal?.aborted) throw abortError(signal);
    } finally {
      limit.done();
    }
  }
  return null;
}

function providerFor(host) {
  return DNS_PROVIDERS.find(entry => under(host, entry.suffix)) || null;
}

// --- Page ---------------------------------------------------------------------------------------

async function readPage(fetchImpl, domain, signal) {
  const url = `https://${domain}/`;
  const limit = deadline(signal, PAGE_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      ...REQUEST, redirect: 'follow', headers: { accept: 'text/html' }, signal: limit.signal,
    });
    const finalUrl = secureUrl(response.url || url);
    const destination = finalUrl && new URL(finalUrl);
    const marketplace = destination && marketplaceLink(destination, domain);
    if (!destination || (!marketplace && ![domain, 'www.' + domain].includes(destination.hostname))) {
      await response.body?.cancel?.();
      return { state: 'redirect', url, checkedAt: utc() };
    }
    if (!response.ok) return { state: 'status', status: response.status, url, checkedAt: utc() };
    const type = response.headers?.get?.('content-type') || '';
    if (!/^(?:text\/html|application\/xhtml\+xml)(?:;|$)/i.test(type)) {
      response.body?.cancel?.().catch(() => {});
      return { state: 'not-html', url, checkedAt: utc() };
    }
    const { text, truncated } = await readLimited(response, PAGE_MAX_BYTES);
    return { state: 'read', html: text, truncated, url: finalUrl, marketplace, checkedAt: utc() };
  } catch {
    if (signal?.aborted) throw abortError(signal);
    return { state: limit.timedOut() ? 'timeout' : 'blocked', url, checkedAt: utc() };
  } finally {
    limit.done();
  }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+|#39);/gi, (all, code) => {
    const key = code.toLowerCase();
    if (key in ENTITIES) return ENTITIES[key];
    const n = key.startsWith('#x') ? parseInt(key.slice(2), 16) : key.startsWith('#') ? parseInt(key.slice(1), 10) : NaN;
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });
}

function attribute(attrs, name) {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(attrs);
  return match ? decodeEntities(match[1] ?? match[2] ?? match[3] ?? '') : null;
}

function singlePrice(text) {
  const amounts = new Map();
  for (const match of text.matchAll(PRICE)) {
    const value = match[0].replace(/\s/g, '');
    if (!amounts.has(value)) amounts.set(value, clean(match[0], 24));
  }
  return amounts.size === 1 ? [...amounts.values()][0] : null;
}

function marketplaceLink(url, domain) {
  const market = MARKETPLACES.find(item => [item.host, 'www.' + item.host].includes(url.hostname));
  return market && secureUrl(url.href) && market.match(url, domain) ? {provider:market.provider,url:url.href} : null;
}

function analyzePage(html, domain, base, marketplace) {
  const raw = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|template|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const visible = decodeEntities(raw
    .replace(/<(script|style|template|svg|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

  const anchors = [];
  for (const match of raw.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    const href = secureUrl(attribute(match[1], 'href') || '', base);
    if (href) anchors.push({ href, text: clean(decodeEntities(match[2].replace(/<[^>]*>/g, ' ')), 80) });
  }
  const linkedListing = anchors.map(anchor => marketplaceLink(new URL(anchor.href),domain)).find(Boolean);
  const saleText = SALE_PATTERNS.some(pattern => pattern.test(visible)) ||
    new RegExp(`\\b${domain.replace(/[.\-]/g, '\\$&')}\\s+(?:is|may\\s+be)\\s+for\\s+sale\\b`, 'i').test(visible);
  const parkingText = PARKING_TEXT.test(visible);
  const mentionsDomain = visible.toLowerCase().split(/[^a-z0-9.-]+/).some(word => lower(word) === domain);
  const buyNow = /\bbuy\s*(?:it\s*)?now\s*(?:for|at|:)?\s*((?:US\$|USD|EUR|GBP|[$€£])\s*[\d][\d ,.]*[\d]|[$€£]\d)/i.exec(visible);
  const unavailable = /(?:no longer|not|isn’t) (?:listed|available|for sale)|listing (?:removed|expired)/i.test(visible);
  const listing = unavailable ? null : (linkedListing || (marketplace && mentionsDomain && (saleText || buyNow) ? marketplace : null));
  const price = !unavailable && mentionsDomain && (listing || saleText) && buyNow && !/\b(?:monthly|installments?|per month)\b|\/mo\b/i.test(visible) &&
    singlePrice(visible) ? buyNow[1].trim() : null;

  let contact = null;
  for (const anchor of anchors) {
    if (/^\s*(?:mailto|tel|javascript):/i.test(anchor.href)) continue;
    const href = secureUrl(anchor.href, base);
    if (!href) continue;
    const url = new URL(href);
    const host = lower(url.hostname);
    if (host !== domain && host !== 'www.' + domain) continue;
    if (CONTACT_PATH.test(url.pathname) || /^contact\b/i.test(anchor.text)) { contact = href; break; }
  }

  return {
    listing, saleText: !unavailable && saleText, parkingText, price, contact,
    live: visible.length >= LIVE_TEXT_CHARS && !parkingText && !saleText && !listing,
  };
}

// --- RDAP ---------------------------------------------------------------------------------------

function forDomain(record, domain) {
  if (!record || typeof record !== 'object') return null;
  return !record.ldhName || lower(record.ldhName) === domain ? record : null;
}

function topEntities(record, role) {
  return (Array.isArray(record?.entities) ? record.entities : [])
    .filter(entity => Array.isArray(entity?.roles) && entity.roles.includes(role));
}

function vcard(entity, property) {
  const card = entity?.vcardArray?.[1];
  if (!Array.isArray(card)) return '';
  const item = card.find(entry => Array.isArray(entry) && entry[0] === property);
  let value = item?.[3];
  if (Array.isArray(value)) value = value.filter(part => typeof part === 'string' && part).join(' ');
  return typeof value === 'string' ? value : '';
}

function registrarOf(records) {
  for (const record of records) {
    const entity = topEntities(record, 'registrar')[0];
    const name = clean(vcard(entity, 'fn'), 100);
    if (!name || /@/.test(name)) continue;
    const id = (entity.publicIds || []).find(p => /iana/i.test(p?.type || ''))?.identifier;
    const about = (entity.links || []).find(link => link?.rel === 'about' && secureUrl(link.href))?.href;
    const website = secureUrl(about || vcard(entity, 'url'));
    return { name, id: /^\d{1,6}$/.test(String(id ?? '')) ? String(id) : '', website };
  }
  return null;
}

// Organisation name only. Personal names, emails, phones and addresses are never read.
function registrantOf(records) {
  let seen = false;
  for (const record of records) {
    const entity = topEntities(record, 'registrant')[0];
    const redacted = (Array.isArray(record.redacted) ? record.redacted : [])
      .some(item => /registrant\s+organi[sz]ation/i.test(item?.name?.description || item?.name?.type || ''));
    if (!entity && !redacted) continue;
    seen = true;
    const org = clean(vcard(entity, 'org'), 120);
    if (!org) { if (redacted) return { kind: 'redacted' }; continue; }
    if (REDACTED_ORG.test(org)) return { kind: 'redacted' };
    if (/@|https?:|\d{6,}/.test(org)) continue;
    if (PRIVACY_ORG.test(org)) return { kind: 'privacy', name: org };
    return { kind: 'org', name: org };
  }
  return seen ? { kind: 'none' } : null;
}

function rdapNameservers(record) {
  return [...new Set((Array.isArray(record?.nameservers) ? record.nameservers : [])
    .map(ns => validHost(ns?.ldhName)).filter(Boolean))].sort();
}

function onHold(record) {
  return (Array.isArray(record?.status) ? record.status : []).some(s => /(?:client|server)\s*hold/i.test(String(s)));
}

// --- Rows ---------------------------------------------------------------------------------------

export async function ownershipRows({
  domain, record, registrarRecord, registryUrl, registrarUrl, fetchImpl = globalThis.fetch, signal, checkedAt,
} = {}) {
  const name = validHost(domain);
  const empty = { saleRows: [], ownerRows: [], contactRows: [] };
  if (!name || typeof fetchImpl !== 'function') return empty;
  if (signal?.aborted) throw abortError(signal);

  const rdapAt = utc(checkedAt);
  const registry = forDomain(record, name);
  const registrarData = forDomain(registrarRecord, name);
  const rdapSources = [
    registrarData && { record: registrarData, source: 'Registrar RDAP', url: registrarUrl },
    registry && { record: registry, source: 'Registry RDAP', url: registryUrl },
  ].filter(Boolean);

  const [ns, apex, www, page] = await Promise.all([
    dohQuery(fetchImpl, name, 'NS', signal),
    dohQuery(fetchImpl, name, 'CNAME', signal),
    dohQuery(fetchImpl, 'www.' + name, 'CNAME', signal),
    readPage(fetchImpl, name, signal),
  ]);
  const seen = page.state === 'read' ? analyzePage(page.html, name, page.url, page.marketplace) : null;
  const site = {source:'Domain website',url:page.url,checkedAt:page.checkedAt};
  const rdap = rdapSources[0] || {source:'Registry RDAP',url:registryUrl,checkedAt:rdapAt};
  const evidence = (label,text,origin,links) => row(label,text,origin.source,origin.url,origin.checkedAt || rdapAt,links);
  const signals = [];
  for (const reply of [ns,apex,www].filter(Boolean)) {
    for (const host of reply.values) {
      const provider = providerFor(host);
      if (provider) signals.push({provider,source:'Public DNS · ' + reply.resolver,url:reply.url,checkedAt:reply.checkedAt});
    }
  }
  if (!ns) {
    for (const item of rdapSources) {
      for (const server of rdapNameservers(item.record)) {
        const provider = providerFor(server);
        if (provider) signals.push({...item,provider,checkedAt:rdapAt});
      }
    }
  }
  const market = signals.find(s => s.provider.kind === 'lander');
  const parking = signals.find(s => s.provider.kind === 'parking');
  const hosting = signals.find(s => s.provider.kind === 'hosting');
  const saleRows = [], ownerRows = [], contactRows = [];
  const checkPage = [{label:'Check the page',url:page.url}];
  if (seen?.listing || seen?.saleText) {
    const offer = seen.listing ? 'The site links to a ' + seen.listing.provider + ' listing.' : 'The site displays a domain sale notice.';
    saleRows.push(evidence('For sale',offer,site,seen.listing ? [{label:'View listing',url:seen.listing.url}] : checkPage));
    saleRows.push(evidence('Asking price',seen.price ? 'Buy now for ' + seen.price + '. Confirm with the seller.' : 'No clear buy-now price on the page.',site));
  } else {
    const signal = market || parking;
    if (signal) {
      const provider = signal.provider;
      const text = provider.kind === 'lander' ? 'DNS points to ' + provider.provider + ' sales landers. A listing is unconfirmed.' :
        'DNS points to ' + provider.provider + ' parking. Sale status is unknown.';
      saleRows.push(evidence('Sale signal',text,signal,provider.source ? [{label:'Provider guide',url:provider.source}] : []));
    }
    const text = seen ? (page.truncated ? 'No sale notice in the part of the page we could read.' : 'No sale notice found on the page.') :
      'Couldn’t read a sale notice or price from this browser.';
    saleRows.push(evidence('Sale page',text,site,checkPage));
  }

  let use = 'Owner type unknown.', useSource = rdap;
  if (seen?.listing || seen?.saleText) {
    use = 'A seller is advertising the domain. The seller’s business type is unconfirmed.'; useSource = site;
  } else if (parking || market || seen?.parkingText) {
    use = market ? 'Marketplace parking. A domain investor may hold the name.' : 'Parked. The holder’s identity is unconfirmed.';
    useSource = market || parking || site;
  } else if (seen?.live || hosting) {
    use = 'Appears to be in use by a business or project.'; useSource = seen?.live ? site : hosting;
  } else if ((ns?.status === 3 || onHold(registry)) && !seen?.live) {
    use = 'Possibly unused. No active website confirmed.'; useSource = onHold(registry) ? {source:'Registry RDAP',url:registryUrl} : {source:'Public DNS · ' + ns.resolver,url:ns.url,checkedAt:ns.checkedAt};
  }
  ownerRows.push(evidence('Owner type',use,useSource));
  const registrarDataSource = rdapSources.find(item => registrarOf([item.record]));
  const registrar = registrarDataSource && registrarOf([registrarDataSource.record]);
  ownerRows.push(evidence('Registrar',registrar?.name || 'Not listed in the public record.',registrarDataSource || rdap));
  if (registrar && /namebright|turncommerce/i.test(registrar.name)) {
    ownerRows.push(evidence('Aftermarket link','NameBright manages HugeDomains listings. This registrar also serves other owners.',
      {source:'HugeDomains',url:'https://www.hugedomains.com/namebright.cfm'}));
  }
  const holderSource = rdapSources.find(item => registrantOf([item.record])?.kind === 'org') ||
    rdapSources.find(item => registrantOf([item.record]));
  const holder = holderSource && registrantOf([holderSource.record]);
  const who = holder?.kind === 'org' ? holder.name : holder?.kind === 'privacy' ? 'Hidden behind ' + holder.name + '.' : 'Not publicly disclosed.';
  ownerRows.push(evidence('Registrant organisation',who,holderSource || rdap));

  if (seen?.listing) contactRows.push(evidence('Marketplace','Use the listing to ask about the name.',site,[{label:'Contact seller at ' + seen.listing.provider,url:seen.listing.url}]));
  if (seen?.contact) contactRows.push(evidence('Site contact','The website publishes a contact page.',site,[{label:'Open contact page',url:seen.contact}]));
  for (const item of rdapSources) {
    const registrant = topEntities(item.record,'registrant')[0];
    const form = secureUrl(vcard(registrant,'contact-uri')) || secureUrl(registrant?.contactURI);
    if (form) {
      contactRows.push(evidence('Owner contact','The registration record provides a contact form.',item,[{label:'Open owner contact form',url:form}]));
      break;
    }
  }
  if (!contactRows.some(r => r.label === 'Owner contact') && registrar) {
    const href = registrar.website || 'https://lookup.icann.org/en/lookup?name=' + name;
    contactRows.push(evidence('Registrar contact','Ask ' + registrar.name + ' about forwarding a message.',registrarDataSource,[{label:registrar.website ? 'Visit registrar' : 'Find registrar details',url:href}]));
  }
  const broker = 'https://www.godaddy.com/domains/domain-broker';
  contactRows.push(evidence('Broker','If direct contact fails, a broker can approach the owner for a fee.',{source:'GoDaddy Domain Broker',url:broker},[{label:'View broker service',url:broker}]));
  contactRows.push(evidence('Payment','Use escrow so the seller receives payment after the domain transfers.',{source:'Escrow.com',url:'https://www.escrow.com/domains'}));
  return {saleRows,ownerRows,contactRows};
}
