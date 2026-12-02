import { guessMode, normalize, validDomainForm } from './search-mode.mjs';
import { recordUsage } from './usage.mjs';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const priceDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const rateLimit = 'Too many searches. Try again in a few minutes.';
const moreNames = 'Sniffing out more names…';
const region = document.getElementById('search-results');
const announcement = document.getElementById('result-announcement');
const pages = document.getElementById('result-pages');
const paths = [...document.querySelectorAll('.search-paths a')];
let currentSearch;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function link(label, href, className) {
  const node = el('a', className, label);
  node.href = href;
  return node;
}

function statusLine() {
  const node = el('p', 'hunt-status');
  node.setAttribute('role', 'status');
  return node;
}

function cancelSearch() {
  if (!currentSearch) return;
  currentSearch.controller.abort();
  currentSearch.status.textContent = '';
  currentSearch.submit.removeAttribute('aria-disabled');
  currentSearch = null;
}

function clearResults() {
  document.dispatchEvent(new CustomEvent('watch-suggestion'));
  document.querySelector('.watch-other-endings')?.remove();
  document.getElementById('real-search').hidden = false;
  region.hidden = true;
  pages.replaceChildren();
  // The compact header stays put while the person edits; the form stays open.
  if (document.body.classList.contains('showing-results')) document.body.classList.add('search-open');
  announcement.textContent = '';
}

function showPath(selected) {
  for (const path of paths) {
    const open = path === selected;
    path.setAttribute('aria-expanded', String(open));
    document.getElementById(path.getAttribute('aria-controls')).hidden = !open;
  }
}

const topEndings = ['.com', '.ai', '.io'];
const endingOf = domain => domain.slice(domain.indexOf('.'));

const trackedShops = new Set(['Spaceship', 'Porkbun', 'Namecheap', 'Dynadot', 'Gandi', 'Cloudflare']);

function trackBuy(anchor, shop, domain) {
  if (!trackedShops.has(shop)) return;
  const ending = endingOf(domain).slice(1);
  if (!/^(?:[a-z0-9-]{1,63}|co\.uk)$/.test(ending)) return;
  const count = () => recordUsage('buy', shop.toLowerCase(), ending);
  anchor.addEventListener('click', count);
  anchor.addEventListener('auxclick', event => {
    if (event.button === 1) count();
  });
}

const shopCount = count => 'Compare ' + count + (count === 1 ? ' shop' : ' shops');

