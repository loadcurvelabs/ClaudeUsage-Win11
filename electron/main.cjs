const {
  app,
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  WebContentsView,
  ipcMain,
  nativeImage,
  net,
  screen,
  session,
  shell,
} = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const PUBLISHER_WEBSITE_URL = 'https://loadcurvelabs.com';
const CLAUDE_AUTH_PARTITION = 'persist:claude-account';
const CLAUDE_CODE_USER_AGENT = 'claude-code/2.1.0';
// Matches the body height in sign-in-bar.html.
const SIGN_IN_BAR_HEIGHT = 122;
const NETWORK_TIMEOUT_MS = 15_000;
let authWindow = null;
let authView = null;
let apiRateLimitUntilMs = 0;
const localLogFileCache = new Map();

const {
  dedupeResolvedPaths,
  readClaudeCodeLogsFromRootsAsync,
  readOAuthCredentialsFromFiles,
  normalizeUsageResponse,
  pickActiveOrg,
  detectPlanFromMeta,
  parseRetryAfterSeconds,
  createUsageFetchGate,
  pickAccountFailure,
  readJsonSafely,
} = require('./usage-core.cjs');
const { guardAuthContents } = require('./auth-guard.cjs');
const { mayBeSignedIn, openSignInLink } = require('./sign-in-link.cjs');
const { trayMenuChanged } = require('./tray-state.cjs');
const { initAutoUpdater, buildUpdateMenuItems, stopAutoUpdater } = require('./updater.cjs');
const { createFullscreenDetector } = require('./fullscreen.cjs');
const { createTrayGapTracker, createTrayRectReader } = require('./tray-bounds.cjs');

function claudeConfigRoots() {
  return dedupeResolvedPaths([
    process.env.CLAUDE_CONFIG_DIR || null,
    path.join(os.homedir(), '.claude'),
    path.join(os.homedir(), '.config', 'claude'),
  ]);
}

/**
 * Reads real local Claude Code session logs from %USERPROFILE%\.claude\projects\**\*.jsonl
 * asynchronously with an mtime/size cache so unchanged files are not re-parsed on the main thread.
 * Deduplicates streaming assistant chunks by message.id so tokens are never double-counted.
 * Makes ZERO network requests to Anthropic.
 */
function readLocalClaudeCodeLogs() {
  return readClaudeCodeLogsFromRootsAsync(
    claudeConfigRoots().map((root) => path.join(root, 'projects')),
    Date.now(),
    localLogFileCache
  );
}

function recordRateLimitBackoff(response) {
  const retryHeader = response && response.headers ? response.headers.get('retry-after') : null;
  const waitSec = parseRetryAfterSeconds(retryHeader);
  apiRateLimitUntilMs = Date.now() + waitSec * 1000;
  return waitSec;
}

/**
 * Reads local Claude Code CLI OAuth credentials from %USERPROFILE%\.claude\.credentials.json
 * Only ever used locally on the user's machine to query api.anthropic.com/api/oauth/usage.
 */
function readClaudeCodeOAuthCredentials() {
  return readOAuthCredentialsFromFiles(
    claudeConfigRoots().map((root) => path.join(root, '.credentials.json'))
  );
}

async function hasClaudeWebSessionCookie() {
  try {
    const authSession = session.fromPartition(CLAUDE_AUTH_PARTITION);
    const cookies = await authSession.cookies.get({ url: 'https://claude.ai' });
    return cookies.some((c) => c.name === 'sessionKey' && Boolean(c.value));
  } catch {
    return false;
  }
}

/**
 * Fetches live subscription usage directly from claude.ai using the user's
 * local signed-in Electron session partition (zero third-party servers).
 */
async function fetchClaudeUsageViaSession() {
  const hasCookie = await hasClaudeWebSessionCookie();
  if (!hasCookie) {
    return { ok: false, reason: 'not-signed-in' };
  }

  const authSession = session.fromPartition(CLAUDE_AUTH_PARTITION);
  const headers = {
    Accept: 'application/json',
    'Cache-Control': 'no-cache',
  };

  try {
    const orgsRes = await authSession.fetch('https://claude.ai/api/organizations', {
      method: 'GET',
      headers,
      credentials: 'include',
      signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS),
    });

    if (orgsRes.status === 429) {
      const retryAfterSec = recordRateLimitBackoff(orgsRes);
      return { ok: false, reason: 'rate-limited', retryAfterSec };
    }
    if (orgsRes.status === 401 || orgsRes.status === 403) {
      return { ok: false, reason: 'auth-expired' };
    }
    if (!orgsRes.ok) {
      return { ok: false, reason: `http-${orgsRes.status}` };
    }

    const orgs = await readJsonSafely(orgsRes);
    if (orgs === undefined) {
      return { ok: false, reason: 'invalid-payload' };
    }

    const activeOrg = pickActiveOrg(orgs);
    if (!activeOrg) {
      return { ok: false, reason: 'no-org' };
    }

    const tierHints = [
      activeOrg.rate_limit_tier,
      activeOrg.billing_type,
      Array.isArray(activeOrg.capabilities) ? activeOrg.capabilities.join(' ') : '',
    ].join(' ');
    const detectedPlan = detectPlanFromMeta(tierHints);

    const usageRes = await authSession.fetch(
      `https://claude.ai/api/organizations/${encodeURIComponent(activeOrg.uuid)}/usage`,
      {
        method: 'GET',
        headers,
        credentials: 'include',
        signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS),
      }
    );

    if (usageRes.status === 429) {
      const retryAfterSec = recordRateLimitBackoff(usageRes);
      return { ok: false, reason: 'rate-limited', retryAfterSec };
    }
    if (usageRes.status === 401 || usageRes.status === 403) {
      return { ok: false, reason: 'auth-expired' };
    }
    if (!usageRes.ok) {
      return { ok: false, reason: `http-${usageRes.status}` };
    }

    const usageJson = await readJsonSafely(usageRes);
    return normalizeUsageResponse(
      usageJson,
      'claude-session',
      activeOrg.name || 'Claude Account',
      detectedPlan
    );
  } catch (err) {
    return {
      ok: false,
      reason: 'network-error',
      message: err instanceof Error ? err.message : 'Network request failed',
    };
  }
}

