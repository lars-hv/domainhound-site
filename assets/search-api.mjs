// All search requests and wire formats stay here.
import { shareDomain, sharePage, shareUrlLimit } from '../r/share-format.mjs';

import { hostedOrigin, readApiOrigin } from './api-origin.mjs';
import { isInternalTraffic } from './usage.mjs';

const apiOrigin = readApiOrigin();

async function request(path, signal, body) {
  const post = body !== undefined;
  const timeout = AbortSignal.timeout(path === '/v1/generate' ? 90_000 : 25_000);
  const response = await fetch(new URL(path, apiOrigin), {
    method: post ? 'POST' : 'GET',
    headers: {
      ...(post && { 'Content-Type': 'application/json' }),
      ...(isInternalTraffic() && { 'X-Domain-Hound-Internal': '1' }),
    },
    body: post ? JSON.stringify(body) : undefined,
    credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  });
  if (!response.ok) throw Object.assign(new Error('Search failed'), { status: response.status });
  return response.json();
}

function shareUrl(share) {
  const href = share?.url;
  return typeof href === 'string' && href.length < shareUrlLimit && href.startsWith(sharePage) &&
    /^#[12]\.[A-Za-z0-9_-]+$/.test(href.slice(sharePage.length)) ? href : null;
}

const numericPrices = ['firstYearUsd', 'renewalUsd', 'firstPaymentUsd', 'renewalPaymentUsd', 'threeYearUsd'];

function validPrice(offer) {
  return typeof offer?.shop === 'string' && offer.shop.trim() &&
    Number.isInteger(offer.minimumYears) && offer.minimumYears >= 1 &&
    numericPrices.every(key => Number.isFinite(offer[key]) && offer[key] >= 0);
}

const referralDisclosure = 'Some links earn us a referral fee. You pay the same, and it never changes what we recommend.';

function parseHttpsUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

// The Worker's exact-domain destinations. Keep a malformed paid offer at its original shop.
const registrarSearch = new Map([
  ['Spaceship', 'https://www.spaceship.com/domain-search/?query='],
  ['Dynadot', 'https://www.dynadot.com/domain/search?domain='],
  ['Porkbun', 'https://porkbun.com/checkout/search?q='],
  ['Namecheap', 'https://www.namecheap.com/domains/registration/results/?domain='],
  ['Cloudflare', 'https://www.cloudflare.com/domains/search/?q='],
]);

function websiteQuote(offer, domain) {
  const url = parseHttpsUrl(offer.buyUrl);
  const { paidLink, referralDisclosure: disclosure, ...quote } = offer;
  const marked = paidLink !== undefined || disclosure !== undefined || /^\/go(?:\/|$)/i.test(url?.pathname ?? '');
  if (!marked) return { ...quote, buyUrl: url ? quote.buyUrl : null };

  const registrar = registrarSearch.get(quote.shop);
  const exact = encodeURIComponent(domain);
  if (registrar && !quote.dataOnly && paidLink === true && disclosure === referralDisclosure
    && quote.buyUrl === hostedOrigin + '/go/' + quote.shop.toLowerCase() + '?d=' + exact + '&s=website') {
    return { ...quote, paidLink: true, referralDisclosure };
  }
  return { ...quote, buyUrl: registrar && quote.buyUrl && !quote.dataOnly ? registrar + exact : null };
}

function domainSale(sale) {
  const listing = parseHttpsUrl(sale?.listing_url);
  const venue = typeof sale?.venue === 'string' && sale.venue.trim();
  if (!listing || !venue) return null;
  const { kind, price, currency, checked_at: checkedAt } = sale;
  return { listingUrl: listing.href, venue, kind, price, currency, checkedAt };
}