function shopComparison(item, canBuy, budget) {
  const table = el('table', 'shop-table');
  table.setAttribute('aria-label', 'Shop prices for ' + item.domain);
  const header = table.createTHead().insertRow();
  for (const title of ['Shop', 'Year 1', 'Per year', '3 years']) {
    const cell = el('th', '', title);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = table.createTBody();
  for (const quote of item.quotes) {
    const row = body.insertRow();
    const shop = el('th');
    shop.scope = 'row';
    const linked = canBuy && quote.buyUrl && quote.threeYearUsd <= item.cap;
    const name = el(linked ? 'a' : 'span', 'shop-name', quote.shop);
    if (linked) {
      name.href = quote.buyUrl;
      trackBuy(name, quote.shop, item.domain);
    }
    shop.append(name);
    if (quote.threeYearUsd === item.quotes[0].threeYearUsd) shop.append(el('small', 'lowest', 'Lowest over 3 years'));
    if (!quote.buyUrl) shop.append(el('small', '', 'Price only'));
    if (quote.needsCloudflareDns) shop.append(el('small', '', 'Cloudflare DNS required'));
    if (quote.minimumYears > 1) shop.append(el('small', '',
      usd.format(quote.firstPaymentUsd) + ' upfront for ' + quote.minimumYears + ' years.'));
    if (quote.renewalUsd > 0 && quote.renewalPaymentUsd > quote.renewalUsd) shop.append(el('small', '',
      'Renewal payment ' + usd.format(quote.renewalPaymentUsd) + ' for ' +
      Math.round(quote.renewalPaymentUsd / quote.renewalUsd) + ' years.'));
    if (Number.isFinite(Date.parse(quote.checkedAt))) shop.append(el('small', '',
      'Checked ' + priceDay.format(new Date(quote.checkedAt)) + '.'));
    row.append(shop);
    for (const amount of [quote.firstYearUsd, quote.renewalUsd, quote.threeYearUsd]) {
      row.insertCell().textContent = usd.format(amount);
    }
  }
  const comparison = el('details', 'shop-comparison');
  const label = shopCount(item.quotes.length);
  const toggle = el('summary', '', label);
  toggle.setAttribute('aria-label', label + ' for ' + item.domain);
  toggle.addEventListener('click', () => {
    if (!comparison.open) recordUsage('more_shops');
  });
  comparison.append(toggle, table);
  if (budget != null) comparison.append(el('p', 'offer-condition',
    'Preferred ending at ' + usd.format(budget) + ' or less over 3 years.'));
  comparison.append(el('small', '', 'USD before tax.'));
  return comparison;
}

// The first payment is the full minimum term: a two-year minimum shows both years upfront.
function priceLines(offer) {
  if (offer.minimumYears > 1) {
    const renews = offer.renewalUsd > 0 && offer.renewalPaymentUsd > offer.renewalUsd
      ? 'Renewal payment ' + usd.format(offer.renewalPaymentUsd) + ' for ' +
        Math.round(offer.renewalPaymentUsd / offer.renewalUsd) + ' years.'
      : 'then ' + usd.format(offer.renewalUsd) + '/yr';
    return [el('p', 'first-price', usd.format(offer.firstPaymentUsd) + ' upfront for ' + offer.minimumYears + ' years.'),
      el('p', 'renewal', renews)];
  }
  const first = el('p', 'first-price');
  first.append(el('strong', '', usd.format(offer.firstYearUsd)), ' first year');
  return [first, el('p', 'renewal', 'then ' + usd.format(offer.renewalUsd) + '/yr')];
}

const upfrontValue = (offer, joiner = ' for ') => offer.minimumYears > 1
  ? usd.format(offer.firstPaymentUsd) + joiner + offer.minimumYears + ' yrs' : usd.format(offer.firstYearUsd);

function rowValue(item, compact) {
  const offer = item.quotes[0];
  return offer ? upfrontValue(offer, compact ? ' / ' : ' for ') : item.premium || 'No standard price listed';
}

function quoteDay(offer, fallback) {
  const value = [offer.checkedAt, offer.snapshotDate, fallback].find(date => Number.isFinite(Date.parse(date)));
  return value ? priceDay.format(new Date(value)) : null;
}

function domainCard(item, best, { head = true, priceDate, mark = true } = {}) {
  const card = el('section', best && mark ? 'offer-row best-domain' : 'offer-row');
  card.dataset.domain = item.domain;
  if (head) {
    const top = el('div', 'offer-head');
    top.append(el('h4', 'domain-title', item.domain), el('span', 'verdict', 'Available'));
    card.append(top);
  }
  // Quotes are ordered by three year cost, then by first year cost for ties.
  const offer = item.quotes[0];
  if (offer) {
    const price = el('div', 'price');
    price.append(...priceLines(offer));
    card.append(price);
  } else if (!item.premium) {
    card.append(el('p', 'offer-condition', 'No standard price listed.'));
  }
  if (item.premium) card.append(el('p', 'offer-condition', item.premium));
  const condition = item.eligibility?.note || item.eligibility?.need;
  const requirement = typeof condition === 'string' && condition.trim();
  if (item.eligibility) card.append(el('p', 'offer-condition', requirement || 'Check who can buy this domain.'));
  if (offer?.needsCloudflareDns) card.append(el('p', 'offer-condition', 'Cloudflare DNS required'));
  const canBuy = !item.eligibility || Boolean(requirement);
  const buyline = el('div', 'buyline');
  if (canBuy && offer?.buyUrl && offer.threeYearUsd <= item.cap) {
    const buy = link('Buy at ' + offer.shop, offer.buyUrl, 'action');
    buy.setAttribute('aria-label', 'Buy ' + item.domain + ' at ' + offer.shop);
    trackBuy(buy, offer.shop, item.domain);
    const note = el('p', 'referral-note', 'We may earn a referral. It never changes the order. ');
    note.append(link('How the Hound works', '#how-it-works'));
    buyline.append(buy, note);
  } else if (offer) {
    buyline.append(el('p', 'offer-condition', offer.shop));
  }
  const day = offer && quoteDay(offer, priceDate);
  if (day) buyline.append(el('small', 'quote-caption', 'Price checked ' + day));
  if (buyline.childElementCount) card.append(buyline);
  if (offer) {
    const drawer = el('div', 'drawer');
    drawer.append(shopComparison(item, canBuy, best?.pickBudget));
    card.append(drawer);
  }
  return card;
}

function rowList(className, title, note) {
  const list = el('section', 'list ' + className);
  const heading = el('h3', '', title + ' ');
  if (note) heading.append(el('small', '', note));
  list.setAttribute('aria-label', title);
  list.append(heading);
  return list;
}

function watchLink(domain, label) {
  const watch = link(label, '/watch/?domain=' + encodeURIComponent(domain));
  watch.setAttribute('aria-label', 'Watch ' + domain);
  return watch;
}

// One line per ending. Available rows open the full offer; the others say what the registry answered.
function endingRow(item, best, priceDate, full = false) {
  const label = full ? item.domain : endingOf(item.domain);
  if (item.status === 'available') {
    const row = el('details', full ? 'item alt' : 'item');
    const summary = el('summary', 'rowhead');
    summary.title = 'Full offer for ' + label;
    summary.append(el('b', '', label), el('span', '', 'Available'), el('span', 'rowvalue', rowValue(item, full)));
    const inside = el('div', 'inside');
    inside.append(domainCard(item, item.domain === best?.domain ? best : null, { head: !full, priceDate }));
    row.append(summary, inside);
    return row;
  }
  const row = el('div', 'item');
  const head = el('div', 'rowhead');
  const verdict = { taken: 'Taken', reserved: 'Reserved by the registry' }[item.status] ?? 'Couldn’t check';
  head.append(el('b', '', label), el('span', '', verdict.replace('’', "'")));
  if (item.status === 'taken') {
    const value = el('span', 'rowvalue');
    value.append(watchLink(item.domain, 'Watch'));
    head.append(value);
  }
  row.append(head);
  return row;
}

function orderEndings(items) {
  const byStatus = status => items.filter(item => item.status === status);
  const taken = byStatus('taken');
  const priority = topEndings.flatMap(ending => taken.filter(item => endingOf(item.domain) === ending));
  return [...byStatus('available'), ...priority, ...taken.filter(item => !priority.includes(item)),
    ...byStatus('reserved'), ...items.filter(item => !['available', 'taken', 'reserved'].includes(item.status))];
}

const verdicts = { available: 'Available', taken: 'Taken', reserved: 'Reserved by the registry', unknown: 'Couldn’t confirm' };

// Keep the artwork decorative. Only the Worker supplies the answer and its prices.
function answerPlate(...nodes) {
  const plate = el('div', 'offer-plate');
  const copy = el('div', 'offer-copy');
  copy.append(...nodes);
  const portrait = el('div', 'portrait');
  const image = el('img', 'etching');
  image.src = '/assets/hunt/hounds-green.png';
  image.alt = '';
  image.width = 2172;
  image.height = 724;
  portrait.append(image);
  plate.append(copy, portrait);
  return plate;
}

// The name search answer: one card for the requested or picked domain, or the verdict and alternatives.
function answerCard(name, response, requested) {
  const { items, best, priceDate } = response;
  // An exact domain missing from the reply is unconfirmed; never headline another domain instead.
  const exact = response.query?.exactDomain;
  if (exact && !requested) requested = { domain: exact, status: 'unknown' };
  const available = items.filter(item => item.status === 'available');
  const answer = requested?.status === 'available' ? requested : requested ? null
    : available.find(item => item.domain === best?.domain) ?? available[0];
  const card = el('article', 'hunt-card receipt');
  card.setAttribute('aria-label', name);
  const head = el('header', 'results-head topline');
  const target = answer || requested;
  const heading = el('h2', target ? 'domain-title' : '', target ? target.domain : name);
  heading.tabIndex = -1;
  head.append(heading);
  const status = answer ? 'available' : requested?.status;
  if (status) head.append(el('span', status === 'available' ? 'verdict available' : 'verdict taken', verdicts[status] || verdicts.unknown));
  if (!answer) card.append(answerPlate(head));
  let others = [];
  let alternatives = null;
  if (answer) {
    // The answer card itself carries the pick marker.
    if (answer.domain === best?.domain) card.classList.add('best-domain');
    const offer = domainCard(answer, answer.domain === best?.domain ? best : null, { head: false, priceDate, mark: false });
    const drawer = offer.querySelector('.drawer');
    drawer?.remove();
    offer.prepend(answerPlate(head, ...offer.children));
    if (drawer) offer.append(drawer);
    card.append(offer);
    others = items.filter(item => item !== answer && item !== requested);
  } else if (requested) {
    alternatives = rowList('alternatives', 'Alternatives', 'Due upfront');
    const rest = available.filter(item => item !== requested);
    const ordered = [...rest.filter(item => item.domain === best?.domain), ...rest.filter(item => item.domain !== best?.domain)];
    for (const item of ordered.slice(0, 5)) alternatives.append(endingRow(item, best, priceDate, true));
    alternatives.hidden = !ordered.length;
    card.append(alternatives);
  } else {
    card.append(el('p', 'ending-summary', items.length && items.every(item => item.status === 'taken')
      ? 'All checked endings are taken.' : 'No available endings confirmed.'));
    others = items;
  }
  card.append(el('div', 'checks-slot'));
  return { card, heading, others, alternatives, best, priceDate };
}

function endingsList(answer, others, best, priceDate) {
  const list = rowList('endings', answer ? 'Other endings' : 'Endings', answer ? 'Due upfront' : null);
  for (const item of orderEndings(others)) list.append(endingRow(item, best, priceDate));
  return list;
}

function nameCard(name, items, best, { suggestion, priceDate, showName = Boolean(suggestion) } = {}) {
  const card = el('article', 'hunt-card');
  card.setAttribute('aria-label', name);
  if (showName && !suggestion) card.append(el('h3', '', name));
  if (suggestion?.reasons?.length) {
    const reasons = el('ul', 'reason-list');
    for (const reason of suggestion.reasons) {
      const text = reason
        .replace(/(\.[a-z]+) is free\b/gi, '$1 is available').replace(/\bFree (\.[a-z]+)\b/gi, 'Available $1');
      if (/\bscore\b/i.test(text)) continue;
      reasons.append(el('li', '', text));
    }
    if (reasons.childElementCount) card.append(reasons);
  }
  const available = items.filter(item => item.status === 'available');
  const first = available.find(item => item.domain === best?.domain) ?? available[0];
  if (!first) {
    card.append(el('p', 'ending-summary', items.length && items.every(item => item.status === 'taken')
      ? 'All checked endings are taken.' : 'No available endings confirmed.'));
  }
  if (available.length) {
    const offers = el('div', 'ending-list');
    for (const item of [first, ...available.filter(item => item !== first)]) {
      offers.append(domainCard(item, item.domain === best?.domain ? best : null, { priceDate }));
    }
    card.append(offers);
  }
  const taken = orderEndings(items.filter(item => item.status === 'taken'));
  if (taken.length) {
    const line = el('p', 'taken-list');
    line.append(el('b', '', 'Taken'));
    for (const item of taken) line.append(' ', watchLink(item.domain, endingOf(item.domain)));
    card.append(line);
  }
  const reserved = items.filter(item => item.status === 'reserved');
  if (reserved.length) card.append(el('p', 'taken-list', 'Reserved by the registry · ' + reserved.map(item => endingOf(item.domain)).join(', ')));
  card.append(el('div', 'checks-slot'));
  if (suggestion?.shareUrl) {
    card.append(link('View domain offers', suggestion.shareUrl, 'receipt-link'));
    currentSearch?.track.share(suggestion.shareUrl);
  }
  return card;
}

function ideaSummary(item) {
  const summary = el('summary');
  summary.title = 'Reason for ' + item.name;
  summary.append(el('b', '', item.name), el('span', 'rowvalue', item.domain));
  return summary;
}

function ideaCard(item) {
  const row = el('li');
  const details = el('details', 'item idea');
  const inside = el('div', 'inside');
  inside.append(nameCard(item.name, [item, ...(item.endings || [])], item, { suggestion: item }));
  details.append(ideaSummary(item), inside);
  row.append(details);
  return row;
}

// Details are raw API records. Only the expected source may supply each outbound link.
function sourceLink(label, href, hosts) {
  if (typeof href !== 'string') return null;
  try {
    const url = new URL(href);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if (!hosts.some(host => url.hostname === host || url.hostname.endsWith('.' + host))) return null;
    return link(label, url.href);
  } catch {
    return null;
  }
}

// Mock order: the top handles first, then the rest.
const platforms = [
  ['LinkedIn', 'www.linkedin.com/company/'], ['Instagram', 'www.instagram.com/'], ['X', 'x.com/'],
  ['TikTok', 'www.tiktok.com/@'], ['YouTube', 'www.youtube.com/@'], ['GitHub', 'github.com/'],
  ['Threads', 'www.threads.com/@'], ['Facebook', 'www.facebook.com/'], ['Twitch', 'www.twitch.tv/'],
  ['Reddit', 'www.reddit.com/user/']
];
const topHandles = platforms.slice(0, 6).map(([title]) => title);
// Shown only when the Worker returns them.
const extraPlatforms = [['npm', 'www.npmjs.com/~', ['npmjs.com']], ['Bluesky', 'bsky.app/profile/', ['bsky.app']]];

function checkLine(title, outcome, target, linkLabel) {
  const line = el('div', 'check-line');
  target.textContent = outcome;
  target.setAttribute('aria-label', [title, outcome, linkLabel].filter(Boolean).join(' · '));
  line.append(el('b', '', title), target);
  return line;
}

function appChecks(data, name, pending) {
  const key = encodeURIComponent(name);
  const apple = data.appStore;
  const match = (Array.isArray(apple?.matches) ? apple.matches : [])
    .map(item => sourceLink('', item?.url, ['apps.apple.com'])).find(Boolean);
  const outcome = row => {
    if (['taken', 'exact_match_found'].includes(row?.status)) return 'Taken';
    if (['no_match_found', 'not-found'].includes(row?.status)) return 'No matching app found';
    return row?.status === 'pending' || (!row && pending) ? 'Still checking' : "Couldn't check";
  };
  const play = data.googlePlay;
  const appleLine = checkLine('App Store (iOS)', outcome(apple),
    match || link('', 'https://apps.apple.com/us/iphone/search?term=' + key));
  if (apple?.source === 'browser') appleLine.dataset.source = 'browser';
  const listing = play?.status === 'taken' && play.match?.title && play.match?.developer ? play.match : null;
  const playStatus = {
    taken: 'Taken on Google Play', 'not-found': 'No app with this name on Google Play',
    pending: 'Still checking',
  }[play?.status] ?? (!play && pending ? 'Still checking' : "Couldn't check Google Play");
  const playText = listing ? [playStatus, listing.title, listing.developer].join(' · ') : playStatus;
  const playLink = sourceLink('', play?.link, ['play.google.com']);
  return [
    appleLine,
    checkLine('Google Play (Android)', playText, playLink ||
      link('', 'https://play.google.com/store/search?c=apps&q=' + key), listing && playLink ? 'View on Google Play' : 'Search Google Play'),
  ];
}

// The Worker marks platforms it can only link to; say so instead of a failed check.
const linkOnly = row => row?.state === 'check' || (row?.state === 'unknown' && /\bonly\b|\brequires\b/i.test(row?.why ?? ''));
const findHandle = (rows, title) => rows.find(item => String(item?.platform).trim().toLowerCase() === title.toLowerCase());

function handleOutcome(row, title, pending, short) {
  if (row?.state === 'taken') return Number.isInteger(row.seenYear) ? 'Found in ' + row.seenYear : 'Taken';
  if (row?.state === 'not-found') return 'No profile found';
  if (row?.state === 'not-seen') return short ? 'No archived page' : 'No page found in public archives';
  if (linkOnly(row)) return 'Check on ' + title;
  return !row && pending ? 'Still checking' : "Couldn't check";
}

function handleChecks(data, name, pending) {
  const handle = encodeURIComponent(name.toLowerCase().replace(/\s+/g, ''));
  const list = el('div', 'handle-list');
  const rows = Array.isArray(data.handles) ? data.handles : [];
  const extra = extraPlatforms.filter(([title]) => findHandle(rows, title));
  for (const [title, base, allowed] of [...platforms, ...extra]) {
    const row = findHandle(rows, title);
    const hosts = allowed || [base.split('/')[0].replace(/^www\./, '')];
    if (title === 'X') hosts.push('twitter.com');
    if (title === 'Threads') hosts.push('threads.net');
    const known = ['taken', 'not-found', 'not-seen'].includes(row?.state);
    const linkedInSearch = title === 'LinkedIn' && !known;
    const fallback = linkedInSearch
      ? 'https://www.linkedin.com/search/results/companies/?' + new URLSearchParams({ keywords: name })
      : 'https://' + base + handle;
    const target = sourceLink('', row?.link, hosts) || link('', fallback);
    const search = (linkedInSearch && !linkOnly(row)) || row?.state === 'not-seen';
    list.append(checkLine(title, handleOutcome(row, title, pending && !rows.length), target, search ? 'Search ' + title : undefined));
  }
  return list;
}

const markRegions = { us: 'US', eu: 'EU' };

function markOutcome(row, pending) {
  if (row?.status === 'exact_match_found') return 'Exact match';
  if (row?.status === 'no_exact_match_found') return 'No exact match';
  return row?.status === 'pending' || (!row && pending) ? 'Still checking' : "Couldn't check";
}

function markLine(region, row, pending) {
  const line = el('p', region === 'us' ? 'mark-result' : 'mark-result eu-mark');
  const text = {
    exact_match_found: 'Exact live match', no_exact_match_found: region === 'us' ? 'No exact live match' : 'No exact match', pending: 'Still checking'
  }[row?.status] ?? (!row && pending ? 'Still checking' : "Couldn't check");
  const search = region === 'us'
    ? sourceLink('Search US trademarks', row?.searchUrl, ['tmsearch.uspto.gov', 'uspto.gov']) || link('Search US trademarks', 'https://tmsearch.uspto.gov/')
    : sourceLink('Search EUIPO', row?.searchUrl, ['euipo.europa.eu']) || link('Search TMview', 'https://www.tmdn.org/tmview/');
  line.append(markRegions[region] + ' trademark · ' + (region === 'eu' && row?.status === 'exact_match_found' ? 'Exact match' : text) + ' · ', search);
  return line;
}

// Group neighbours with equal outcomes, "Instagram, X, TikTok · No profile found", keeping the order.
function grouped(entries) {
  const groups = [];
  for (const [label, outcome] of entries) {
    const last = groups.at(-1);
    if (last?.outcome === outcome) last.labels.push(label);
    else groups.push({ outcome, labels: [label] });
  }
  return groups.map(({ outcome, labels }) => el('span', 'group', labels.join(', ') + ' · ' + outcome));
}

function filingRows(region, row) {
  const marks = Array.isArray(row?.marks) ? row.marks.filter(Boolean) : [];
  const hosts = region === 'us' ? ['tsdr.uspto.gov'] : ['euipo.europa.eu'];
  return marks.map(mark => {
    const id = region === 'us' ? mark.serial || mark.serialNumber : { registered: 'live', applied: 'pending', dead: 'inactive' }[mark.status];
    const text = [mark.owner || mark.mark, id].filter(Boolean).join(' · ') || 'Filing';
    return sourceLink(text, mark.url, hosts) || el('span', '', text);
  });
}

// separate: the taken layout puts the filings in their own disclosure after the checks.
function checksPanel(name, source, signal, firstChecks = {}, appleName = name, separate = false) {
  const box = el('div', 'name-checks');
  const signals = el('details', 'signals');
  signals.setAttribute('aria-label', 'Name checks for ' + name);
  const summary = el('summary');
  summary.title = 'View check results and sources';
  const body = el('div', 'check-details');
  const status = statusLine();
  const retry = el('button', 'hint-switch', 'Retry checks');
  retry.type = 'button';
  retry.hidden = true;
  signals.append(summary, body);
  const filings = el(separate ? 'details' : 'div', 'filings');
  filings.hidden = true;
  box.append(signals);
  if (separate) box.append(filings);
  let host;
  let path;
  let data = firstChecks;
  let pending = Boolean(source);
  let browserApple;
  let checkingApple = false;

  function showFilings(us, eu) {
    const found = [['us', us], ['eu', eu]].filter(([, row]) => row?.status === 'exact_match_found');
    filings.hidden = !found.length;
    if (!found.length) return;
    const links = found.flatMap(([region, row]) => filingRows(region, row));
    const regions = found.map(([region]) => markRegions[region]).join(' and ');
    const count = links.length;
    const open = filings.open;
    const list = el('ul');
    for (const item of links) {
      const li = el('li');
      li.append(item);
      list.append(li);
    }
    if (!count) {
      const li = el('li');
      for (const [region, row] of found) li.append(markLine(region, row, false));
      list.append(li);
    }
    const label = count > 1 ? count + ' exact ' + regions + ' trademark matches. Review before choosing.'
      : 'Exact ' + regions + ' trademark match. Review before choosing.';
    filings.replaceChildren(el(separate ? 'summary' : 'p', separate ? '' : 'filings-title', label), list,
      el('p', '', 'Exact ' + (found.length === 1 && found[0][0] === 'us' ? 'live US' : regions) + ' word marks for ' + name +
        '. Review the filings for your goods and services.'),
      el('p', '', 'Search aid, not legal advice.'));
    filings.open = open;
  }

  function showChecks() {
    if (!host) return;
    const workerApple = data.appStore;
    if (workerApple?.status === 'unknown' && browserApple === undefined && !checkingApple && !signal.aborted) {
      checkingApple = true;
      void import('./search-api.mjs').then(api => api.checkAppStore(appleName, signal)).catch(() => null).then(result => {
        browserApple = result;
        checkingApple = false;
        if (!signal.aborted) showChecks();
      });
    }
    const appStore = !workerApple || ['unknown', 'pending'].includes(workerApple.status)
      ? browserApple ?? (checkingApple ? { status: 'pending' } : workerApple) : workerApple;
    const us = data.trademarks?.us;
    const eu = data.trademarks?.eu;
    const app = row => ['taken', 'exact_match_found'].includes(row?.status) ? 'Taken'
      : ['no_match_found', 'not-found'].includes(row?.status) ? 'No match'
        : row?.status === 'pending' || (!row && pending) ? 'Still checking' : "Couldn't check";
    const lines = [el('span', 'apps')];
    lines[0].append(...grouped([['App Store', app(appStore)], ['Google Play', app(data.googlePlay)]]));
    const rows = Array.isArray(data.handles) ? data.handles : [];
    const handles = el('span', 'handles');
    handles.append(...grouped(topHandles.map(title =>
      [title, handleOutcome(findHandle(rows, title), title, pending && !rows.length, true)])));
    lines.push(handles);
    const marks = el('span', 'marks');
    marks.append(el('span', 'group', 'US trademark · ' + markOutcome(us, pending)),
      el('span', 'group', 'EU trademark · ' + markOutcome(eu, pending)));
    lines.push(marks);
    summary.replaceChildren(...lines);
    body.replaceChildren(...appChecks({ ...data, appStore }, name, pending),
      handleChecks(data, name, pending), markLine('us', us, pending), markLine('eu', eu, pending),
      ...(separate ? [] : [filings]), status, retry);
    showFilings(us, eu);
    const track = currentSearch?.controller.signal === signal && currentSearch.track;
    if (['taken', 'exact_match_found'].some(value =>
      value === appStore?.status || value === data.googlePlay?.status)) track?.outcome('app_taken');
    if ([us, eu].some(row => row?.status === 'exact_match_found')) track?.outcome('trademark');
  }

  function mount(card) {
    host = card;
    const slot = card.querySelector('.checks-slot');
    if (slot && !slot.contains(box)) slot.replaceChildren(box);
    showChecks();
  }
  async function load() {
    if (!source || signal.aborted) return;
    retry.hidden = true;
    pending = true;
    showChecks();
    status.textContent = 'Checking handles…';
    try {
      const api = await import('./search-api.mjs');
      path ??= await source(api);
      if (signal.aborted) return;
      if (path) {
        const details = await api.loadDetails(path, signal);
        if (signal.aborted) return;
        data = api.mergeChecks(data, details);
        retry.hidden = data.complete !== false;
      }
      status.textContent = retry.hidden ? '' : 'Some checks are still pending.';
    } catch (error) {
      if (signal.aborted) return;
      status.textContent = error.status === 410 ? 'These checks expired. Search the name again.' :
        error.status === 429 ? rateLimit : 'Couldn’t load these checks.';
      retry.hidden = [400, 410].includes(error.status);
    } finally {
      pending = false;
      for (const row of [data.appStore, data.googlePlay, data.trademarks?.us, data.trademarks?.eu]) {
        if (row?.status === 'pending') row.status = 'unknown';
      }
      if (!signal.aborted) showChecks();
    }
  }
  retry.addEventListener('click', load);
  function update(first, term = appleName) {
    data = { ...data, ...first };
    appleName = term;
    showChecks();
  }
  return { box, load, mount, update };
}

// The generator may know only the winning ending. Reuse the domain lookup
// needed for its details token to fill in the rest of the same card.
function refreshDomains(card, item, response, panel) {
  const generated = Boolean(item.domain);
  const initial = generated ? [item, ...item.endings] : item.endings;
  const requested = new Set(initial.map(row => row.domain));
  const rows = new Map(response.items.filter(row => generated || requested.has(row.domain)).map(row => [row.domain, row]));
  for (const row of initial) if (!rows.has(row.domain)) rows.set(row.domain, row);
  const selected = rows.get(item.domain);
  const best = response.best || (selected?.status === 'available' && selected.offer ? selected : null);
  const summary = generated ? item : null;
  const fresh = nameCard(item.name, [...rows.values()], best, { suggestion: summary, priceDate: response.priceDate, showName: true });
  const focused = card.contains(document.activeElement) ? document.activeElement : null;
  refreshCard(card, fresh);
  panel.mount(card);
  panel.update(response.firstChecks, response.query?.name);
  restoreControl(card, focused);
}

function attachChecks(card, item, checks, load = true) {
  const key = nameKey(item.name);
  let panel = checks.panels.get(key);
  if (!panel?.queued) {
    const source = Object.hasOwn(item, 'detailsPath') ? () => item.detailsPath : async api => {
      const response = await api.runSearch('name', { name: item.name, playCacheOnly: true }, checks.signal, item.domain ? 60 : Infinity);
      if (checks.signal.aborted) return null;
      refreshDomains(card, item, response, panel);
      return card.contains(panel.box) ? response.detailsPath : null;
    };
    panel = checksPanel(item.name, source, checks.signal, item.firstChecks ?? {});
    checks.panels.set(key, panel);
  }
  panel.mount(card);
  if (load && !panel.queued) {
    panel.queued = true;
    checks.queue.push(panel);
  }
  drainChecks(checks);
}

function checkQueue(signal) {
  return { signal, panels: new Map(), queue: [], active: 0 };
}

function drainChecks(checks) {
  while (!checks.signal.aborted && checks.active < 4 && checks.queue.length) {
    checks.active++;
    checks.queue.shift().load().finally(() => {
      checks.active--;
      drainChecks(checks);
    });
  }
}
function steering(items, idea) {
  const form = el('form', 'steer-form');
  const choices = el('div', 'steer-choices');
  const names = [...new Set(items.map(item => item.name))];
  const selects = ['Like', 'Also like', 'Avoid'].map(label => {
    const field = el('label', '', label);
    const select = el('select');
    select.append(new Option('Choose a name', ''));
    for (const name of names) select.append(new Option(name, name));
    field.append(select);
    choices.append(field);
    return select;
  });
  const status = statusLine();
  const submit = el('button', 'action', 'Find more names');
  submit.type = 'submit';
  form.append(choices, submit, status);
  form.addEventListener('change', () => {
    if (currentSearch?.submit === submit) cancelSearch();
    const selected = selects.map(select => select.value).filter(Boolean);
    for (const select of selects) {
      for (const option of select.options) {
        option.disabled = !!option.value && option.value !== select.value && selected.includes(option.value);
      }
    }
    status.textContent = '';
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const [first, second, disliked] = selects.map(select => select.value);
    if (!first && !second && !disliked) {
      status.textContent = 'Choose at least one name.';
      selects[0].focus();
      return;
    }
    search('idea', { idea, round: 2, wanted: [first, second].filter(Boolean), avoid: disliked ? [disliked] : [] }, status, submit);
  });
  return form;
}

const nameKey = name => String(name).toLowerCase().replace(/[\s-]/g, '');

function restoreControl(container, focused) {
  if (!focused || focused === document.activeElement || !container?.isConnected) return;
  const label = focused.getAttribute('aria-label');
  const control = focused.isConnected ? focused : [...container.querySelectorAll('a, button, summary')].find(node =>
    (label && node.getAttribute('aria-label') === label) || (focused.href && node.href === focused.href) ||
    (node.tagName === 'SUMMARY' && focused.tagName === 'SUMMARY' && node.textContent === focused.textContent));
  control?.focus({ preventScroll: true });
}

function refreshCard(old, fresh) {
  for (const row of old.querySelectorAll('.offer-row:has(.shop-comparison[open])')) {
    fresh.querySelector(`.offer-row[data-domain="${CSS.escape(row.dataset.domain)}"] .shop-comparison`)?.setAttribute('open', '');
  }
  Object.assign(old.dataset, fresh.dataset);
  old.replaceChildren(...fresh.childNodes);
}

const rowCard = row => row.querySelector('.hunt-card');

function updateIdeaCards(list, items, settling, checks, loadChecks) {
  const existing = new Map([...list.children].map(row => [row.dataset.name, row]));
  const focused = document.activeElement;
  let focusedRow = focused;
  while (focusedRow && focusedRow.parentElement !== list) focusedRow = focusedRow.parentElement;
  const motion = settling && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const before = new Map(motion ? [...existing.values()].map(row => [row, row.getBoundingClientRect()]) : []);
  let next = list.firstElementChild;
  items.forEach(item => {
    const key = nameKey(item.name);
    const card = ideaCard(item);
    const row = existing.get(key) || card;
    existing.delete(key);
    row.dataset.name = key;
    if (row !== card) {
      refreshCard(rowCard(row), rowCard(card));
      row.querySelector('summary').replaceChildren(...card.querySelector('summary').childNodes);
    }
    if (row === next) next = next.nextElementSibling;
    else list.insertBefore(row, next);
    attachChecks(rowCard(row), item, checks, loadChecks);
  });
  for (const row of existing.values()) row.remove();
  list.hidden = !list.childElementCount;
  if (focusedRow && list.contains(focusedRow)) restoreControl(focusedRow, focused);
  const nudge = value => Math.max(-8, Math.min(8, value));
  for (const [row, start] of before) {
    if (row.parentElement !== list) continue;
    const end = row.getBoundingClientRect();
    const x = nudge(start.x - end.x);
    const y = nudge(start.y - end.y);
    if (x || y) row.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }],
      { duration: 160, easing: 'ease-out' });
  }
}

