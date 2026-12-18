import { finishIdeas, runSearch, variantLabels } from './search-api.mjs';
import { guessMode, normalize, submitOnEnter, validDomainForm } from './search-mode.mjs';
import { configureBuyLink, el, link } from './search-links.mjs';
import { bindWatch, busyMessage } from './watch.js';
import { recordUsage } from './usage.mjs';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

// The card promises the lowest first-year price a visitor can actually buy.
function byPrice(a, b) {
  return a.firstYearUsd - b.firstYearUsd || a.firstPaymentUsd - b.firstPaymentUsd || a.renewalUsd - b.renewalUsd;
}

function bookable(item) {
  return item.quotes.filter(quote => quote.buyUrl && !quote.dataOnly);
}

function offerLink(parent, item, offer, label, style, target = parent) {
  const buy = link(label, offer.buyUrl, style);
  target.append(buy);
  if (target !== parent) buy.setAttribute('aria-label', item.domain + ' · ' + usd.format(offer.firstYearUsd) + ' at ' + offer.shop);
  const terms = [];
  if (offer.minimumYears > 1) terms.push(usd.format(offer.firstPaymentUsd) + ' upfront for ' + offer.minimumYears + ' years.');
  if (offer.needsCloudflareDns) terms.push('Cloudflare requires its own DNS.');
  if (terms.length) parent.append(el('p', 'small', terms.join(' ')));
  const disclosure = configureBuyLink(buy, offer, item.domain, 'p');
  if (disclosure) parent.append(disclosure);
}

function watchForm(domain) {
  const form = el('form', 'controls watch');
  form.noValidate = true;
  form.setAttribute('aria-label', 'Watch it');
  form.innerHTML = `
    <input type="hidden" id="watch-domain">
    <input id="watch-email" type="email" aria-label="Your email" placeholder="Your email" autocomplete="email" maxlength="254" required autocapitalize="none" spellcheck="false">
    <button type="submit" class="watch-submit" disabled>Watch it</button>
    <div hidden><label for="watch-website">Website</label><input id="watch-website" tabindex="-1" autocomplete="off"></div>
    <p id="watch-status" role="status"></p>`;
  bindWatch(form, domain);
  return form;
}

const priceDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const expiryDay = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' });

function dateOf(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value)) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value.slice(0, 10)) ? date : null;
}

function buyerFacts(item) {
  const facts = el('div');
  const dates = [];
  const registered = dateOf(item.registeredAt);
  const expires = dateOf(item.expires);
  if (registered) dates.push(`Registered since ${registered.getUTCFullYear()}.`);
  if (expires) dates.push(`Paid through ${expiryDay.format(expires)}.`);
  if (dates.length) facts.append(el('p', '', dates.join(' ')));
  if (item.sale) {
    const { price, currency, venue, listingUrl, kind } = item.sale;
    const fixed = kind === 'fixed' && Number.isFinite(price) && price > 0 && /^[A-Z]{3}$/.test(currency);
    const amount = fixed ? new Intl.NumberFormat('en-US', {
      style: 'currency', currency, minimumFractionDigits: Number.isInteger(price) ? 0 : 2
    }).format(price) : '';
    const where = venue === 'own site' ? 'its own site' : venue;
    facts.append(link(`Listed for sale${amount ? ' at ' + amount : ''} on ${where}.`, listingUrl, 'hit'));
  }
  return facts;
}

function priceRow(offer) {
  const row = el('tr');
  const shop = el('th', '', offer.shop);
  shop.scope = 'row';
  row.append(shop);
  for (const [label, value] of [['First year', offer.firstYearUsd], ['Renews at', offer.renewalUsd], ['3 years', offer.threeYearUsd]]) {
    const cell = el('td', '', usd.format(value));
    cell.dataset.label = label;
    row.append(cell);
  }
  if (offer.renewalUsd > 2 * offer.firstYearUsd) {
    const amount = usd.format(offer.renewalUsd).replace(/\.00$/, '');
    row.cells[2].append(el('span', 'jump', 'Renewal jumps to ' + amount));
  }
  return row;
}