function domainItem(row, cap = Infinity) {
  if (typeof row?.domain !== 'string' || row.domain.length > 253 || !shareDomain.test(row.domain)) return null;
  const confirmed = row.status === 'available' && ['rdap-404', 'whois-not-found', 'client-rdap-404'].includes(row.evidence) &&
    Number.isFinite(Date.parse(row.checkedAt));
  const status = confirmed ? 'available' : row.status === 'taken' ? 'taken' : row.reason === 'reserved' ? 'reserved' : 'unknown';
  const premium = row.premium || (row.reason === 'reserved' && 'Reserved');
  const prices = confirmed && !premium && row.priceShown && Array.isArray(row.prices) ? row.prices : [];
  const quotes = prices.filter(validPrice).map(offer => websiteQuote(offer, row.domain))
    .sort((a, b) => a.threeYearUsd - b.threeYearUsd || a.firstPaymentUsd - b.firstPaymentUsd);
  const offer = quotes.find(quote => quote.buyUrl && quote.threeYearUsd <= cap) || null;
  const sale = status === 'taken' && domainSale(row.sale);
  return { domain: row.domain, status, premium, eligibility: row.eligibility, quotes, offer, cap,
    checkedAt: row.checkedAt,
    ...(status === 'taken' && { registeredAt: row.registeredAt ?? row.created, expires: row.expires }),
    ...(sale && { sale }),
    ...(row.checkedFrom === 'browser' && { checkedFrom: 'browser' }) };
}

// The generator and personal-name endpoints also supply a compact offer for the
// lowest three-year cost. Preserve that basis if a per-shop comparison is absent.
function compactOffer(offer) {
  if (!offer || !Number.isInteger(offer.minimumYears) || offer.minimumYears < 1) return [];
  return [{ ...offer, firstYearUsd: offer.firstPaymentUsd / offer.minimumYears,
    renewalPaymentUsd: offer.renewalPaymentUsd ?? offer.renewalUsd * offer.minimumYears }];
}

// The other registry-confirmed endings of one generated name: available first, taken after,
// unknown and premium rows left out.
function suggestionEndings(rows, pickDomain) {
  const seen = new Set([pickDomain]);
  const endings = [];
  for (const row of rows) {
    const item = domainItem(row);
    if (!item || item.premium || item.status === 'unknown' || seen.has(item.domain)) continue;
    seen.add(item.domain);
    endings.push(item);
  }
  return endings.sort((a, b) => (a.status === 'available' ? 0 : 1) - (b.status === 'available' ? 0 : 1));
}

function ideaItem(entry, snapshotDate) {
  const pick = entry?.domain;
  const rows = Array.isArray(entry?.domains) ? entry.domains : [];
  const row = rows.find(candidate => candidate?.domain === pick?.domain);
  if (!row || typeof entry.name !== 'string' || !entry.name) return null;
  const prices = pick.prices ?? compactOffer({ ...pick, checkedAt: null, snapshotDate });
  const item = domainItem({ ...row, priceShown: true, prices }, 60);
  if (!item?.offer) return null;
  const score = entry.score;
  const valid = Number.isInteger(score?.total) && score.total >= 0 && score.total <= 100;
  return { ...item, name: entry.name, score: valid ? score.total : null, band: valid ? score.band : null,
    reasons: Array.isArray(score?.reasons) ? score.reasons.filter(reason => typeof reason === 'string').slice(0, 3) : [],
    endings: suggestionEndings(rows, item.domain), shareUrl: shareUrl(entry.share) };
}

function personalItem(row) {
  const prices = row.prices ?? compactOffer(row.bestPrice);
  return domainItem({ ...row, priceShown: true, prices });
}

const detailsPath = /^\/v1\/check\/details\?id=[A-Za-z0-9_-]+$/;
// The server's pick is shown only when it names a registry-confirmed row and
// matches one of that row's bookable registrar offers to the cent.
const pickTerms = ['firstPaymentUsd', 'renewalUsd', 'renewalPaymentUsd', 'minimumYears', 'threeYearUsd'];

function bestItem(data) {
  const pick = data.choice?.pick;
  if (typeof pick?.domain !== 'string') return null;
  const row = data.domains.find(candidate => candidate?.domain === pick.domain);
  const item = row && !row.eligibility ? domainItem(row) : null;
  if (item?.status !== 'available' || item.premium || !row.priceShown || !Array.isArray(row.prices)) return null;
  const pickUrl = websiteQuote(pick, pick.domain).buyUrl;
  const pickPrice = item.quotes.find(offer => offer.buyUrl && offer.shop === pick.shop &&
    (offer.buyUrl === pick.buyUrl || offer.buyUrl === pickUrl) && pickTerms.every(key => offer[key] === pick[key]) &&
    Boolean(offer.needsCloudflareDns) === Boolean(pick.needsCloudflareDns));
  const cap = data.choice.capUsd;
  return pickPrice ? { ...item, pickPrice, pickBudget: Number.isFinite(cap) && cap >= pick.threeYearUsd ? cap : null } : null;
}

const asciiLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function checkedQuery(query) {
  if (typeof query?.ascii !== 'string' || !asciiLabel.test(query.ascii)) return null;
  const exactDomain = typeof query.exactDomain === 'string' && shareDomain.test(query.exactDomain) &&
    query.exactDomain.startsWith(query.ascii + '.') ?
    query.exactDomain : null;
  return { name: typeof query.name === 'string' && query.name ? query.name : query.ascii, ascii: query.ascii, exactDomain };
}

// .ai is never an automatic pick for a bare name, so the leading endings skip it.
const leadingEndings = ['com', 'io', 'dev', 'app'];

// True only when every leading ending is confirmed taken. Unknown or missing rows never count.
function leadingTaken(items, ascii) {
  return leadingEndings.every(ending => items.some(item => item.domain === ascii + '.' + ending && item.status === 'taken'));
}

// Generator version 2 answers first with stage "initial" and a details handle,
// then finishIdeas polls /v1/generate/details until stage "final". A response
// without a stage is the version 1 single answer and counts as final.
const generationPath = '/v1/generate/details';
const defaultPollMs = 1_500;

function pollDelay(value, fallback = null) {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function generationDetails(details) {
  const id = details?.id;
  const expiresAt = typeof details?.expiresAt === 'number' ? details.expiresAt : Date.parse(details?.expiresAt);
  const pollAfterMs = pollDelay(details?.pollAfterMs);
  if (details?.path !== generationPath || typeof id !== 'string' || !id || id.length > 512 ||
    !Number.isFinite(expiresAt) || pollAfterMs === null) return null;
  return { id, path: generationPath, expiresAt, pollAfterMs };
}

// The contract has no per-name ban or generic marker today; banned words are
// dropped by the generator. Only an explicit boolean flag hides a name here.
function flagged(entry) {
  return entry?.banned === true || entry?.generic === true;
}

function ideaResult(data) {
  if (!Array.isArray(data?.names)) throw new Error('Invalid generator response');
  const initial = data.stage === 'initial';
  const items = data.names.filter(entry => !flagged(entry))
    .map(entry => ideaItem(entry, data.priceSnapshot?.checkedAt))
    .filter(Boolean);
  // The initial list keeps the generator's order so early cards stay put.
  if (!initial) items.sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  return {
    items, complete: data.complete, shareUrl: shareUrl(data.share), generationSource: data.path,
    generationDetails: initial ? generationDetails(data.details) : null,
    namingUnavailable: data.namingStatus === 'generation-unavailable',
    suggestions: initial && Array.isArray(data.suggestions) ? data.suggestions
      .filter(entry => ['qwen', 'llama'].includes(entry?.source) && typeof entry.name === 'string' && entry.name.length <= 60)
      .slice(0, 4).map(entry => entry.name) : []
  };
}

function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });
}

export async function finishIdeas(result, signal) {
  const details = result?.generationDetails;
  if (!details) throw new Error('Nothing to finish');
  let wait = details.pollAfterMs;
  for (;;) {
    if (Date.now() + wait >= details.expiresAt) throw new Error('Search expired');
    await pause(wait, signal);
    if (Date.now() >= details.expiresAt) throw new Error('Search expired');
    const data = await request(details.path, signal, { id: details.id });
    if (data?.stage === 'final') return ideaResult(data);
    if (data?.stage !== 'pending') throw new Error('Invalid generator response');
    wait = pollDelay(data.retryAfterMs, defaultPollMs);
  }
}