// Close names for a taken name: same-name variants and generated names, each
// registry-confirmed and priced. The two sources fail independently.
async function recover(query, signal, box, seenDomains) {
  const api = await import('./search-api.mjs');
  if (signal.aborted) return;
  const status = statusLine();
  const heading = el('h3', '', 'Similar names');
  const variantList = el('ul', 'hunt-list idea-list');
  const ideaList = el('ul', 'hunt-list idea-list');
  variantList.hidden = ideaList.hidden = true;
  heading.hidden = true;
  box.append(heading, variantList, ideaList, status);
  box.hidden = false;
  status.textContent = 'Checking similar names…';
  const checks = checkQueue(signal);
  let variantItems = [];
  const showVariants = () => {
    updateIdeaCards(variantList, variantItems, false, checks, true);
    variantList.hidden = !variantItems.length;
    heading.hidden = variantList.hidden && ideaList.hidden;
  };
  const labels = api.variantLabels(query);
  const variants = Promise.allSettled(labels.map(label => api.closeVariant(label, signal))).then(results => {
    if (signal.aborted) return;
    variantItems = uniqueIdeas(results.map(result => result.value).filter(Boolean), seenDomains, [query.ascii, query.name]);
    if (ideaList.hidden) showVariants();
    const failed = results.filter(result => result.status === 'rejected');
    if (labels.length && failed.length === labels.length) throw failed[0].reason;
  });
  // On completion, variants claim their domains first, even when the preview arrived first.
  const closeItems = items => uniqueIdeas(items, [...seenDomains, ...variantItems.map(item => item.domain)],
    [query.ascii, query.name, ...variantItems.map(item => item.name)]).slice(0, 6);
  let preview;
  const ideas = api.closeIdeas(query.name, signal).then(response => {
    if (signal.aborted || !response.generationDetails) return response;
    preview = response;
    updateIdeaCards(ideaList, closeItems(response.items), false, checks, false);
    heading.hidden = variantList.hidden && ideaList.hidden;
    status.textContent = moreNames;
    return api.finishIdeas(response, signal);
  });
  const [variantOutcome, ideaOutcome] = await Promise.allSettled([variants, ideas]);
  if (signal.aborted) return;
  if (variantList.hidden) showVariants();
  const result = ideaOutcome.value ?? preview;
  if (result) updateIdeaCards(ideaList, closeItems(result.items), ideaOutcome.status === 'fulfilled' && !!preview,
    checks, true);
  heading.hidden = variantList.hidden && ideaList.hidden;
  const notes = [];
  const failure = (outcome, text) => {
    if (outcome.status !== 'rejected') return;
    notes.push(outcome.reason?.status === 429 ? rateLimit : text);
  };
  failure(variantOutcome, 'Couldn’t check similar spellings.');
  failure(ideaOutcome, preview && !ideaList.hidden ? 'Couldn’t load more names.' : 'Couldn’t load name ideas.');
  if (!variantList.childElementCount && !ideaList.childElementCount) {
    if (!notes.length) notes.push('We couldn’t confirm any similar names are available.');
  }
  status.textContent = [...new Set(notes)].join(' ');
}

