import { recordUsage } from '../usage.mjs';

const url = new URL(location.href);

if (!url.searchParams.has('q') && (url.hash === '#watch' || url.hash === '#watch-domain')) {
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
