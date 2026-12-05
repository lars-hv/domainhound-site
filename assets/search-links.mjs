import { recordUsage } from './usage.mjs';

export function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function link(label, href, className) {
  const node = el('a', className, label);
  node.href = href;
  return node;
}

const trackedShops = new Set(['Spaceship', 'Porkbun', 'Namecheap', 'Dynadot', 'Gandi', 'Cloudflare']);

function trackBuy(anchor, shop, domain) {
  if (!trackedShops.has(shop)) return;
  const ending = domain.slice(domain.indexOf('.') + 1);
  if (!/^(?:[a-z0-9-]{1,63}|co\.uk)$/.test(ending)) return;
  const count = () => recordUsage('buy', shop.toLowerCase(), ending);
  anchor.addEventListener('click', count);
  anchor.addEventListener('auxclick', event => {
    if (event.button === 1) count();
  });
}

export function configureBuyLink(anchor, offer, domain, noteTag) {
  if (!offer.paidLink) {
    trackBuy(anchor, offer.shop, domain);
    return;
  }
  anchor.rel = 'sponsored';
  anchor.referrerPolicy = 'no-referrer';
  const note = el(noteTag, 'offer-condition buy-note', offer.referralDisclosure);
  note.append(' ', link('Terms', '/terms/'));
  return note;
}