// A taken exact domain with fewer than three priced alternatives tops up from the
// same-name variants (get, try, hq, app). Only registry-confirmed, priced picks count.
async function topUpAlternatives(query, signal, list, seenDomains) {
  const api = await import('./search-api.mjs');
  if (signal.aborted) return;
  const status = statusLine();
  list.append(status);
  list.hidden = false;
  status.textContent = 'Checking similar names…';
  const results = await Promise.allSettled(api.variantLabels(query).map(label => api.closeVariant(label, signal)));
  if (signal.aborted) return;
  const room = 5 - list.querySelectorAll(':scope > .item').length;
  const found = uniqueIdeas(results.map(result => result.value).filter(Boolean), seenDomains, [query.ascii, query.name]);
  for (const item of found.slice(0, Math.max(0, room))) {
    const row = endingRow(item, item, null, true);
    if (item.shareUrl) {
      row.querySelector('.inside').append(link('View domain offers', item.shareUrl, 'receipt-link'));
      currentSearch?.track.share(item.shareUrl);
    }
    status.before(row);
  }
  const failed = results.filter(result => result.status === 'rejected');
  status.textContent = failed.length && failed.length === results.length
    ? (failed[0].reason?.status === 429 ? rateLimit : 'Couldn’t check similar spellings.') : '';
  list.hidden = !list.querySelector(':scope > .item') && !status.textContent;
}

