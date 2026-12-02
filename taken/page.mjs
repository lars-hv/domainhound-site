if (new URLSearchParams(location.search).get('h') === 'b') {
  const heading = document.querySelector('h1');
  heading.replaceChildren('GPT and Claude suggested 2,398 .coms for AI startups without checking. ',
    element('span', '7 in 10', 'ratio'), ' were taken.');
  const headline = heading.textContent;
  const deck = 'Of the 1,669 taken suggestions, 422 (25.3%) were taken in 2026. The median registration year was 2023.';
  document.querySelector('.deck span').textContent = deck;
  document.title = headline + ' · Domain Hound';
  for (const meta of document.querySelectorAll('[property="og:title"], [name="twitter:title"]')) meta.content = headline;
  for (const meta of document.querySelectorAll('[name="description"], [property="og:description"], [name="twitter:description"]')) meta.content = deck;
}

const form = document.querySelector('#lookup-form');
const input = document.querySelector('#domain');
const check = document.querySelector('#check');
const cancel = document.querySelector('#cancel');
const status = document.querySelector('#status');
const results = document.querySelector('#results');
let currentRequest;

const verdicts = new Map([
  ['taken', 'Taken'],
  ['free', 'Available'],
  ['unknown', 'Couldn’t check'],
]);
const dateFormat = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC',
});

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (typeof text === 'string') node.textContent = text;
  if (className) node.className = className;
  return node;
}

function safeDestination(value) {
  if (value === '/#search' || value === 'https://domainhound.dev/#search') return '/#search';
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\s\\\u0000-\u001f\u007f]/u.test(value)) return null;
  try {
    const url = new URL(value);
    // Public domain links only. Keep local addresses, credentials and custom ports out of results.
    if (url.username || url.password || url.port ||
        !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/i.test(url.hostname) ||
        /\.(?:local|localhost|internal|home\.arpa)$/i.test(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

function link(label, value) {
  const href = safeDestination(value);
  if (!href || typeof label !== 'string' || !label.trim()) return null;
  const anchor = element('a', label);
  anchor.href = href;
  anchor.rel = 'noreferrer noopener';
  return anchor;
}

function checkTime(value) {
  if (!value) return 'Check time unavailable';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Check time unavailable';
  return 'Checked ' + dateFormat.format(date) + ' UTC';
}

function recordContent(row, container, text = row.text) {
  if (text) container.append(element('p', text));
  const routes = element('div', '', 'routes');
  for (const route of row.links ?? []) {
    const anchor = link(route.label, route.url);
    if (anchor) routes.append(anchor);
  }
  if (routes.childElementCount) container.append(routes);
  const source = element('p', '', 'source');
  const label = row.source || 'Source unavailable';
  source.append(link(label, row.url) ?? label, ' · ', checkTime(row.checkedAt));
  container.append(source);
}

function recordRow(row) {
  const group = element('div', '', 'record-row');
  const description = element('dd');
  // The lookup returns the elapsed time and full date together, e.g. “Taken 2 days ago, on …”.
  const isStartDate = row.label === 'Current registration' && row.text.startsWith('Taken ');
  const label = isStartDate ? 'Current registration began' : row.label;
  const text = isStartDate ? row.text.slice('Taken '.length) : row.text;
  recordContent(row, description, text);
  group.append(element('dt', label), description);
  return group;
}

function renderResult(result) {
  const verdict = verdicts.get(result.state);
  if (!verdict || typeof result.domain !== 'string' || !Array.isArray(result.rows)) throw new Error('Unexpected lookup result');
  const header = element('div', '', 'receipt');
  const line = element('h3', result.domain + ' · ' + verdict, 'result-line');
  const { registration } = result;
  let copyText;
  if (result.state === 'taken' && registration) {
    const { days, date } = registration;
    line.append(' · since ' + date);
    if (registration.olderThanOneYear) {
      copyText = result.domain + ' has been taken since ' + registration.year + '.';
    } else {
      const elapsed = days.toLocaleString('en-US') + (days === 1 ? ' day' : ' days');
      line.append(' · ' + elapsed + ' before you looked');
      copyText = result.domain + ' was taken ' + elapsed + ' before I looked.';
    }
  }
  const offer = result.rows.find(row => row.offer)?.offer;
  if (result.state === 'free' && offer) {
    line.append(' · ' + offer.shop + ' · $' + offer.firstYear + ' first year · renews at $' +
      offer.renewal + ' · checked ' + offer.checked);
  }
  header.append(line);
  const [first, ...rest] = result.rows;
  if (first?.label === 'Availability') {
    recordContent(first, header, first.text === verdict + '.' ? '' : first.text);
  }
  if (copyText) {
    const sentence = copyText + ' https://domainhound.dev/taken/';
    const share = element('div', '', 'copy-row');
    const copy = element('button', 'Copy');
    copy.type = 'button';
    const feedback = element('span', '');
    feedback.setAttribute('role', 'status');
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(sentence);
        feedback.textContent = 'Copied.';
      } catch {
        feedback.textContent = 'Select the sentence to copy it.';
      }
    });
    share.append(element('p', sentence, 'copy-line'), copy, feedback);
    header.append(share);
  }
  const list = element('dl');
  for (const row of first?.label === 'Availability' ? rest : result.rows) list.append(recordRow(row));
  const details = element('details');
  details.append(element('summary', 'Public records and contact routes'), list);
  results.replaceChildren(header);
  if (result.state === 'taken') {
    const action = link('Find a name you can actually get', '/#search');
    action.className = 'action';
    results.append(action);
  }
  if (list.childElementCount) results.append(details);
  if (result.state === 'free' && !results.querySelector('a[href="/#search"]')) {
    results.append(link('Check the price and buy through Domain Hound', '/#search'));
  } else if (result.state === 'unknown' && !results.querySelector('a[href^="https://lookup.icann.org/"]')) {
    results.append(link('Check the registry record at ICANN Lookup', 'https://lookup.icann.org/en'));
  } else if (result.state === 'taken' && !list.textContent.toLowerCase().includes('escrow')) {
    results.append(element('p', 'Buying from the owner? Use an escrow service that holds payment until the domain transfers.'));
  }
  results.hidden = false;
  status.classList.add('sr-only');
  status.textContent = verdict + ' · ' + result.domain;
}