async function observeRegistry(row, ascii, signal) {
  if (row?.status !== 'unknown' || !['dev', 'app'].includes(row.ending) || !asciiLabel.test(ascii) ||
    row.domain !== ascii + '.' + row.ending ||
    row.rdapUrl !== 'https://pubapi.registry.google/rdap/domain/' + row.domain) return null;
  try {
    const deadline = AbortSignal.timeout(1600);
    const reply = await fetch(row.rdapUrl, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      redirect: 'error', signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
    if (![200, 404].includes(reply.status) || !(Number(reply.headers.get('age') ?? 0) <= 0) ||
      !/^application\/(?:rdap\+)?json(?:;|$)/i.test(reply.headers.get('content-type') ?? '')) return null;
    const body = await reply.json();
    const text = [body.title, body.description, ...(Array.isArray(body.notices)
      ? body.notices.flatMap(notice => [notice?.title, notice?.description]) : [])].flat().filter(value => typeof value === 'string');
    if (reply.status === 200) {
      if (body.objectClassName !== 'domain' || body.ldhName?.toLowerCase().replace(/\.$/, '') !== row.domain ||
        (Array.isArray(body.status) && body.status.some(value => /^(reserved|not available)$/i.test(value)))) return null;
      return row.ending + ':taken';
    }
    if (body.errorCode !== 404 ||
      text.some(value => /\b(?:(?:domain|name) (?:is |has been )?reserved|reserved (?:domain|name)|reserved (?:by|for) (?:the )?registry|not available for registration)\b/i.test(value))) return null;
    const premium = text.some(value => /\b(?:registry premium|premium (?:domain|name|price|pricing|tier)|(?:domain|name) is premium)\b/i.test(value)
      && !/\b(?:not|non[- ]|no)\s*(?:an?\s+)?premium\b/i.test(value));
    return row.ending + (premium ? ':premium' : ':available');
  } catch {
    return null;
  }
}

async function checkName(name, signal, playCacheOnly) {
  const query = new URLSearchParams({ name, ...(playCacheOnly && { play: 'cache' }) });
  const result = await request('/v1/check?' + query, signal);
  const seen = (await Promise.all(result.domains.map(row => observeRegistry(row, result.query?.ascii, signal)))).filter(Boolean);
  if (!seen.length) return result;
  seen.forEach(value => query.append('seen', value));
  try {
    return await request('/v1/check?' + query, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    return result;
  }
}

const checkSections = ({ appStore, googlePlay, trademarks }) => ({ appStore, googlePlay, trademarks });

async function checkEndings(input, signal, playCacheOnly, expandExact = true) {
  const exact = await checkName(input, signal, playCacheOnly);
  // Older replies can omit query metadata. Match the input to a returned
  // domain before treating it as an exact check.
  const typed = input.toLowerCase();
  const requested = exact.domains.find(row => row?.domain === (exact.query?.exactDomain || typed));
  const query = checkedQuery(exact.query) || (requested && checkedQuery({
    ascii: typed.split('.')[0], exactDomain: typed
  }));
  if (!query?.exactDomain) return exact;
  if (!expandExact) return { ...exact, query };

  // The exact check also covers endings outside the standard list.
  try {
    const bare = await checkName(query.ascii, signal, true);
    const duplicate = bare.domains.find(row => row.domain === query.exactDomain);
    const exactStatus = domainItem(requested)?.status;
    const first = exactStatus && exactStatus !== 'unknown' ? requested : duplicate || requested;
    const others = bare.domains.filter(row => row.domain !== query.exactDomain);
    return { ...bare, ...mergeChecks(checkSections(exact), checkSections(bare)), query, domains: first ? [first, ...others] : others,
      details: detailsPath.test(bare.details?.path) ? bare.details : exact.details,
      share: duplicate && first?.status === duplicate.status ? bare.share : exact.share };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { ...exact, query, endingsError: error.status === 429 ? 'rate-limited' : 'failed' };
  }
}

export async function runSearch(mode, input, signal, cap = Infinity) {
  let data;
  if (mode === 'idea') data = await request('/v1/generate', signal, { ...input, method: 'site', idea: input.idea.replace(/\s+/g, ' ').trim() });
  else if (mode === 'personal') data = await request('/v1/personal', signal, input);
  else if (mode === 'name') data = await checkEndings(input.name, signal, input.playCacheOnly, input.expandExact);
  else throw new Error('Unknown search mode');
  if (mode === 'idea') return ideaResult(data);

  const items = mode === 'personal' ? data.results.map(personalItem) : data.domains.map(row => domainItem(row, cap));
  const result = {
    items: items.filter(Boolean), complete: data.complete,
    shareUrl: shareUrl(data.share), generationSource: data.path,
    detailsPath: mode === 'name' && (items.some(item => item?.status === 'available') ||
      [data.appStore, data.googlePlay, data.trademarks?.us, data.trademarks?.eu].some(row => ['pending', 'checking'].includes(row?.status))) &&
      detailsPath.test(data.details?.path) ? data.details.path : null
  };
  if (mode === 'name') {
    result.best = bestItem(data);
    result.firstChecks = checkSections(data);
    result.priceDate = data.priceSnapshot?.checkedAt;
    result.query = checkedQuery(data.query);
    result.endingsError = data.endingsError;
    result.leadingTaken = !!result.query && leadingTaken(result.items, result.query.ascii);
  }
  return result;
}

// Close names for a taken name: prefixed and suffixed forms without hyphens.
export function variantLabels({ ascii, name }, { includeTry = true } = {}) {
  const stem = (ascii.startsWith('xn--') ? name : ascii).toLowerCase().replace(/[\s-]/g, '');
  if (!/^[\p{L}\p{M}\p{N}]+$/u.test(stem)) return [];
  const labels = ['get' + stem, stem + 'hq', stem + 'app'];
  if (includeTry) labels.splice(1, 0, 'try' + stem);
  return labels.filter(label => label.length <= 63);
}

export async function closeVariant(label, signal) {
  const response = await runSearch('name', { name: label, playCacheOnly: true }, signal);
  return response.best ? { ...response.best, name: label, shareUrl: response.shareUrl,
    endings: response.items.filter(item => item.domain !== response.best.domain), detailsPath: response.detailsPath, firstChecks: response.firstChecks } : null;
}

// The Worker caps steering names at 40 characters. The idea can still carry the full name.
// Returns the whole idea result so the page can show the preview and call finishIdeas.
export function closeIdeas(name, signal) {
  const input = { idea: 'names like ' + name };
  if (name.length <= 40) input.wanted = [name];
  return runSearch('idea', input, signal);
}

export function mergeChecks(first, next) {
  const best = (before, after) => before && !['pending', 'checking', 'unknown'].includes(before.status) ? before : after ?? before;
  return { ...first, ...next, appStore: best(first.appStore, next.appStore),
    googlePlay: best(first.googlePlay, next.googlePlay), trademarks: {
      us: best(first.trademarks?.us, next.trademarks?.us),
      eu: best(first.trademarks?.eu, next.trademarks?.eu),
    } };
}

export function loadDetails(path, signal) {
  if (!detailsPath.test(path)) throw new Error('Invalid details path');
  return request(path, signal);
}

export async function finishEuTrademark(path, signal) {
  if (!detailsPath.test(path)) throw new Error('Invalid details path');
  for (const delay of [500, 1000, 2000, 4000]) {
    await pause(delay, signal);
    const result = await request(path + '&eu=1', signal);
    const row = result.trademarks?.eu;
    if (row?.status !== 'checking') return row;
  }
  return null;
}

export async function checkAppStore(name, signal) {
  const url = new URL('https://itunes.apple.com/search');
  url.search = new URLSearchParams({ term: name, country: 'US', media: 'software', entity: 'software', limit: '10' });
  try {
    const response = await fetch(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]) });
    if (!response.ok) return null;
    const data = await response.json();
    if (!Array.isArray(data?.results)) return null;

    // Match the Worker's title and subtitle rules in src/apple.js.
    const normalize = value => value.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
    const wanted = normalize(name);
    const matches = new Map();
    for (const row of data.results) {
      if (typeof row?.trackName !== 'string' || !Number.isSafeInteger(row.trackId) || row.trackId <= 0) continue;
      const base = row.trackName.split(/[:|]|\s[-–—]\s/, 1)[0];
      if (![row.trackName, base].some(value => normalize(value) === wanted)) continue;
      matches.set(row.trackId, { name: row.trackName.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, 100),
        url: 'https://apps.apple.com/us/app/id' + row.trackId });
    }
    return { status: matches.size ? 'taken' : 'no_match_found', reason: null,
      matches: [...matches.values()].slice(0, 5), checkedAt: new Date().toISOString(), source: 'browser' };
  } catch {
    return null;
  }
}