function uniqueIdeas(items, excludedDomains = [], excludedNames = []) {
  const domains = new Set(excludedDomains);
  const names = new Set(excludedNames.map(nameKey));
  return items.filter(item => {
    const name = nameKey(item.name);
    if (domains.has(item.domain) || names.has(name)) return false;
    domains.add(item.domain);
    names.add(name);
    return true;
  });
}

function renderName(page, response, name, requested, signal) {
  const { card, heading, others, alternatives } = answerCard(name, response, requested);
  page.append(card);
  const panel = checksPanel(name, response.detailsPath && (() => response.detailsPath), signal, response.firstChecks,
    response.query?.name, !card.querySelector(':scope > .offer-row'));
  panel.mount(card);
  panel.load();
  const answered = card.querySelector(':scope > .offer-row');
  if (others.length) page.append(endingsList(answered, others, response.best, response.priceDate));
  if (!response.items.some(item => item.status === 'available') && response.query?.exactDomain && !response.endingsError) {
    const taken = response.complete && requested?.status === 'taken' && response.items.every(item => item.status === 'taken');
    const line = el('p', 'ending-summary', taken ? 'All checked endings are taken.' : 'No available endings confirmed.');
    const ideas = el('button', 'hint-switch', 'Find new names');
    ideas.type = 'submit';
    ideas.setAttribute('form', 'main-search');
    ideas.dataset.seed = response.query.name;
    line.append(' ', ideas);
    card.querySelector('.checks-slot').before(line);
  }
  if (response.endingsError) {
    card.after(el('p', 'hunt-status', response.endingsError === 'rate-limited' ? rateLimit : 'Couldn’t check other endings.'));
  }
  if (alternatives && requested?.status === 'taken' && !response.endingsError && response.query &&
      alternatives.querySelectorAll(':scope > .item').length < 3) {
    topUpAlternatives(response.query, signal, alternatives, new Set(response.items.map(item => item.domain))).catch(() => {});
  }
  if (response.leadingTaken && !response.query.exactDomain) {
    const recovery = el('section', 'recovery');
    recovery.setAttribute('aria-label', 'Similar names');
    recovery.hidden = true;
    page.append(recovery);
    recover(response.query, signal, recovery, new Set(response.items.map(item => item.domain))).catch(() => {});
  }
  return heading;
}