/**
 * Fallback: fetches live subscription usage via local Claude Code OAuth credentials
 * when the user has already logged into Claude Code CLI (`claude /login`).
 */
async function fetchClaudeUsageViaOAuth() {
  const creds = readClaudeCodeOAuthCredentials();
  if (!creds) {
    return { ok: false, reason: 'no-local-oauth' };
  }
  if (creds.expired) {
    return { ok: false, reason: 'oauth-expired' };
  }

  try {
    const res = await session.defaultSession.fetch('https://api.anthropic.com/api/oauth/usage', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${creds.accessToken}`,
        'anthropic-beta': 'oauth-2025-04-20',
        'User-Agent': CLAUDE_CODE_USER_AGENT,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS),
    });

    if (res.status === 429) {
      const retryAfterSec = recordRateLimitBackoff(res);
      return { ok: false, reason: 'rate-limited', retryAfterSec };
    }
    if (res.status === 401 || res.status === 403) {
      return { ok: false, reason: 'oauth-expired' };
    }
    if (!res.ok) {
      return { ok: false, reason: `http-${res.status}` };
    }

    const usageJson = await readJsonSafely(res);
    return normalizeUsageResponse(
      usageJson,
      'claude-code-oauth',
      'Claude Code OAuth',
      creds.detectedPlan
    );
  } catch (err) {
    return {
      ok: false,
      reason: 'network-error',
      message: err instanceof Error ? err.message : 'Network request failed',
    };
  }
}

async function fetchAuthorizedAccountUsage() {
  if (Date.now() < apiRateLimitUntilMs) {
    return {
      ok: false,
      reason: 'rate-limited',
      retryAfterSec: Math.ceil((apiRateLimitUntilMs - Date.now()) / 1000),
    };
  }

  const webResult = await fetchClaudeUsageViaSession();
  if (webResult.ok || webResult.reason === 'rate-limited') {
    return webResult;
  }

  const oauthResult = await fetchClaudeUsageViaOAuth();
  if (oauthResult.ok || oauthResult.reason === 'rate-limited') {
    return oauthResult;
  }

  // Report "signed out" only when neither route has a working sign-in; any other
  // failure keeps the last reading (shown as stale) instead of clearing it.
  return pickAccountFailure(webResult, oauthResult);
}

// ---------------------------------------------------------------------------
// Single owner for account-usage requests.
// Every window goes through this gate, so the app sends at most one request at a
// time and at most one per minute to Claude, however many windows are open.
// ---------------------------------------------------------------------------
const MIN_ACCOUNT_FETCH_INTERVAL_MS = 60_000;
const MIN_SYNC_INDICATOR_MS = 1_200;
let syncIndicatorStartedAt = 0;
let syncIndicatorTimer = null;

function setSyncIndicator(active) {
  if (syncIndicatorTimer) {
    clearTimeout(syncIndicatorTimer);
    syncIndicatorTimer = null;
  }
  if (active) {
    syncIndicatorStartedAt = Date.now();
    broadcastCommand('sync-state', { syncing: true });
    startTraySpinner();
    return;
  }
  // Keep the indicator up long enough to be seen, even for instant results.
  const remaining = Math.max(0, MIN_SYNC_INDICATOR_MS - (Date.now() - syncIndicatorStartedAt));
  syncIndicatorTimer = setTimeout(() => {
    syncIndicatorTimer = null;
    broadcastCommand('sync-state', { syncing: false });
    stopTraySpinner();
  }, remaining);
}

const accountUsageGate = createUsageFetchGate(() => fetchAuthorizedAccountUsage(), {
  minIntervalMs: MIN_ACCOUNT_FETCH_INTERVAL_MS,
  isOnline: () => net.isOnline(),
  onStart: () => setSyncIndicator(true),
  onEnd: () => setSyncIndicator(false),
});

function isClaudeCookieDomain(domain) {
  const d = String(domain || '').toLowerCase();
  return d === 'claude.ai' || d.endsWith('.claude.ai');
}

function openClaudeConnectWindow() {
  return new Promise((resolve) => {
    if (authWindow && !authWindow.isDestroyed()) {
      authWindow.show();
      authWindow.focus();
      resolve({ ok: false, reason: 'already-open' });
      return;
    }

    let settled = false;
    let checking = false;
    let cookieVerifyTimer = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    authWindow = new BrowserWindow({
      width: 520,
      height: 740,
      minWidth: 420,
      minHeight: 580,
      title: 'Sign in to Claude — Local Usage Sync',
      backgroundColor: '#121318',
      webPreferences: {
        preload: path.join(__dirname, 'sign-in-bar-preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    authWindow.removeMenu();
    authWindow.webContents.on('will-navigate', (event) => event.preventDefault());
    authWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // Electron has no right-click menu of its own, and people expect one for pasting.
    authWindow.webContents.on('context-menu', (_e, params) => {
      if (params.isEditable) Menu.buildFromTemplate([{ role: 'paste' }]).popup({ window: authWindow });
    });

    // The window's own page is the bar at the top. Claude's page fills the rest in a separate
    // view and session, so it can't reach the bar.
    const view = new WebContentsView({
      webPreferences: {
        partition: CLAUDE_AUTH_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    authView = view;
    authWindow.contentView.addChildView(view);
    const layoutView = () => {
      const { width, height } = authWindow.getContentBounds();
      view.setBounds({
        x: 0,
        y: SIGN_IN_BAR_HEIGHT,
        width,
        height: Math.max(0, height - SIGN_IN_BAR_HEIGHT),
      });
    };
    layoutView();
    authWindow.on('resize', layoutView);
    guardAuthContents(view.webContents, CLAUDE_AUTH_PARTITION);

    const tryVerifyLogin = async () => {
      if (settled || checking) return;
      if (Date.now() < apiRateLimitUntilMs) return;
      checking = true;
      try {
        const hasCookie = await hasClaudeWebSessionCookie();
        if (!hasCookie) return;
        const usage = await fetchClaudeUsageViaSession();
        if (usage.ok) {
          accountUsageGate.seed(usage);
          broadcastCommand('account-connected', usage);
          finish(usage);
          if (authWindow && !authWindow.isDestroyed()) {
            authWindow.close();
          }
        }
      } finally {
        checking = false;
      }
    };

    view.webContents.on('did-navigate', (_e, url) => {
      if (mayBeSignedIn(url)) {
        void tryVerifyLogin();
      }
    });

    view.webContents.on('did-navigate-in-page', (_e, url) => {
      if (mayBeSignedIn(url)) {
        void tryVerifyLogin();
      }
    });

    const cookieListener = (_event, cookie, _cause, removed) => {
      if (!removed && cookie.name === 'sessionKey' && isClaudeCookieDomain(cookie.domain)) {
        if (cookieVerifyTimer) clearTimeout(cookieVerifyTimer);
        cookieVerifyTimer = setTimeout(() => {
          cookieVerifyTimer = null;
          void tryVerifyLogin();
        }, 600);
      }
    };

    const authSession = session.fromPartition(CLAUDE_AUTH_PARTITION);
    authSession.cookies.on('changed', cookieListener);

    authWindow.on('closed', async () => {
      if (cookieVerifyTimer) {
        clearTimeout(cookieVerifyTimer);
        cookieVerifyTimer = null;
      }
      authSession.cookies.removeListener('changed', cookieListener);
      authWindow = null;
      authView = null;
      // Closing a window doesn't close the views in it.
      if (!view.webContents.isDestroyed()) view.webContents.close();
      if (!settled) {
        // Without a session cookie nobody signed in, so fall through to 'cancelled' (no request is sent).
        if (Date.now() < apiRateLimitUntilMs && (await hasClaudeWebSessionCookie())) {
          finish({
            ok: false,
            reason: 'rate-limited',
            retryAfterSec: Math.ceil((apiRateLimitUntilMs - Date.now()) / 1000),
          });
          return;
        }
        const usage = await fetchClaudeUsageViaSession();
        if (usage.ok) {
          accountUsageGate.seed(usage);
          broadcastCommand('account-connected', usage);
          finish(usage);
        } else {
          finish({ ok: false, reason: 'cancelled' });
        }
      }
    });

    authWindow.loadFile(path.join(__dirname, 'sign-in-bar.html'));
    view.webContents.loadURL('https://claude.ai/login');
    view.webContents.focus();
  });
}

async function disconnectClaudeAccount() {
  try {
    const authSession = session.fromPartition(CLAUDE_AUTH_PARTITION);
    await authSession.clearStorageData();
    apiRateLimitUntilMs = 0;
    accountUsageGate.reset();
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Failed to clear local session',
    };
  }
}

// Single-instance lock so launching the .exe twice simply toggles the widget
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

const isDev = process.env.ELECTRON_DEV === 'true';
const DEV_URL = 'http://localhost:3000';
const PROD_INDEX = path.join(__dirname, '..', 'dist', 'index.html');

let tray = null;
let widgetWindow = null;
let flyoutWindow = null;
let loggerWindow = null;
let licensesWindow = null;
let taskbarWidgetVisible = true;
let keepOnTopTimer = null;
// The widget re-raises itself above the taskbar every KEEP_ON_TOP_MS. While a
// fullscreen app is in front on the primary display it hides instead, and only
// checks for the fullscreen app to close every FULLSCREEN_CHECK_MS.
const KEEP_ON_TOP_MS = 300;
const FULLSCREEN_CHECK_MS = 1000;
let fullscreenAppActive = false;
let isFullscreenAppActive = null;

const WIDGET_WIDTH = 224;
const WIDGET_HEIGHT = 42;
const getRightDockX = createTrayGapTracker();
let readTrayRect = null;
let widgetDockPosition = null;

let lastTrayState = {
  percent: 0,
  windowLabel: '5h · Max 5x',
  tokenLabel: '0 5h',
  planId: 'max_5x',
  planName: 'Claude Max 5x',
  statusLevel: 'nominal',
  widgetPosition: 'left',
};

function getPageUrl(mode) {
  if (isDev) {
    return `${DEV_URL}/?mode=${mode}`;
  }
  return `file://${PROD_INDEX.replace(/\\/g, '/')}?mode=${mode}`;
}

function createDefaultTrayIcon() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect width="32" height="32" rx="7" fill="#181A20"/>
    <g stroke="#E08B68" stroke-width="2.6" stroke-linecap="round">
      <line x1="16" y1="5" x2="16" y2="11"/>
      <line x1="16" y1="21" x2="16" y2="27"/>
      <line x1="5" y1="16" x2="11" y2="16"/>
      <line x1="21" y1="16" x2="27" y2="16"/>
      <line x1="8.2" y1="8.2" x2="12.5" y2="12.5"/>
      <line x1="19.5" y1="19.5" x2="23.8" y2="23.8"/>
      <line x1="23.8" y1="8.2" x2="19.5" y2="12.5"/>
      <line x1="12.5" y1="19.5" x2="8.2" y2="23.8"/>
    </g>
    <circle cx="16" cy="16" r="2.8" fill="#E08B68"/>
  </svg>`;
  return nativeImage
    .createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`)
    .resize({ width: 16, height: 16 });
}