function clearResults() {
  status.classList.remove('sr-only');
  results.hidden = true;
  results.replaceChildren();
}

function endRequest() {
  currentRequest = undefined;
  if (document.activeElement === cancel) input.focus();
  cancel.hidden = true;
  results.setAttribute('aria-busy', 'false');
}

function stopRequest() {
  currentRequest?.abort();
  endRequest();
}

input.addEventListener('input', () => {
  const wasPending = Boolean(currentRequest);
  stopRequest();
  clearResults();
  status.textContent = wasPending ? 'Check cancelled. Submit the new name to check it.' : '';
});

cancel.addEventListener('click', () => {
  stopRequest();
  status.textContent = 'Check cancelled.';
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  stopRequest();
  clearResults();
  const value = input.value.trim();
  if (!value) {
    status.textContent = 'Enter a name or domain to check.';
    input.focus();
    return;
  }

  const controller = new AbortController();
  currentRequest = controller;
  cancel.hidden = false;
  results.setAttribute('aria-busy', 'true');
  status.textContent = 'Checking public records…';
  try {
    const { lookup } = await import('./lookup.mjs');
    if (currentRequest !== controller) return;
    const result = await lookup(value, { signal: controller.signal });
    if (currentRequest === controller) renderResult(result);
  } catch {
    if (currentRequest !== controller) return;
    results.replaceChildren(link('Open ICANN Lookup', 'https://lookup.icann.org/en'));
    results.hidden = false;
    status.textContent = 'Couldn’t check this name. Check the spelling, try again, or use ICANN Lookup.';
  } finally {
    if (currentRequest === controller) endRequest();
  }
});

document.querySelector('#module-note').hidden = true;
check.disabled = false;