async function copyText(text, status) {
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = 'Copied.';
    recordUsage('copy_confirmed');
  } catch {
    status.textContent = text;
    const range = document.createRange();
    range.selectNodeContents(status);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }
}

// Share results on the ideas page: every name's receipt link, copyable together.
function shortlistShare(sharing) {
  const dialog = el('dialog', 'share-dialog');
  dialog.id = 'share-shortlist';
  const title = el('h2', '', 'Share the shortlist');
  title.id = 'share-shortlist-title';
  dialog.setAttribute('aria-labelledby', title.id);
  const list = el('ul');
  const copy = el('button', '', 'Copy shortlist');
  copy.type = 'button';
  const status = el('p');
  status.setAttribute('role', 'status');
  const close = el('button', '', 'Close');
  close.type = 'button';
  close.dataset.close = '';
  dialog.append(title, list, copy, status, close);
  const open = el('button', 'share-open', 'Share results');
  open.type = 'button';
  open.setAttribute('aria-haspopup', 'dialog');
  open.addEventListener('click', () => {
    status.textContent = '';
    dialog.showModal();
  });
  copy.addEventListener('click', () => copyText([...list.querySelectorAll('a')].map(node => node.textContent + ' ' + node.href).join('\n'), status));
  close.addEventListener('click', () => dialog.close());
  return {
    update(items, fallback) {
      const shared = items.filter(item => item.shareUrl);
      list.replaceChildren(...shared.map(item => {
        const row = el('li');
        row.append(link(item.name, item.shareUrl));
        return row;
      }));
      sharing.querySelector('.share-link')?.remove();
      if (shared.length) {
        if (!sharing.contains(open)) sharing.prepend(open, dialog);
      } else {
        open.remove();
        dialog.remove();
        if (fallback) sharing.prepend(link('Share results', fallback, 'share-link'));
      }
      if (fallback) currentSearch?.track.share(fallback);
    }
  };
}