/** Where the widget belongs: the left Widgets slot, or beside the notification area. */
function getTaskbarWidgetPosition() {
  const { bounds, workArea } = screen.getPrimaryDisplay();

  const taskbarHeight = Math.max(40, bounds.height - workArea.height);
  const y = bounds.y + bounds.height - Math.round((taskbarHeight + WIDGET_HEIGHT) / 2);

  if (lastTrayState.widgetPosition !== 'right') return { x: bounds.x + 12, y };

  const physicalRect = readTrayRect ? readTrayRect() : null;
  const trayRect = physicalRect ? screen.screenToDipRect(null, physicalRect) : null;
  return { x: getRightDockX({ display: bounds, trayRect, widgetWidth: WIDGET_WIDTH }), y };
}

/** Docks the always-visible widget directly onto the Windows 11 taskbar strip. */
function positionTaskbarWidget(position = getTaskbarWidgetPosition()) {
  if (!widgetWindow || widgetWindow.isDestroyed()) return;
  widgetDockPosition = position;
  // Sets the size too, so repeated moves can't change it through DPI rounding.
  widgetWindow.setBounds({ ...position, width: WIDGET_WIDTH, height: WIDGET_HEIGHT }, false);
}

/** Moves the widget when the taskbar's notification area has changed width. */
function followTrayArea() {
  const next = getTaskbarWidgetPosition();
  if (widgetDockPosition && next.x === widgetDockPosition.x && next.y === widgetDockPosition.y) {
    return;
  }
  positionTaskbarWidget(next);
  if (flyoutWindow && !flyoutWindow.isDestroyed() && flyoutWindow.isVisible()) {
    positionFlyoutNearAnchor();
  }
}

