const { ipcRenderer } = require('electron');

const MESSAGES = {
  empty: 'Copy the link in the email first, then paste it here.',
  invalid: "That isn't a Claude sign-in link. Check that you copied the one in the email from Claude.",
  unreadable:
    "This link can't be checked here. Open it in your browser, then enter the code it shows in the page below.",
  failed: "The link couldn't be opened. Check your connection and try again.",
  opened: 'Link opened. Follow any steps shown below.',
};

// The bar talks to the main process from here only, so nothing is exposed to its page.
window.addEventListener('DOMContentLoaded', () => {
  const form = document.getElementById('form');
  const input = document.getElementById('link');
  const status = document.getElementById('status');
  let busy = false;

  const submit = async () => {
    if (busy) return;
    busy = true;
    let result = 'empty';
    if (input.value.trim()) {
      result = await ipcRenderer
        .invoke('claude-widget:open-sign-in-link', input.value)
        .catch(() => 'failed');
    }
    busy = false;
    status.textContent = MESSAGES[result];
    status.className = result === 'opened' ? '' : 'error';
    if (result === 'opened') input.value = '';
    else input.select();
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void submit();
  });
  // Pasting is enough on its own; the value is only there once the event has finished.
  input.addEventListener('paste', () => setTimeout(submit, 0));
});