function renderIdeas(page, sharing, input, response, signal) {
  const card = el('article', 'receipt ideas');
  const head = el('header', 'results-head topline');
  const heading = el('h2', '', input.round === 2 ? 'More name ideas' : 'Name ideas');
  heading.tabIndex = -1;
  head.append(heading);
  const plate = answerPlate(head);
  if (input.idea) plate.firstElementChild.append(el('p', 'context', input.idea));
  card.append(plate);
  const list = el('ul', 'hunt-list idea-list list');
  const status = statusLine();
  status.classList.add('idea-progress');
  const followUp = el('div');
  const pending = !!response.generationDetails;
  const share = shortlistShare(sharing);

  const checks = checkQueue(signal);
  card.append(list, status);
  page.append(card, followUp);

  function render(result, settled, error) {
    const items = uniqueIdeas(result.items);
    updateIdeaCards(list, items, settled && pending && !error, checks, settled);
    share.update(items, result.shareUrl);
    if (!settled) {
      status.textContent = !items.length && result.suggestions?.length
        ? 'Checking domains for ' + result.suggestions.join(', ') + '…' : moreNames;
      return;
    }
    status.textContent = error ? (items.length ? 'Couldn’t load more names.' : 'Couldn’t finish the search. Try again.') : result.recoveryNotice ?? '';
    if (items.length && input.round !== 2) {
      const refine = el('details', 'refine');
      refine.append(el('summary', '', 'Refine these ideas'), steering(items, input.idea));
      followUp.append(refine);
    }
    if (!items.length && !error && !result.recoveryNotice) status.textContent = 'No available names confirmed at $60 or less for 3 years. Try another description.';
  }

  render(response, !pending);
  if (!pending) return { heading, finish: null };
  const clearProgress = () => { status.textContent = ''; };
  signal.addEventListener('abort', clearProgress, { once: true });
  return { heading, finish: async function finish(loadFinal) {
    try {
      const final = await loadFinal(response, signal);
      if (!signal.aborted) render(final, true);
    } catch {
      if (!signal.aborted) render(response, true, true);
    } finally {
      signal.removeEventListener('abort', clearProgress);
    }
  } };
}

function showResults() {
  // Return from a disclosure to these results, even if the search began at a home anchor.
  if (location.hash === '#how-it-works' || location.hash === '#panel-personal') {
    history.replaceState(history.state, '', location.pathname + location.search);
  }
  document.body.classList.add('showing-results', 'result');
  document.body.classList.remove('search-open');
}

function renderPage(mode, input, response, signal) {
  const items = response.items;
  const exact = response.query?.exactDomain;
  const requested = exact && items.find(item => item.domain === exact);
  const sharing = el('nav', 'result-sharing minor');
  sharing.setAttribute('aria-label', 'Result sharing');
  const page = document.createDocumentFragment();
  let heading;
  let finish = null;
  if (mode === 'idea') {
    ({ heading, finish } = renderIdeas(page, sharing, input, response, signal));
  } else if (mode === 'name') {
    heading = renderName(page, response, response.query?.ascii || input.name.split('.')[0], requested, signal);
    if (response.shareUrl) {
      sharing.append(link('Share results', response.shareUrl));
      currentSearch?.track.share(response.shareUrl);
    }
    if (requested?.status === 'taken') {
      const suggestWatch = () => document.dispatchEvent(new CustomEvent('watch-suggestion', { detail: exact }));
      suggestWatch();
      const watch = link('Watch ' + exact, '#watch-domain');
      // The watch form stays tucked away on results until Watch is chosen.
      watch.addEventListener('click', () => {
        suggestWatch();
        setTimeout(() => document.getElementById('watch-domain')?.focus());
      });
      watch.setAttribute('aria-label', 'Watch ' + exact);
      sharing.append(watch);
      const takenEndings = items.filter(item => item.status === 'taken' && item !== requested);
      if (takenEndings.length) {
        const otherWatches = el('p', 'watch-other-endings', 'Watch another ending ');
        for (const item of takenEndings) otherWatches.append(' ', watchLink(item.domain, endingOf(item.domain)));
        document.getElementById('watch').append(otherWatches);
      }
    }
  } else {
    const head = el('header', 'results-head');
    heading = el('h2', '', 'Domains for ' + input.fullName);
    heading.tabIndex = -1;
    head.append(heading);
    page.append(head);
    const groups = new Map();
    const checks = checkQueue(signal);
    for (const item of items) {
      const name = item.domain.split('.')[0];
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(item);
    }
    const availableFirst = [...groups].sort(([, a], [, b]) =>
      Number(b.some(item => item.offer)) - Number(a.some(item => item.offer)));
    for (const [name, endings] of availableFirst) {
      const showName = endings.some(item => item.status !== 'unknown');
      const card = nameCard(name, endings, null, { priceDate: response.priceDate, showName });
      page.append(card);
      if (endings.some(item => item.status === 'available')) attachChecks(card, { name, endings }, checks);
    }
    if (response.shareUrl) {
      sharing.append(link('Share results', response.shareUrl));
      currentSearch?.track.share(response.shareUrl);
    }
  }
  page.append(sharing);
  pages.replaceChildren(page);
  region.hidden = false;
  document.getElementById('real-search').hidden = true;
  showResults();

  return { heading, finish };
}

function scrollToAnswer(target, block = 'start') {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  target.scrollIntoView({ block, behavior: reduce ? 'instant' : 'smooth' });
}

const loading = {
  idea: 'Finding name ideas…',
  name: 'Checking domains and prices…',
  personal: 'Checking domains for your name…'
};

function trackSearch(kind) {
  recordUsage('search', 'site', kind);
  const outcomes = new Set();
  const links = new Set();
  return {
    outcome(value) {
      if (outcomes.has(value)) return;
      outcomes.add(value);
      recordUsage('outcome', 'site', kind, value);
    },
    share(url) {
      if (links.has(url)) return;
      links.add(url);
      recordUsage('share_created');
    },
  };
}