// Height the flyout's content needs, reported by the renderer. The window is sized
// to fit it so the tile doesn't scroll; 728 is used until the first report.
let flyoutContentHeight = 728;
const FLYOUT_MIN_HEIGHT = 240;
const FLYOUT_MAX_HEIGHT = 2000;

function positionFlyoutNearAnchor() {
  if (!flyoutWindow || flyoutWindow.isDestroyed()) return;

  const display = screen.getPrimaryDisplay();
  const { workArea } = display;
  // Fit the content, but never taller than the space above the taskbar; on very
  // short screens the tile scrolls as a fallback.
  const height = Math.max(
    Math.min(FLYOUT_MIN_HEIGHT, workArea.height - 16),
    Math.min(flyoutContentHeight, workArea.height - 16)
  );
  const { width } = flyoutWindow.getBounds();

  let x = workArea.x + 12;
  if (widgetWindow && !widgetWindow.isDestroyed() && widgetWindow.isVisible()) {
    const wb = widgetWindow.getBounds();
    x = lastTrayState.widgetPosition === 'right' ? wb.x + wb.width - width : wb.x;
  } else if (tray) {
    const tb = tray.getBounds();
    if (tb && tb.width > 0) {
      x = Math.round(tb.x + tb.width / 2 - width / 2);
    }
  }

  x = Math.max(workArea.x + 12, Math.min(x, workArea.x + workArea.width - width - 12));
  // Bottom edge stays 8px above the taskbar whatever the height.
  const y = workArea.y + workArea.height - height - 8;
  flyoutWindow.setBounds({ x, y, width, height }, false);
}

