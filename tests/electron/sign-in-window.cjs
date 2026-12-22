/**
 * Runs the real app and signs in through its sign-in window by each route: a pasted email link,
 * a typed code and a provider popup. Every request in the sign-in session is answered here, so
 * nothing reaches the network. Needs `npm run build` first. Run with `npm run test:sign-in`.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, clipboard, session, webContents } = require('electron');

const LINK =
  'https://click.mail.anthropic.com/CL0/https:%2F%2Fclaude.ai%2Fmagic-link%23good:dGVzdA==/1/0100/sig=1';
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'sign-in-window-'));
app.setPath('userData', userData);

const apiRequests = [];

const LOGIN_PAGE = `<!doctype html><title>Login</title><input id="code" autofocus>
<script>
  const finish = () => fetch('/do-login').then(() => location.assign('/new'));
  code.oninput = () => { if (code.value === '123456') finish(); };
  onmessage = (e) => { if (e.origin === 'https://accounts.google.com' && e.data === 'signed-in') finish(); };
</script>`;
const LINK_PAGE = `<!doctype html><title>Link</title>
<script>
  if (location.hash.startsWith('#good')) fetch('/do-login').then(() => location.assign('/new'));
</script>`;
const PROVIDER_PAGE = `<!doctype html><title>Provider</title>
<script>opener.postMessage('signed-in', 'https://claude.ai'); close();</script>`;

async function respond(request, authSession) {
  const { hostname, pathname } = new URL(request.url);
  const html = (body) => new Response(body, { headers: { 'content-type': 'text/html' } });
  if (hostname === 'accounts.google.com') return html(PROVIDER_PAGE);
  if (hostname !== 'claude.ai') return new Response('', { status: 404 });
  if (pathname === '/login') return html(LOGIN_PAGE);
  if (pathname === '/magic-link') return html(LINK_PAGE);
  if (pathname === '/do-login') {
    await authSession.cookies.set({
      url: 'https://claude.ai',
      name: 'sessionKey',
      value: 'test',
      expirationDate: Date.now() / 1000 + 3600,
    });
    return new Response('ok');
  }
  if (pathname.startsWith('/api/')) apiRequests.push(pathname);
  if (pathname === '/api/organizations') {
    return Response.json([{ uuid: 'org', name: 'Test', capabilities: ['chat', 'claude_max'] }]);
  }
  if (pathname === '/api/organizations/org/usage') {
    const resets_at = new Date(Date.now() + 3_600_000).toISOString();
    return Response.json({
      five_hour: { utilization: 12, resets_at },
      seven_day: { utilization: 34, resets_at },
    });
  }
  return html('<!doctype html><title>Claude</title>');
}

async function until(what, check) {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const findContents = (part) =>
  webContents.getAllWebContents().find((c) => !c.isDestroyed() && c.getURL().includes(part));

async function signIn(name, act) {
  const appPage = findContents('mode=widget');
  apiRequests.length = 0;
  const connected = appPage.executeJavaScript('window.claudeWidgetDesktop.connectClaudeAccount()');
  const bar = await until('the bar', () => findContents('sign-in-bar.html'));
  const page = await until("Claude's page", () => findContents('claude.ai/login'));
  await until('both pages to load', () => !bar.isLoading() && !page.isLoading());
  await act({ bar, page });
  const result = await connected;
  assert.equal(result.ok, true, `${name}: signed in`);
  assert.equal(result.fiveHourPercent, 12);
  assert.equal(apiRequests.length, 2, `${name}: one organisation and one usage request`);
  await until('the window to close', () => bar.isDestroyed() && page.isDestroyed());
  await appPage.executeJavaScript('window.claudeWidgetDesktop.disconnectClaudeAccount()');
  console.log(`ok - ${name}`);
}

async function paste(bar, text) {
  await clipboard.writeText(text);
  bar.focus();
  await bar.executeJavaScript("document.getElementById('link').select()");
  bar.paste();
}

const statusOf = (bar) => bar.executeJavaScript("document.getElementById('status').textContent");

async function run() {
  const authSession = session.fromPartition('persist:claude-account');
  authSession.protocol.handle('https', (request) => respond(request, authSession));
  await until('the app', () => {
    const page = findContents('mode=widget');
    return page && !page.isLoading();
  });

  await signIn('email link', async ({ bar, page }) => {
    const hint = await statusOf(bar);
    await paste(bar, 'https://example.com/magic-link#good');
    await until('the refusal', async () => (await statusOf(bar)) !== hint);
    assert.equal(page.getURL(), 'https://claude.ai/login', 'a foreign link opens nothing');

    const win = BrowserWindow.fromWebContents(bar);
    win.setSize(420, 580);
    const fits = `innerWidth <= 420 &&
      document.getElementById('status').getBoundingClientRect().bottom <= document.body.clientHeight`;
    await until('the bar to fit at the smallest size', () => bar.executeJavaScript(fits));

    await paste(bar, 'https://claude.ai/magic-link#expired');
    await until('the expired link', () => page.getURL().endsWith('#expired'));
    assert.equal(apiRequests.length, 0, 'link pages send no usage request');
    await paste(bar, LINK);
  });

  await signIn('typed code', async ({ page }) => {
    await page.executeJavaScript('code.focus()');
    await page.insertText('123456');
  });

  await signIn('provider popup', async ({ page }) => {
    await page.executeJavaScript("void open('http://example.com/')", true);
    await page.executeJavaScript("void open('https://accounts.google.com/', '', 'popup')", true);
  });
}

require('../../electron/main.cjs');

app.whenReady().then(run).then(
  () => app.exit(0),
  (err) => {
    console.error(err);
    app.exit(1);
  }
);
setTimeout(() => {
  console.error('Timed out');
  app.exit(1);
}, 90_000);
