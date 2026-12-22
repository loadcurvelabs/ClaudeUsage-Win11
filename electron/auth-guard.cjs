function isHttpsUrl(url) {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Allows HTTPS OAuth/SSO flows (e.g. Google/Apple sign-in) inside the same isolated
 * sandboxed partition, and blocks non-HTTPS navigation or popups. Popups get the same rules.
 */
function guardAuthContents(contents, partition) {
  contents.on('will-navigate', (event, url) => {
    if (!isHttpsUrl(url)) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    // Some sign-in scripts open a blank popup first and then send it to the provider.
    if (!isHttpsUrl(url) && url !== 'about:blank') return { action: 'deny' };
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        autoHideMenuBar: true,
        webPreferences: {
          partition,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      },
    };
  });
  contents.on('did-create-window', (child) => guardAuthContents(child.webContents, partition));
}

module.exports = { guardAuthContents };