let lastFlyoutBlurHideAt = 0;

function shouldShowTaskbarWidget() {
  return taskbarWidgetVisible && !fullscreenAppActive;
}

function reassertTaskbarWidgetOnTop(withFollowUps = false) {
  if (!widgetWindow || widgetWindow.isDestroyed() || !shouldShowTaskbarWidget()) return;
  const lift = () => {
    if (!widgetWindow || widgetWindow.isDestroyed() || !shouldShowTaskbarWidget()) return;
    widgetWindow.setAlwaysOnTop(true, 'screen-saver');
    widgetWindow.moveTop();
  };
  lift();
  if (withFollowUps) {
    // Beat Windows 11 Shell_TrayWnd focus/raise pass immediately after taskbar clicks
    setTimeout(lift, 30);
    setTimeout(lift, 110);
  }
}

/** Shows or hides the widget to match the user's setting and any fullscreen app. */
function applyTaskbarWidgetVisibility() {
  if (!widgetWindow || widgetWindow.isDestroyed()) return;
  if (shouldShowTaskbarWidget()) {
    positionTaskbarWidget();
    widgetWindow.showInactive();
    reassertTaskbarWidgetOnTop(false);
  } else if (widgetWindow.isVisible()) {
    widgetWindow.hide();
  }
}

function stopKeepOnTopLoop() {
  if (keepOnTopTimer) clearTimeout(keepOnTopTimer);
  keepOnTopTimer = null;
}

function keepOnTopTick() {
  keepOnTopTimer = null;
  if (!widgetWindow || widgetWindow.isDestroyed()) return;
  if (!taskbarWidgetVisible) {
    // Turned off from the tray menu: nothing to raise, so just idle slowly.
    keepOnTopTimer = setTimeout(keepOnTopTick, FULLSCREEN_CHECK_MS);
    return;
  }
  const fullscreen = isFullscreenAppActive ? isFullscreenAppActive() : false;
  if (fullscreen !== fullscreenAppActive) {
    fullscreenAppActive = fullscreen;
    applyTaskbarWidgetVisibility();
  } else if (!fullscreenAppActive) {
    followTrayArea();
    reassertTaskbarWidgetOnTop(false);
  }
  keepOnTopTimer = setTimeout(
    keepOnTopTick,
    fullscreenAppActive ? FULLSCREEN_CHECK_MS : KEEP_ON_TOP_MS
  );
}

/** Prevents internal app windows from navigating away or opening popups. */
function hardenAppWindow(win) {
  const allowedPrefix = isDev ? DEV_URL : pathToFileURL(PROD_INDEX).href;
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(allowedPrefix)) {
      event.preventDefault();
    }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

