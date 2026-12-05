import { recordUsage } from './usage.mjs';
import { copyCode, manualCopy } from './setup-copy.mjs';

const byId = id => document.getElementById(id);
const clients = document.querySelectorAll('button[data-client]');
const instructions = document.querySelectorAll('[data-for-client]');
const step = byId('setup-step');
const copied = byId('copied');
step.hidden = true;
document.querySelector('a[data-client="claude"]').addEventListener('click', () => recordUsage('install', 'claude'));
byId('chatgpt-copy').hidden = false;
byId('other-copy').hidden = false;

for (const button of clients) {
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', async () => {
    recordUsage('install', button.dataset.client.replaceAll('-', '_'));
    for (const option of clients) option.setAttribute('aria-pressed', String(option === button));
    for (const item of instructions) item.hidden = item.dataset.forClient !== button.dataset.client;
    step.hidden = false;
    copied.textContent = '';
    const code = step.querySelector('[data-for-client]:not([hidden]) [data-copy]');
    if (!code) return;
    const ok = await copyCode(code);
    if (button.getAttribute('aria-pressed') === 'true') {
      const success = button.dataset.client === 'codex-app' ? 'URL copied.' : 'Command copied. Then ask “Is lanternbay.com available?”';
      copied.textContent = ok ? success : manualCopy;
    }
  });
}

byId('chatgpt-copy').addEventListener('click', async () => {
  const ok = await copyCode(byId('chatgpt-url'));
  if (!byId('chatgpt-copy').closest('[data-for-client]').hidden) copied.textContent = ok ? 'URL copied.' : manualCopy;
});

byId('other-copy').addEventListener('click', async () => {
  byId('other-status').textContent = await copyCode(byId('other-config')) ? 'Config copied.' : manualCopy;
});