async function search(mode, input, status, submit) {
  if (submit.hasAttribute('aria-disabled')) return;
  cancelSearch();
  const form = submit.form;
  const ownsFocus = () => form.contains(document.activeElement) || document.activeElement === document.body;
  function returnToField() {
    if (!ownsFocus()) return;
    form.querySelector('input, select')?.focus({ preventScroll: true });
    scrollToAnswer(form, 'center');
  }
  const controller = new AbortController();
  const kind = mode === 'personal' ? 'own_name' : mode === 'name' && input.name.includes('.') ? 'exact_domain' : mode;
  const track = trackSearch(kind);
  currentSearch = { controller, status, submit, track };
  if (input.round !== 2) clearResults();
  document.getElementById('real-search').hidden = true;
  status.textContent = loading[mode];
  submit.setAttribute('aria-disabled', 'true');
  try {
    const { runSearch, finishIdeas } = await import('./search-api.mjs');
    if (controller.signal.aborted) return;
    let response = await runSearch(mode, input, controller.signal);
    if (controller.signal.aborted) return;
    if (response.generationDetails && !response.items.length && !response.suggestions?.length) {
      status.textContent = moreNames;
      response = await finishIdeas(response, controller.signal);
      if (controller.signal.aborted) return;
    }
    if (!response.suggestions?.length && !response.query?.exactDomain && !response.items.some(item => item.status !== 'unknown')) {
      if (mode === 'idea') status.textContent = 'No available names confirmed at $60 or less for 3 years. Try another description.';
      else if (mode === 'personal' && response.complete !== false && !response.items.length) {
        status.textContent = 'No domains found for this spelling. Try another spelling.';
      } else status.textContent = 'Couldn’t confirm any domains. Try again.';
      track.outcome('pick_no');
      returnToField();
      return status;
    }
    const focusResult = ownsFocus();
    const { heading, finish } = renderPage(mode, input, response, controller.signal);
    status.textContent = '';
    const firstCard = pages.querySelector('.hunt-card:not([hidden])');
    const offer = firstCard?.querySelector('.offer-row');
    const watch = pages.querySelector('a[aria-label^="Watch "]');
    if (response.query?.exactDomain) {
      const exact = response.items.find(item => item.domain === response.query.exactDomain);
      const verdict = { available: 'Available', taken: 'Taken', reserved: 'Reserved by the registry' }[exact?.status] || 'Couldn’t confirm';
      announcement.textContent = response.query.exactDomain + ': ' + verdict + '.';
    } else if (offer) announcement.textContent = offer.dataset.domain + ': Available.';
    else if (watch) announcement.textContent = watch.getAttribute('aria-label').slice(6) + ': Taken.';
    if (focusResult) {
      heading.focus({ preventScroll: true });
      scrollToAnswer(input.round === 2 ? heading : document.getElementById('top'));
    }
    // An initial ideas card is already visible, even if its check settles later.
    const picked = () => Boolean(pages.querySelector('.best-domain'));
    const hasPick = picked();
    if (hasPick) track.outcome('pick_yes');
    await finish?.(finishIdeas);
    if (!controller.signal.aborted) {
      if (!hasPick) track.outcome(picked() ? 'pick_yes' : 'pick_no');
      if (response.complete && !response.endingsError && response.items.length &&
          (!response.query?.exactDomain || response.items.some(item => item.domain === response.query.exactDomain)) &&
          response.items.every(item => item.status === 'taken')) track.outcome('all_taken');
    }
    return heading;
  } catch (error) {
    if (controller.signal.aborted) return;
    if (error.status === 429) status.textContent = rateLimit;
    else if ([400, 422].includes(error.status)) {
      status.textContent = {
        idea: 'Describe your idea in up to 400 characters.',
        name: 'Enter a valid name or domain.',
        personal: 'Enter your full name using up to 80 characters.'
      }[mode];
    }
    else if (navigator.onLine === false) status.textContent = 'You’re offline. Reconnect and search again.';
    else if (error.name === 'TimeoutError') status.textContent = 'The search timed out. Try again.';
    else status.textContent = 'Couldn’t finish the search. Try again.';
    returnToField();
    return status;
  } finally {
    if (!controller.signal.aborted) submit.removeAttribute('aria-disabled');
  }
}

const hints = {
  name: ['Name search', 'Search as an idea'],
  idea: ['Name ideas', 'Search as a name']
};

const linkedSearch = new URL(location.href);
const linkedName = linkedSearch.searchParams.get('q')?.trim();
if (linkedSearch.searchParams.has('q')) {
  linkedSearch.searchParams.delete('q');
  history.replaceState(history.state, '', linkedSearch);
}

for (const form of document.querySelectorAll('.hunt-form')) {
  const field = form.querySelector('input');
  const submit = form.querySelector('.hunt-submit');
  const hint = form.querySelector('.search-hint');
  const switcher = hint?.querySelector('.hint-switch');
  const status = statusLine();
  form.append(status);
  // A one-click switch overrides the guess until the text changes.
  let override = null;
  let submitted = null;
  const modeNow = () => form.dataset.mode === 'personal' ? 'personal' : override || guessMode(field.value);

  function updateHint() {
    if (!hint) return;
    const mode = modeNow();
    hint.hidden = !mode;
    if (!mode) {
      hint.firstElementChild.textContent = '';
      return;
    }
    const [description, switchLabel] = hints[mode];
    if (hint.firstElementChild.textContent !== description) {
      hint.firstElementChild.textContent = description;
      switcher.textContent = switchLabel;
    }
  }

  async function run(mode) {
    const value = field.value.trim();
    if (mode === 'name' && value.includes('.') && !validDomainForm(normalize(value))) {
      status.textContent = 'Enter a valid name or domain.';
      field.setAttribute('aria-invalid', 'true');
      field.focus();
      return;
    }
    let problem = '';
    if (!value) problem = mode === 'personal' ? 'Enter your full name using up to 80 characters.' : 'Enter a name or describe your idea.';
    else if (mode === 'personal' && value.length > 80) problem = 'Enter your full name using up to 80 characters.';
    else if (mode === 'idea' && normalize(value).length < 3) problem = 'Describe your idea in at least 3 characters.';
    if (problem) {
      field.setCustomValidity(problem);
      field.reportValidity();
      return;
    }
    if (form.dataset.mode === 'auto') {
      submitted = field.value;
      showPath(null);
    }
    const input = mode === 'personal' ? { fullName: value.replace(/’/g, "'").replace(/\s+/g, ' ') } :
      { [mode]: mode === 'name' ? normalize(value) : value };
    await search(mode, input, status, submit);
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const seed = event.submitter?.dataset.seed;
    if (seed) {
      field.value = 'names like ' + seed;
      override = 'idea';
      updateHint();
    }
    run(modeNow());
  });
  switcher?.addEventListener('click', () => {
    override = modeNow() === 'name' ? 'idea' : 'name';
    updateHint();
    field.setCustomValidity('');
    field.removeAttribute('aria-invalid');
    status.textContent = '';
    // Already searched this text: run it the other way now and drop the old answer.
    if (submitted !== null && submitted === field.value) {
      cancelSearch();
      run(override);
    }
  });
  if (form.dataset.mode === 'auto') field.addEventListener('focus', () => {
    document.querySelector('.search-paths').hidden = false;
  });
  field.addEventListener('input', () => {
    field.setCustomValidity('');
    field.removeAttribute('aria-invalid');
    override = null;
    submitted = null;
    updateHint();
    if (currentSearch?.submit === submit) {
      cancelSearch();
      clearResults();
    } else if (currentSearch?.submit.hasAttribute('aria-disabled')) cancelSearch();
    status.textContent = '';
  });
  submit.disabled = false;
  if (form.id === 'main-search' && linkedName) {
    field.value = linkedName.slice(0, field.maxLength);
    override = 'name';
    run(override);
  }
  updateHint();
}

for (const path of paths) {
  const panel = document.getElementById(path.getAttribute('aria-controls'));
  path.addEventListener('click', event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const opening = panel.hidden;
    cancelSearch();
    clearResults();
    showPath(opening ? path : null);
    if (opening) panel.querySelector('input').focus();
  });
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    cancelSearch();
    clearResults();
    showPath(null);
    path.focus();
  });
}

// The result header shows Search again; it opens the same search form.
const searchAgain = document.querySelector('.search-again');
searchAgain?.addEventListener('click', event => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  document.body.classList.add('search-open');
  const field = document.getElementById('name');
  field.focus();
  field.select();
});

function openLinkedPath() {
  const path = paths.find(link => link.hash === location.hash);
  if (path) {
    path.parentElement.hidden = false;
    cancelSearch();
    clearResults();
    showPath(path);
    document.getElementById(path.getAttribute('aria-controls')).querySelector('input').focus();
  }
}
openLinkedPath();
window.addEventListener('hashchange', openLinkedPath);