function createTaskbarWidgetWindow() {
  if (readTrayRect === null) readTrayRect = createTrayRectReader();
  widgetWindow = new BrowserWindow({
    width: WIDGET_WIDTH,
    height: WIDGET_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    fullscreenable: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  hardenAppWindow(widgetWindow);

  // Stay layered cleanly above the native Windows 11 taskbar
  widgetWindow.setAlwaysOnTop(true, 'screen-saver');
  widgetWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
  widgetWindow.loadURL(getPageUrl('widget'));

  widgetWindow.once('ready-to-show', () => {
    applyTaskbarWidgetVisibility();
  });

  widgetWindow.on('blur', () => {
    reassertTaskbarWidgetOnTop(true);
  });

  widgetWindow.on('closed', () => {
    widgetWindow = null;
  });

  // Re-assert taskbar overlay z-order frequently so clicking the taskbar never hides it
  if (isFullscreenAppActive === null) isFullscreenAppActive = createFullscreenDetector();
  stopKeepOnTopLoop();
  keepOnTopTimer = setTimeout(keepOnTopTick, KEEP_ON_TOP_MS);
}

function createFlyoutWindow() {
  flyoutWindow = new BrowserWindow({
    width: 424,
    height: 728,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    fullscreenable: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  hardenAppWindow(flyoutWindow);

  flyoutWindow.setAlwaysOnTop(true, 'pop-up-menu');
  flyoutWindow.loadURL(getPageUrl('tray'));

  // Dismiss smoothly when clicking outside onto the desktop, taskbar, or another app
  flyoutWindow.on('blur', () => {
    if (flyoutWindow && !flyoutWindow.webContents.isDevToolsOpened()) {
      lastFlyoutBlurHideAt = Date.now();
      flyoutWindow.hide();
    }
    reassertTaskbarWidgetOnTop(true);
  });

  flyoutWindow.on('hide', () => {
    reassertTaskbarWidgetOnTop(true);
  });

  flyoutWindow.on('closed', () => {
    flyoutWindow = null;
  });
}

function openLoggerWindow() {
  if (loggerWindow && !loggerWindow.isDestroyed()) {
    if (loggerWindow.isMinimized()) loggerWindow.restore();
    loggerWindow.show();
    loggerWindow.focus();
    return;
  }

  loggerWindow = new BrowserWindow({
    width: 1080,
    height: 740,
    minWidth: 780,
    minHeight: 560,
    frame: false,
    transparent: false,
    backgroundColor: '#0e1015',
    title: 'Usage Logger',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  hardenAppWindow(loggerWindow);

  loggerWindow.loadURL(getPageUrl('logger'));

  loggerWindow.on('closed', () => {
    loggerWindow = null;
  });
}

function openLicensesWindow() {
  if (licensesWindow && !licensesWindow.isDestroyed()) {
    licensesWindow.show();
    licensesWindow.focus();
    return;
  }

  licensesWindow = new BrowserWindow({
    width: 760,
    height: 640,
    title: 'Third-party licences',
    autoHideMenuBar: true,
    backgroundColor: '#ffffff',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  licensesWindow.removeMenu();
  // Plain text only: block any navigation away from the notices file.
  licensesWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  licensesWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  if (isDev) {
    licensesWindow.loadURL(`${DEV_URL}/third-party-licenses.txt`);
  } else {
    licensesWindow.loadFile(path.join(__dirname, '..', 'dist', 'third-party-licenses.txt'));
  }

  licensesWindow.on('closed', () => {
    licensesWindow = null;
  });
}

function toggleFlyout() {
  if (!flyoutWindow || flyoutWindow.isDestroyed()) {
    createFlyoutWindow();
  }
  if (flyoutWindow.isVisible()) {
    flyoutWindow.hide();
    reassertTaskbarWidgetOnTop(true);
    return;
  }
  // Ignore immediate click-through right after blur hid the flyout when clicking the widget to close it
  if (Date.now() - lastFlyoutBlurHideAt < 200) {
    reassertTaskbarWidgetOnTop(true);
    return;
  }
  positionFlyoutNearAnchor();
  reassertTaskbarWidgetOnTop(false);
  flyoutWindow.show();
  flyoutWindow.focus();
}

function showFlyout() {
  if (!flyoutWindow || flyoutWindow.isDestroyed()) {
    createFlyoutWindow();
  }
  if (flyoutWindow.isVisible()) {
    flyoutWindow.focus();
    return;
  }
  positionFlyoutNearAnchor();
  reassertTaskbarWidgetOnTop(false);
  flyoutWindow.show();
  flyoutWindow.focus();
}

// Notifications are kept referenced until closed so their click handler survives.
const activeNotifications = new Set();

function showUsageNotification(payload) {
  if (!payload || !Notification.isSupported()) return;
  const title = String(payload.title || '').slice(0, 120);
  const body = String(payload.body || '').slice(0, 300);
  if (!title) return;
  const notification = new Notification({ title, body });
  activeNotifications.add(notification);
  const release = () => activeNotifications.delete(notification);
  notification.on('click', () => {
    release();
    showFlyout();
  });
  notification.on('close', release);
  notification.show();
}

function broadcastCommand(command, payload) {
  for (const win of [widgetWindow, flyoutWindow, loggerWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('claude-widget:command', { command, payload });
    }
  }
}

/** Sends a command to the one window that owns syncing (the taskbar widget, else the flyout). */
function sendToSyncLeader(command, payload) {
  const target = [widgetWindow, flyoutWindow].find((win) => win && !win.isDestroyed());
  if (target) {
    target.webContents.send('claude-widget:command', { command, payload });
  }
}

// ---------------------------------------------------------------------------
// Tray icon spinner: cycles the Claude Code glyph frames (rendered by the UI and
// sent with tray updates) while a sync is running, then restores the % badge.
// ---------------------------------------------------------------------------
const TRAY_SPINNER_SEQUENCE = [0, 1, 2, 3, 4, 5, 4, 3, 2, 1];
const TRAY_SPINNER_STEP_MS = 110;
let traySpinnerFrames = [];
let traySpinnerTimer = null;
let trayStaticImage = null;

function startTraySpinner() {
  if (!tray || traySpinnerTimer || traySpinnerFrames.length === 0) return;
  let step = 0;
  const frameAt = (i) => traySpinnerFrames[TRAY_SPINNER_SEQUENCE[i] % traySpinnerFrames.length];
  tray.setImage(frameAt(0));
  traySpinnerTimer = setInterval(() => {
    step = (step + 1) % TRAY_SPINNER_SEQUENCE.length;
    if (tray) tray.setImage(frameAt(step));
  }, TRAY_SPINNER_STEP_MS);
}

function stopTraySpinner() {
  if (traySpinnerTimer) {
    clearInterval(traySpinnerTimer);
    traySpinnerTimer = null;
  }
  if (tray && trayStaticImage) tray.setImage(trayStaticImage);
}

function toTrayImage(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) return null;
  const img = nativeImage.createFromDataURL(dataUrl);
  return img.isEmpty() ? null : img.resize({ width: 16, height: 16 });
}

function buildAppMenu() {
  const loginSettings = app.getLoginItemSettings();
  return Menu.buildFromTemplate([
    {
      label: `${lastTrayState.planName} · ${lastTrayState.percent}% (${lastTrayState.tokenLabel}) · v${app.getVersion()}`,
      enabled: false,
    },
    { type: 'separator' },
    {
      label: 'Toggle Usage Tile',
      click: () => toggleFlyout(),
    },
    {
      label: 'Open Usage Logger',
      click: () => openLoggerWindow(),
    },
    {
      label: 'Refresh Snapshot (60s guard)',
      click: () => sendToSyncLeader('manual-sync'),
    },
    {
      label: 'Connect Claude Account...',
      click: () => {
        void openClaudeConnectWindow();
      },
    },
    { type: 'separator' },
    {
      label: 'Show Taskbar Widget Bar',
      type: 'checkbox',
      checked: taskbarWidgetVisible,
      click: (item) => {
        taskbarWidgetVisible = item.checked;
        applyTaskbarWidgetVisibility();
        rebuildTrayMenu();
      },
    },
    {
      label: 'Taskbar Widget Position',
      submenu: [
        {
          label: 'Left (Windows 11 Widgets slot)',
          type: 'radio',
          checked: lastTrayState.widgetPosition === 'left',
          click: () => broadcastCommand('set-widget-position', 'left'),
        },
        {
          label: 'Right (Next to System Tray)',
          type: 'radio',
          checked: lastTrayState.widgetPosition === 'right',
          click: () => broadcastCommand('set-widget-position', 'right'),
        },
      ],
    },
    {
      label: 'Switch Plan',
      submenu: [
        {
          label: 'Claude Pro ($20/mo)',
          type: 'radio',
          checked: lastTrayState.planId === 'pro',
          click: () => broadcastCommand('set-plan', 'pro'),
        },
        {
          label: 'Claude Max 5x ($100/mo)',
          type: 'radio',
          checked: lastTrayState.planId === 'max_5x',
          click: () => broadcastCommand('set-plan', 'max_5x'),
        },
        {
          label: 'Claude Max 20x / Ultra ($200/mo)',
          type: 'radio',
          checked: lastTrayState.planId === 'max_20x',
          click: () => broadcastCommand('set-plan', 'max_20x'),
        },
      ],
    },
    {
      label: 'Launch at Windows Startup',
      type: 'checkbox',
      checked: Boolean(loginSettings.openAtLogin),
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked });
      },
    },
    { type: 'separator' },
    ...buildUpdateMenuItems(),
    {
      label: 'About & Privacy (100% Local)',
      click: () => {
        if (!flyoutWindow || flyoutWindow.isDestroyed()) {
          createFlyoutWindow();
        }
        positionFlyoutNearAnchor();
        reassertTaskbarWidgetOnTop(false);
        flyoutWindow.show();
        flyoutWindow.focus();
        broadcastCommand('open-about');
      },
    },
    {
      label: 'Quit Usage Widget for Claude',
      click: () => {
        stopKeepOnTopLoop();
        app.isQuiting = true;
        app.quit();
      },
    },
  ]);
}

function rebuildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(buildAppMenu());
}

function createTray() {
  tray = new Tray(createDefaultTrayIcon());
  tray.setToolTip('Usage Widget for Claude — Click to open');
  tray.on('click', () => toggleFlyout());
  rebuildTrayMenu();
}

if (gotLock) {
  app.whenReady().then(() => {
    // Windows matches notifications to the Start Menu shortcut by this id (the appId).
    if (process.platform === 'win32') {
      app.setAppUserModelId('com.claudeusage.win11widget');
    }
    createTray();
    initAutoUpdater(() => rebuildTrayMenu());
    createTaskbarWidgetWindow();
    createFlyoutWindow();

    screen.on('display-metrics-changed', () => {
      positionTaskbarWidget();
      if (flyoutWindow && flyoutWindow.isVisible()) {
        positionFlyoutNearAnchor();
      }
    });

    flyoutWindow.once('ready-to-show', () => {
      positionFlyoutNearAnchor();
      flyoutWindow.show();
    });
  });

  app.on('second-instance', () => {
    applyTaskbarWidgetVisibility();
    toggleFlyout();
  });

  app.on('before-quit', () => {
    stopKeepOnTopLoop();
    stopTraySpinner();
    stopAutoUpdater();
    if (syncIndicatorTimer) {
      clearTimeout(syncIndicatorTimer);
      syncIndicatorTimer = null;
    }
  });

  app.on('window-all-closed', (e) => {
    e.preventDefault();
  });
}

// IPC Handlers from renderer
ipcMain.on('claude-widget:update-tray', (_event, data) => {
  if (!tray || !data) return;
  const nextState = {
    percent: Math.round(data.percent ?? 0),
    windowLabel: data.windowLabel || '',
    tokenLabel: data.tokenLabel || '',
    planId: data.planId || 'max_5x',
    planName: data.planName || 'Claude',
    statusLevel: data.statusLevel || 'nominal',
    widgetPosition: data.widgetPosition === 'right' ? 'right' : 'left',
  };

  const positionChanged = nextState.widgetPosition !== lastTrayState.widgetPosition;
  const menuChanged = trayMenuChanged(lastTrayState, nextState);

  lastTrayState = nextState;

  if (positionChanged) {
    positionTaskbarWidget();
    if (flyoutWindow && flyoutWindow.isVisible()) {
      positionFlyoutNearAnchor();
    }
  }

  tray.setToolTip(
    `${lastTrayState.planName} — ${lastTrayState.percent}% (${lastTrayState.windowLabel}) · ${lastTrayState.tokenLabel}`
  );

  const staticImage = toTrayImage(data.iconDataUrl);
  if (staticImage) {
    trayStaticImage = staticImage;
    if (!traySpinnerTimer) tray.setImage(staticImage);
  }
  if (Array.isArray(data.spinnerFrames)) {
    const frames = data.spinnerFrames.map(toTrayImage).filter(Boolean);
    if (frames.length > 0) traySpinnerFrames = frames;
  }

  if (menuChanged) {
    rebuildTrayMenu();
  }
});

ipcMain.on('claude-widget:toggle-flyout', () => {
  toggleFlyout();
});

ipcMain.on('claude-widget:show-widget-menu', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win) {
    buildAppMenu().popup({ window: win });
  }
});

ipcMain.on('claude-widget:open-logger', () => {
  openLoggerWindow();
});

ipcMain.on('claude-widget:open-licenses', () => {
  openLicensesWindow();
});

// Opens the publisher's website in the default browser. The URL is fixed here,
// so the renderer can't ask the main process to open arbitrary links.
ipcMain.on('claude-widget:open-website', () => {
  shell.openExternal(PUBLISHER_WEBSITE_URL).catch(() => {});
});

ipcMain.on('claude-widget:show-notification', (_event, payload) => {
  showUsageNotification(payload);
});

ipcMain.on('claude-widget:set-flyout-height', (event, height) => {
  if (!flyoutWindow || flyoutWindow.isDestroyed()) return;
  if (event.sender !== flyoutWindow.webContents) return;
  if (typeof height !== 'number' || !Number.isFinite(height)) return;
  const next = Math.round(Math.min(FLYOUT_MAX_HEIGHT, Math.max(FLYOUT_MIN_HEIGHT, height)));
  if (next === flyoutContentHeight) return;
  flyoutContentHeight = next;
  // Resize straight away while it is open (e.g. a drawer opens); otherwise the
  // next show picks the new height up.
  if (flyoutWindow.isVisible()) positionFlyoutNearAnchor();
});

ipcMain.on('claude-widget:hide-flyout', () => {
  if (flyoutWindow && flyoutWindow.isVisible()) {
    flyoutWindow.hide();
  }
});

ipcMain.on('claude-widget:window-action', (event, action) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  if (action === 'minimize') win.minimize();
  else if (action === 'maximize') {
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  } else if (action === 'close') {
    win.close();
  }
});

ipcMain.handle('claude-widget:read-local-logs', () => {
  return readLocalClaudeCodeLogs();
});

ipcMain.handle('claude-widget:get-auth-status', async () => {
  const hasWebSession = await hasClaudeWebSessionCookie();
  const creds = readClaudeCodeOAuthCredentials();
  const hasClaudeCodeOAuth = Boolean(creds && !creds.expired);
  return {
    hasWebSession,
    hasClaudeCodeOAuth,
    rateLimitedUntilMs: Date.now() < apiRateLimitUntilMs ? apiRateLimitUntilMs : 0,
  };
});

ipcMain.handle('claude-widget:connect-claude-account', () => {
  return openClaudeConnectWindow();
});

// Links in sign-in emails open in the default browser, which can't sign this app in, so the bar
// in the sign-in window takes a pasted one.
ipcMain.handle('claude-widget:open-sign-in-link', (event, text) => {
  if (!authWindow || !authView || event.sender !== authWindow.webContents) return 'failed';
  return openSignInLink(authView.webContents, text);
});

ipcMain.handle('claude-widget:disconnect-claude-account', () => {
  return disconnectClaudeAccount();
});

ipcMain.handle('claude-widget:fetch-account-usage', () => {
  return accountUsageGate.get();
});