function comparison(answer, item, offers, snapshot) {
  const sort = el('div', 'sort');
  sort.innerHTML = `<span>Sort by</span>
    <button class="quiet" data-by="1">First year</button>
    <button class="quiet" data-by="3">3 years</button>`;
  const table = el('table');
  table.innerHTML = `<thead><tr><th scope="col">Shop</th><th scope="col">First year</th>
    <th scope="col">Renews at</th><th scope="col">3 years</th></tr></thead>`;
  const body = table.createTBody();
  const buy = el('div', 'stack');
  const buttons = sort.querySelectorAll('button');
  function order(by) {
    const byTotal = (a, b) => a.threeYearUsd - b.threeYearUsd || byPrice(a, b);
    offers.sort(by === '3' ? byTotal : byPrice);
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.by === by));
    table.dataset.sort = by;
    for (const column of table.tHead.rows[0].cells) column.removeAttribute('aria-sort');
    table.tHead.rows[0].cells[Number(by)].setAttribute('aria-sort', 'ascending');
    body.replaceChildren(...offers.map(priceRow));
    buy.replaceChildren();
    offerLink(buy, item, offers[0], 'Buy at ' + offers[0].shop, 'button');
  }
  for (const button of buttons) button.addEventListener('click', () => order(button.dataset.by));
  order('1');
  const days = offers.map(offer => dateOf(offer.checkedAt) || dateOf(offer.snapshotDate) || dateOf(snapshot) || dateOf(item.checkedAt));
  const [oldest] = days.filter(Boolean).sort((a, b) => a - b);
  const caption = oldest ? `Prices read ${priceDay.format(oldest)}. Never buys without you.` : 'Never buys without you.';
  answer.append(sort, table, buy, el('p', 'small', caption));
}

function availableOffers(items) {
  const seen = new Set();
  const offers = [];
  for (const item of items) {
    if (item.status !== 'available' || item.premium || item.eligibility || seen.has(item.domain)) continue;
    const offer = bookable(item).sort(byPrice)[0];
    if (offer) {
      offers.push({ item, offer });
      seen.add(item.domain);
    }
  }
  return offers;
}

function showOptions(container, choices, title, showNames = false) {
  container.replaceChildren();
  if (!choices.length) return;
  const list = el('ul', 'domain-options');
  for (const { item, offer } of choices) {
    const li = el('li');
    if (showNames) {
      li.append(el('strong', '', item.name), ' · ');
      offerLink(li, item, offer, item.domain + ' · ' + usd.format(offer.firstYearUsd) + ' at ' + offer.shop, 'hit');
    } else {
      const option = el('div', 'option');
      option.append(item.domain, el('span', '', usd.format(offer.firstYearUsd)));
      li.append(option);
      offerLink(li, item, offer, offer.shop, 'hit', option);
    }
    list.append(li);
  }
  container.append(el(showNames ? 'h1' : 'h2', '', title), list);
}

async function alternatives(container, response, requested, signal) {
  const stem = requested.domain.split('.')[0];
  const siDomain = stem + '.si';
  const priority = [stem + '.ai', siDomain, stem + '.io'];
  let exactSi;
  const variants = [];

  function rank(domain) {
    const index = priority.indexOf(domain);
    if (index >= 0) return index;
    return domain.startsWith(stem + '.') ? priority.length : priority.length + 1;
  }

  function show() {
    if (signal.aborted) return 0;
    const rows = response.items.filter(item => item.domain !== requested.domain && item.domain !== exactSi?.domain);
    if (exactSi) rows.push(exactSi);
    const choices = availableOffers([...rows, ...variants]).sort((a, b) =>
      rank(a.item.domain) - rank(b.item.domain) || byPrice(a.offer, b.offer) || a.item.domain.localeCompare(b.item.domain)
    ).slice(0, 6);
    showOptions(container, choices, 'Available now:');
    return choices.length;
  }

  async function checkSi() {
    const exact = await runSearch('name', { name: siDomain, expandExact: false, playCacheOnly: true }, signal);
    exactSi = exact.items.find(item => item.domain === siDomain);
    if (exactSi) show();
  }

  async function checkEndingsAndVariants() {
    if (response.query?.exactDomain && response.items.length === 1) {
      response = await runSearch('name', { name: stem, playCacheOnly: true }, signal);
    }
    if (signal.aborted || show() === 6 || response.endingsError || !response.query) return;
    const checks = variantLabels(response.query, { includeTry: false }).map(async name => {
      const result = await runSearch('name', { name, playCacheOnly: true }, signal);
      variants.push(...result.items.filter(item => !item.domain.startsWith(stem + '.')));
    });
    const results = await Promise.allSettled(checks);
    if (!show() && !signal.aborted && results.some(result => result.status === 'rejected')) container.textContent = busyMessage;
  }

  const checks = [checkEndingsAndVariants()];
  if (requested.domain === stem + '.com') checks.push(checkSi());
  const results = await Promise.allSettled(checks);
  if (!signal.aborted && !container.childElementCount && results.some(result => result.status === 'rejected')) {
    container.textContent = busyMessage;
  }
}

