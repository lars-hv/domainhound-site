import { recordUsage } from '../usage.mjs';

const url = new URL(location.href);
const oldSearchAnchors = ['#search', '#real-search', '#search-results', '#name', '#panel-personal', '#close'];

// Keep existing links and the SF search form working after the search move.
if (url.searchParams.has('q') || oldSearchAnchors.includes(url.hash)) {
  url.pathname = '/search/';
  location.replace(url.href);
} else if (url.hash === '#watch' || url.hash === '#watch-domain') {
  url.pathname = '/watch/';
  location.replace(url.href);
}

for (const link of document.querySelectorAll('a[data-client]')) {
  const recordInstall = () => recordUsage('install', link.dataset.client);
  link.addEventListener('click', recordInstall);
  link.addEventListener('auxclick', event => {
    if (event.button === 1) recordInstall();
  });
}
