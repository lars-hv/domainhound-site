import { recordUsage } from './usage.mjs';

export const manualCopy = 'Text selected. Use your device’s Copy action.';

export async function copyCode(code) {
  try {
    await navigator.clipboard.writeText(code.textContent);
    recordUsage('copy_confirmed');
    return true;
  } catch {
    const range = document.createRange();
    range.selectNodeContents(code);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    try {
      if (document.execCommand('copy')) {
        selection.removeAllRanges();
        recordUsage('copy_confirmed');
        return true;
      }
    } catch { /* Leave the text selected for manual copy. */ }
    return false;
  }
}