function renderDomain(answer, response, value, signal) {
  const host = value.includes('.') ? value : (response.query?.ascii || value.replace(/\s/g, '')) + '.com';
  const exact = new URL('https://' + host).hostname.replace(/\.$/, '');
  const item = response.items.find(row => row.domain === exact);
  if (!item || !['available', 'taken'].includes(item.status)) throw new Error('Unconfirmed domain');
  const taken = item.status === 'taken';
  const title = el('h1', '', exact + ' ');
  title.append(el('span', '', taken ? 'is taken.' : 'is available.'));
  title.tabIndex = -1;
  answer.append(title);
  if (form.contains(document.activeElement)) title.focus({ preventScroll: true });
  if (taken) {
    const facts = buyerFacts(item);
    if (facts.childElementCount) answer.append(facts);
    answer.append(watchForm(exact));
    const list = el('div', 'alternatives options');
    answer.append(list);
    return alternatives(list, response, item, signal);
  }
  const offers = bookable(item);
  if (item.eligibility) {
    const condition = item.eligibility.note || item.eligibility.need;
    const requirement = typeof condition === 'string' && condition.trim();
    answer.append(el('p', '', requirement || 'Check who can buy this domain.'));
    if (!requirement) return;
  }
  if (!offers.length) {
    answer.append(el('p', '', typeof item.premium === 'string' ? item.premium : 'No standard price listed.'));
    return;
  }
  comparison(answer, item, offers, response.priceDate);
}

const box = document.querySelector('.domain-box');
const form = box.querySelector('form');
const field = form.querySelector('textarea');
const answer = box.querySelector('.domain-answer');
const check = form.querySelector('button');
const status = box.querySelector('.domain-status');
let current;

function reset() {
  current?.abort();
  box.classList.remove('searching');
  check.classList.remove('quiet');
  answer.replaceChildren();
  answer.hidden = true;
  status.textContent = '';
  field.setCustomValidity('');
}

submitOnEnter(field);
field.addEventListener('input', reset);
form.addEventListener('submit', async event => {
  event.preventDefault();
  reset();
  const value = normalize(field.value);
  const mode = !value.includes(' ') && validDomainForm(value + '.com') ? 'name' : guessMode(value);
  if (!mode || (mode === 'name' && value.includes('.') && !validDomainForm(value))) {
    field.setCustomValidity('Enter a name, domain or idea.');
    field.reportValidity();
    return;
  }
  box.classList.add('searching');
  check.classList.add('quiet');
  current = new AbortController();
  const { signal } = current;
  const kind = mode === 'name' && value.includes('.') ? 'exact_domain' : mode;
  recordUsage('search', 'site', kind);
  const domain = value.includes('.') ? value : value.replace(/\s/g, '') + '.com';
  status.textContent = mode === 'idea' ? 'Finding names you can buy…' : `Sniffing 6 shops for ${domain}…`;
  try {
    const input = mode === 'name' ? { name: value, expandExact: false } : { idea: value };
    let result = await runSearch(mode, input, signal);
    if (signal.aborted) return;
    answer.hidden = false;
    status.textContent = '';
    if (mode === 'name') {
      await renderDomain(answer, result, value, signal);
    } else {
      const render = () => showOptions(answer, availableOffers(result.items), 'Names you can buy today', true);
      render();
      if (result.generationDetails) {
        status.textContent = 'Checking more names…';
        result = await finishIdeas(result, signal);
        if (signal.aborted) return;
        render();
      }
      if (answer.childElementCount) {
        status.textContent = '';
        const heading = answer.querySelector('h1');
        heading.tabIndex = -1;
        if (form.contains(document.activeElement)) heading.focus({ preventScroll: true });
      } else {
        status.textContent = result.namingUnavailable ? busyMessage : 'No available names confirmed. Try another description.';
      }
    }
  } catch {
    if (!signal.aborted) {
      answer.hidden = !answer.childElementCount;
      status.textContent = busyMessage;
    }
  }
});

const linkedSearch = new URL(location.href);
if (linkedSearch.searchParams.has('q')) {
  const query = linkedSearch.searchParams.get('q').trim();
  linkedSearch.searchParams.delete('q');
  history.replaceState(history.state, '', linkedSearch);
  if (query) {
    field.value = query.slice(0, field.maxLength);
    form.requestSubmit();
  }
}
