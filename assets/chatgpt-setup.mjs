import { copyCode, manualCopy } from './setup-copy.mjs';

const button = document.getElementById('chatgpt-copy');
const url = document.getElementById('chatgpt-url');
const status = document.getElementById('copied');

button.addEventListener('click', async () => {
  status.textContent = await copyCode(url) ? 'URL copied.' : manualCopy;
});
button.hidden = false;
