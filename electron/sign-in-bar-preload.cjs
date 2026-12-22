const { ipcRenderer } = require('electron');

// The bar needs one message only, so nothing is exposed to its page.
window.addEventListener('DOMContentLoaded', () => {
  document.getElementById('paste').addEventListener('click', () => {
    ipcRenderer.send('claude-widget:paste-sign-in-link');
  });
});
