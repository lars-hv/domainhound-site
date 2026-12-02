import { recordUsage } from './usage.mjs';

for (const opener of document.querySelectorAll('[data-setup-dialog]')) {
  opener.addEventListener('click', () => {
    const dialog = document.getElementById(opener.dataset.setupDialog);
    for (const status of dialog.querySelectorAll('[role=status]')) status.textContent = '';
    if (dialog.id === 'setup-chatgpt') recordUsage('install', 'chatgpt');
    dialog.showModal();
  });
}

for (const dialog of document.querySelectorAll('.setup-dialog')) {
  dialog.addEventListener('click', async event => {
    if (event.target.closest('[data-close]')) return dialog.close();
    const button = event.target.closest('button[data-copy]');
    if (!button) return;
    const code = document.getElementById(button.dataset.copy);
    const status = dialog.querySelector('[role=status]');
    try {
      await navigator.clipboard.writeText(code.textContent.trim());
      recordUsage('copy_confirmed');
      status.textContent = 'Copied.';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      status.textContent = 'Text selected. Use your device’s Copy action.';
    }
  });
}
for (const guide of document.querySelectorAll('.clients a, .choices a, .client-button, .setup-dialog a')) {
  const client = { '/docs/claude/': 'claude', '/docs/claude-code/': 'claude_code', '/docs/codex/': 'codex' }[guide.pathname];
  if (client) guide.addEventListener('click', () => recordUsage('install', client));
}
