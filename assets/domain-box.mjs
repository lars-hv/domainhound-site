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

function cheapest(item) {
  return item.quotes.filter(quote => quote.buyUrl && !quote.dataOnly).sort(byPrice)[0];
}

function offerLink(parent, item, offer, label, style) {
  const buy = link(label, offer.buyUrl, style);
  parent.append(buy);
  const terms = [];
  if (offer.minimumYears > 1) terms.push(usd.format(offer.firstPaymentUsd) + ' upfront for ' + offer.minimumYears + ' years.');
  if (offer.needsCloudflareDns) terms.push('Cloudflare requires its own DNS.');
  if (terms.length) parent.append(el('p', 'small', terms.join(' ')));
  const disclosure = configureBuyLink(buy, offer, item.domain, 'p');
  if (disclosure) parent.append(disclosure);
}

function watchForm(domain) {
  const form = el('form', 'stack');
  form.noValidate = true;
  form.setAttribute('aria-label', "Tell me when it's free.");
  form.innerHTML = `
    <h3>Tell me when it's free.</h3>
    <input type="hidden" id="watch-domain">
    <div class="watch-field">
      <label for="watch-email" class="visually-hidden">Email</label>
      <div class="watch-controls">
        <input id="watch-email" type="email" autocomplete="email" maxlength="254" required placeholder="Email" autocapitalize="none" spellcheck="false">
        <button type="submit" class="action watch-submit" disabled>Watch it</button>
      </div>
    </div>
    <p class="small">We email you if it expires or comes free.</p>
    <label class="small watch-news"><input type="checkbox" id="watch-news"> <span>Yes, email me news about Domain Hound and other developer tools from BrightBoard AS. At most twice a month. Unsubscribe any time.</span></label>
    <div hidden><label for="watch-website">Website</label><input id="watch-website" tabindex="-1" autocomplete="off"></div>
    <p id="watch-status" role="status"></p>`;
  bindWatch(form, domain);
  return form;
}

function availableOffers(items) {
  const seen = new Set();
  const offers = [];
  for (const item of items) {
    if (item.status !== 'available' || item.premium || item.eligibility || seen.has(item.domain)) continue;
    const offer = cheapest(item);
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
    if (showNames) li.append(el('strong', '', item.name), ' · ');
    offerLink(li, item, offer, item.domain + ' · ' + usd.format(offer.firstYearUsd) + ' at ' + offer.shop);
    list.append(li);
  }
  container.append(el('h3', '', title), list);
}

async function alternatives(container, response, requested, signal) {
  const stem = requested.domain.split('.')[0];
  // A single-domain reply can show the watch before the remaining endings arrive.
  if (response.query?.exactDomain && response.items.length === 1) {
    response = await runSearch('name', { name: stem, playCacheOnly: true }, signal);
    if (signal.aborted) return;
  }
  const items = response.items.filter(item => item.domain !== requested.domain);
  const sameName = item => item.domain.split('.')[0] === stem;
  const sorted = rows => availableOffers(rows).sort((a, b) => byPrice(a.offer, b.offer) || a.item.domain.localeCompare(b.item.domain));
  const endings = sorted(items.filter(sameName));
  const variants = items.filter(item => !sameName(item));
  const show = () => {
    const choices = [...endings, ...sorted(variants)].slice(0, 5);
    showOptions(container, choices, 'Free right now:');
    return choices.length;
  };
  if (show() === 5 || response.endingsError || !response.query) return;

  // Older checks return endings only. Use the same close-name checks as /search/.
  const results = await Promise.allSettled(variantLabels(response.query).map(name =>
    runSearch('name', { name, playCacheOnly: true }, signal)));
  if (signal.aborted) return;
  for (const result of results) {
    if (result.status === 'fulfilled') variants.push(...result.value.items.filter(item => !sameName(item)));
  }
  const count = show();
  if (!count && results.some(result => result.status === 'rejected')) container.textContent = busyMessage;
}

function renderDomain(answer, response, value, signal) {
  const host = value.includes('.') ? value : (response.query?.ascii || value.replace(/\s/g, '')) + '.com';
  const exact = new URL('https://' + host).hostname.replace(/\.$/, '');
  const item = response.items.find(row => row.domain === exact);
  if (!item || !['available', 'taken'].includes(item.status)) throw new Error('Unconfirmed domain');
  const taken = item.status === 'taken';
  const title = el('h2', '', exact + (taken ? ' is taken.' : ' is free.'));
  title.tabIndex = -1;
  answer.append(title);
  if (form.contains(document.activeElement)) title.focus({ preventScroll: true });
  if (taken) {
    answer.append(watchForm(exact));
    const list = el('div');
    answer.append(list);
    return alternatives(list, response, item, signal);
  }
  const offer = cheapest(item);
  if (item.eligibility) {
    const condition = item.eligibility.note || item.eligibility.need;
    const requirement = typeof condition === 'string' && condition.trim();
    answer.append(el('p', '', requirement || 'Check who can buy this domain.'));
    if (!requirement) return;
  }
  if (!offer) {
    answer.append(el('p', '', typeof item.premium === 'string' ? item.premium : 'No standard price listed.'));
    return;
  }
  answer.append(el('p', '', usd.format(offer.firstYearUsd) + ' first year at ' + offer.shop +
    ', the cheapest we found. Renews at ' + usd.format(offer.renewalUsd) + '.'));
  offerLink(answer, item, offer, 'Buy at ' + offer.shop, 'action');
}

const box = document.querySelector('.domain-box');
const form = box.querySelector('form');
const field = form.querySelector('textarea');
const answer = box.querySelector('.domain-answer');
const status = box.querySelector('.domain-status');
let current;

function reset() {
  current?.abort();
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
  current = new AbortController();
  const { signal } = current;
  const kind = mode === 'name' && value.includes('.') ? 'exact_domain' : mode;
  recordUsage('search', 'site', kind);
  status.textContent = mode === 'idea' ? 'Finding name ideas…' : 'Checking domains and prices…';
  try {
    const input = mode === 'name' ? { name: value, expandExact: false } : { idea: value };
    let result = await runSearch(mode, input, signal);
    if (signal.aborted) return;
    answer.hidden = false;
    status.textContent = '';
    if (mode === 'name') {
      await renderDomain(answer, result, value, signal);
    } else {
      const render = () => showOptions(answer, availableOffers(result.items), 'Names with available domains', true);
      render();
      if (result.generationDetails) {
        status.textContent = 'Checking more names…';
        result = await finishIdeas(result, signal);
        if (signal.aborted) return;
        render();
      }
      if (answer.childElementCount) {
        status.textContent = '';
        const heading = answer.querySelector('h3');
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
