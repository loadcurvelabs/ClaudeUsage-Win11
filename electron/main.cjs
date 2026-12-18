const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, screen, session } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CLAUDE_AUTH_PARTITION = 'persist:claude-account';
const CLAUDE_CODE_USER_AGENT = 'claude-code/2.1.0';
let authWindow = null;
let apiRateLimitUntilMs = 0;

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function mapModelName(raw) {
  const s = String(raw || '').toLowerCase();
  if (s.includes('fable') || s.includes('mythos')) return 'fable';
  if (s.includes('opus')) return 'opus';
  if (s.includes('haiku')) return 'haiku';
  return 'sonnet';
}

function collectRecentJsonlFiles(dir, cutoffMs, results = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectRecentJsonlFiles(fullPath, cutoffMs, results);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      try {
        const stat = fs.statSync(fullPath);
        if (stat.mtimeMs >= cutoffMs) {
          results.push(fullPath);
        }
      } catch {
        // Skip unreadable files
      }
    }
  }
  return results;
}

/**
 * Reads real local Claude Code session logs from %USERPROFILE%\.claude\projects\**\*.jsonl
 * Deduplicates streaming assistant chunks by message.id so tokens are never double-counted.
 * Makes ZERO network requests to Anthropic.
 */
function readLocalClaudeCodeLogs() {
  const cutoffMs = Date.now() - SEVEN_DAYS_MS;
  const candidateRoots = [
    process.env.CLAUDE_CONFIG_DIR ? path.join(process.env.CLAUDE_CONFIG_DIR, 'projects') : null,
    path.join(os.homedir(), '.claude', 'projects'),
    path.join(os.homedir(), '.config', 'claude', 'projects'),
  ].filter(Boolean);

  const existingRoots = candidateRoots.filter((dir) => {
    try {
      return fs.existsSync(dir) && fs.statSync(dir).isDirectory();
    } catch {
      return false;
    }
  });

  if (existingRoots.length === 0) {
    return { rootFound: false, filesScanned: 0, sessions: [] };
  }

  const files = [];
  for (const root of existingRoots) {
    collectRecentJsonlFiles(root, cutoffMs, files);
  }

  // Deduplicate streaming/forked assistant turns globally by message.id across all files
  const globalTurns = new Map();
  let fallbackIndex = 0;

  for (const filePath of files) {
    let raw;
    let fileMtime = Date.now();
    try {
      raw = fs.readFileSync(filePath, 'utf8');
      fileMtime = fs.statSync(filePath).mtimeMs;
    } catch {
      continue;
    }

    const projectFolder = path.basename(path.dirname(filePath)) || 'Claude Code';
    const sessionBase = path.basename(filePath, '.jsonl').slice(0, 8);
    const lines = raw.split(/\r?\n/);

    for (const line of lines) {
      if (!line || line[0] !== '{') continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        continue;
      }

      const msg = obj.message || obj;
      const usage = msg.usage || obj.usage;
      if (!usage || typeof usage !== 'object') continue;

      const inputTokens = Number(usage.input_tokens || 0);
      const outputTokens = Number(usage.output_tokens || 0);
      const cacheReadTokens = Number(usage.cache_read_input_tokens || 0);
      const cacheWriteTokens = Number(usage.cache_creation_input_tokens || 0);
      if (inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens <= 0) continue;

      const ts = obj.timestamp ? Date.parse(obj.timestamp) : NaN;
      const timestamp = Number.isFinite(ts) ? ts : fileMtime;
      if (timestamp < cutoffMs) continue;

      const msgKey = msg.id || obj.requestId || `${sessionBase}-line-${fallbackIndex++}`;
      const existing = globalTurns.get(msgKey);
      // Keep the latest / highest output_tokens snapshot for streaming chunks of the same message
      if (!existing || outputTokens >= existing.outputTokens) {
        globalTurns.set(msgKey, {
          sessionBase,
          projectFolder,
          timestamp,
          model: mapModelName(msg.model || obj.model),
          inputTokens,
          outputTokens,
          cacheReadTokens,
          cacheWriteTokens,
        });
      }
    }
  }

  // Bucket deduplicated turns by (session file + model + 1-hour window) so multi-day
  // resumed sessions split accurately across Daily, 5-Hour, and 7-Day Trend windows.
  const buckets = new Map();
  for (const turn of globalTurns.values()) {
    const hourBucket = Math.floor(turn.timestamp / 3_600_000);
    const bucketKey = `${turn.sessionBase}::${turn.model}::${hourBucket}`;
    const prev = buckets.get(bucketKey) || {
      id: `local-${turn.sessionBase}-${turn.model}-${hourBucket}`,
      projectFolder: turn.projectFolder,
      model: turn.model,
      timestamp: turn.timestamp,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      turns: 0,
    };
    prev.timestamp = Math.max(prev.timestamp, turn.timestamp);
    prev.inputTokens += turn.inputTokens;
    prev.outputTokens += turn.outputTokens;
    prev.cacheReadTokens += turn.cacheReadTokens;
    prev.cacheWriteTokens += turn.cacheWriteTokens;
    prev.turns += 1;
    buckets.set(bucketKey, prev);
  }

  const sessions = Array.from(buckets.values()).map((agg) => ({
    id: agg.id,
    timestamp: agg.timestamp,
    model: agg.model,
    surface: 'code',
    inputTokens: agg.inputTokens,
    outputTokens: agg.outputTokens,
    cacheReadTokens: agg.cacheReadTokens,
    cacheWriteTokens: agg.cacheWriteTokens,
    note: `${agg.projectFolder.replace(/^-+/, '').slice(0, 36)} (${agg.turns} ${agg.turns === 1 ? 'turn' : 'turns'})`,
  }));

  sessions.sort((a, b) => b.timestamp - a.timestamp);
  return {
    rootFound: true,
    filesScanned: files.length,
    sessions,
  };
}

function detectPlanFromMeta(rawText) {
  const s = String(rawText || '').toLowerCase();
  if (!s) return null;
  if (s.includes('20x') || s.includes('ultra') || s.includes('max_20')) return 'max_20x';
  if (s.includes('5x') || s.includes('max_5') || s.includes('claude_max') || s.includes('max')) {
    return 'max_5x';
  }
  if (s.includes('pro')) return 'pro';
  return null;
}

function parsePercentValue(val) {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return Math.min(100, Math.max(0, val));
  }
  return null;
}

function parseIsoTimestamp(val) {
  if (typeof val !== 'string' || !val) return null;
  const parsed = Date.parse(val);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeUsageResponse(data, method, accountLabel, detectedPlan) {
  if (!data || typeof data !== 'object') {
    return { ok: false, reason: 'invalid-payload' };
  }
  const fiveHourObj = data.five_hour || data.fiveHour || null;
  const sevenDayObj = data.seven_day || data.sevenDay || null;

  const fiveHourPercent = parsePercentValue(
    fiveHourObj ? fiveHourObj.utilization ?? fiveHourObj.used_percentage : null
  );
  const fiveHourResetAt = parseIsoTimestamp(
    fiveHourObj ? fiveHourObj.resets_at ?? fiveHourObj.resetsAt : null
  );
  const weeklyPercent = parsePercentValue(
    sevenDayObj ? sevenDayObj.utilization ?? sevenDayObj.used_percentage : null
  );
  const weeklyResetAt = parseIsoTimestamp(
    sevenDayObj ? sevenDayObj.resets_at ?? sevenDayObj.resetsAt : null
  );

  if (fiveHourPercent === null && weeklyPercent === null) {
    return { ok: false, reason: 'empty-usage' };
  }

  return {
    ok: true,
    method,
    accountLabel: accountLabel || 'Claude Account',
    detectedPlan: detectedPlan || null,
    fiveHourPercent,
    fiveHourResetAt,
    weeklyPercent,
    weeklyResetAt,
    fetchedAt: Date.now(),
  };
}

function recordRateLimitBackoff(response) {
  const retryHeader = response && response.headers ? response.headers.get('retry-after') : null;
  const parsedSec = retryHeader ? Number.parseInt(retryHeader, 10) : NaN;
  const waitSec = Number.isFinite(parsedSec) && parsedSec > 0 ? Math.min(parsedSec, 3600) : 600;
  apiRateLimitUntilMs = Date.now() + waitSec * 1000;
  return waitSec;
}

/**
 * Reads local Claude Code CLI OAuth credentials from %USERPROFILE%\.claude\.credentials.json
 * Only ever used locally on the user's machine to query api.anthropic.com/api/oauth/usage.
 */
function readClaudeCodeOAuthCredentials() {
  const candidates = [
    process.env.CLAUDE_CONFIG_DIR
      ? path.join(process.env.CLAUDE_CONFIG_DIR, '.credentials.json')
      : null,
    path.join(os.homedir(), '.claude', '.credentials.json'),
    path.join(os.homedir(), '.config', 'claude', '.credentials.json'),
  ].filter(Boolean);

  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const oauth = raw.claudeAiOauth || raw;
      const accessToken = oauth && (oauth.accessToken || oauth.access);
      if (!accessToken || typeof accessToken !== 'string') continue;

      const expiresAt = Number(oauth.expiresAt || 0);
      if (expiresAt > 0 && Date.now() > expiresAt - 60_000) {
        continue;
      }

      const detectedPlan = detectPlanFromMeta(
        `${oauth.rateLimitTier || ''} ${oauth.subscriptionType || ''}`
      );
      return { accessToken, detectedPlan };
    } catch {
      // Skip unreadable credentials files
    }
  }
  return null;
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

    const orgs = await orgsRes.json();
    if (!Array.isArray(orgs) || orgs.length === 0) {
      return { ok: false, reason: 'no-org' };
    }

    const activeOrg =
      orgs.find((o) => Array.isArray(o.capabilities) && o.capabilities.includes('chat')) ||
      orgs[0];
    if (!activeOrg || !activeOrg.uuid) {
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

    const usageJson = await usageRes.json();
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

  try {
    const res = await session.defaultSession.fetch('https://api.anthropic.com/api/oauth/usage', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${creds.accessToken}`,
        'anthropic-beta': 'oauth-2025-04-20',
        'User-Agent': CLAUDE_CODE_USER_AGENT,
        Accept: 'application/json',
      },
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

    const usageJson = await res.json();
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

  return webResult.reason === 'auth-expired' ? webResult : { ok: false, reason: 'not-signed-in' };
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
      autoHideMenuBar: true,
      backgroundColor: '#121318',
      webPreferences: {
        partition: CLAUDE_AUTH_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    const tryVerifyLogin = async () => {
      if (settled || checking) return;
      checking = true;
      try {
        const hasCookie = await hasClaudeWebSessionCookie();
        if (!hasCookie) return;
        const usage = await fetchClaudeUsageViaSession();
        if (usage.ok) {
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

    authWindow.webContents.on('did-navigate', (_e, url) => {
      if (url.startsWith('https://claude.ai/') && !url.includes('/login')) {
        void tryVerifyLogin();
      }
    });

    authWindow.webContents.on('did-navigate-in-page', (_e, url) => {
      if (url.startsWith('https://claude.ai/') && !url.includes('/login')) {
        void tryVerifyLogin();
      }
    });

    const cookieListener = (_event, cookie, _cause, removed) => {
      if (!removed && cookie.name === 'sessionKey' && cookie.domain.includes('claude.ai')) {
        setTimeout(() => void tryVerifyLogin(), 600);
      }
    };

    const authSession = session.fromPartition(CLAUDE_AUTH_PARTITION);
    authSession.cookies.on('changed', cookieListener);

    authWindow.on('closed', async () => {
      authSession.cookies.removeListener('changed', cookieListener);
      authWindow = null;
      if (!settled) {
        const usage = await fetchClaudeUsageViaSession();
        if (usage.ok) {
          broadcastCommand('account-connected', usage);
          finish(usage);
        } else {
          finish({ ok: false, reason: 'cancelled' });
        }
      }
    });

    authWindow.loadURL('https://claude.ai/login');
  });
}

async function disconnectClaudeAccount() {
  try {
    const authSession = session.fromPartition(CLAUDE_AUTH_PARTITION);
    await authSession.clearStorageData();
    apiRateLimitUntilMs = 0;
    broadcastCommand('account-disconnected');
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
let taskbarWidgetVisible = true;
let keepOnTopTimer = null;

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

/**
 * Docks the always-visible floating Claude Taskbar Widget directly onto the
 * Windows 11 taskbar strip (bottom-left Widgets slot or bottom-right near tray).
 */
function positionTaskbarWidget() {
  if (!widgetWindow || widgetWindow.isDestroyed()) return;

  const display = screen.getPrimaryDisplay();
  const { bounds, workArea } = display;
  const winBounds = widgetWindow.getBounds();

  const taskbarHeight = Math.max(40, bounds.height - workArea.height);
  const y = bounds.y + bounds.height - Math.round((taskbarHeight + winBounds.height) / 2);

  const x =
    lastTrayState.widgetPosition === 'right'
      ? bounds.x + bounds.width - winBounds.width - 196
      : bounds.x + 12;

  widgetWindow.setPosition(x, y, false);
}

function positionFlyoutNearAnchor() {
  if (!flyoutWindow || flyoutWindow.isDestroyed()) return;

  const display = screen.getPrimaryDisplay();
  const { workArea } = display;
  const targetHeight = Math.min(728, Math.max(580, workArea.height - 16));
  const winBounds = flyoutWindow.getBounds();
  if (winBounds.height !== targetHeight) {
    flyoutWindow.setSize(winBounds.width, targetHeight, false);
  }
  const finalBounds = flyoutWindow.getBounds();

  let x = workArea.x + 12;
  if (widgetWindow && !widgetWindow.isDestroyed() && widgetWindow.isVisible()) {
    const wb = widgetWindow.getBounds();
    x = lastTrayState.widgetPosition === 'right' ? wb.x + wb.width - finalBounds.width : wb.x;
  } else if (tray) {
    const tb = tray.getBounds();
    if (tb && tb.width > 0) {
      x = Math.round(tb.x + tb.width / 2 - finalBounds.width / 2);
    }
  }

  x = Math.max(
    workArea.x + 12,
    Math.min(x, workArea.x + workArea.width - finalBounds.width - 12)
  );
  const y = workArea.y + workArea.height - finalBounds.height - 8;
  flyoutWindow.setPosition(x, y, false);
}

let lastFlyoutBlurHideAt = 0;

function reassertTaskbarWidgetOnTop(withFollowUps = false) {
  if (!widgetWindow || widgetWindow.isDestroyed() || !taskbarWidgetVisible) return;
  const lift = () => {
    if (!widgetWindow || widgetWindow.isDestroyed() || !taskbarWidgetVisible) return;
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

function createTaskbarWidgetWindow() {
  widgetWindow = new BrowserWindow({
    width: 224,
    height: 42,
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
    },
  });

  // Stay layered cleanly above the native Windows 11 taskbar
  widgetWindow.setAlwaysOnTop(true, 'screen-saver');
  widgetWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
  widgetWindow.loadURL(getPageUrl('widget'));

  widgetWindow.once('ready-to-show', () => {
    positionTaskbarWidget();
    if (taskbarWidgetVisible) {
      widgetWindow.showInactive();
      reassertTaskbarWidgetOnTop(false);
    }
  });

  widgetWindow.on('blur', () => {
    reassertTaskbarWidgetOnTop(true);
  });

  widgetWindow.on('closed', () => {
    widgetWindow = null;
  });

  // Re-assert taskbar overlay z-order frequently so clicking the taskbar never hides it
  if (keepOnTopTimer) clearInterval(keepOnTopTimer);
  keepOnTopTimer = setInterval(() => {
    reassertTaskbarWidgetOnTop(false);
  }, 300);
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
    },
  });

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
    title: 'Claude Usage Logger',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  loggerWindow.loadURL(getPageUrl('logger'));

  loggerWindow.on('closed', () => {
    loggerWindow = null;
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

function broadcastCommand(command, payload) {
  for (const win of [widgetWindow, flyoutWindow, loggerWindow]) {
    if (win && !win.isDestroyed()) {
      win.webContents.send('claude-widget:command', { command, payload });
    }
  }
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
      click: () => broadcastCommand('manual-sync'),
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
        if (widgetWindow && !widgetWindow.isDestroyed()) {
          if (taskbarWidgetVisible) {
            positionTaskbarWidget();
            widgetWindow.showInactive();
            widgetWindow.setAlwaysOnTop(true, 'screen-saver');
          } else {
            widgetWindow.hide();
          }
        }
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
      label: 'Quit Claude Usage Widget',
      click: () => {
        if (keepOnTopTimer) clearInterval(keepOnTopTimer);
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
  tray.setToolTip('Claude Usage Widget — Click to open');
  tray.on('click', () => toggleFlyout());
  rebuildTrayMenu();
}

app.whenReady().then(() => {
  createTray();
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
  if (widgetWindow && !widgetWindow.isDestroyed() && taskbarWidgetVisible) {
    positionTaskbarWidget();
    widgetWindow.showInactive();
  }
  toggleFlyout();
});

app.on('window-all-closed', (e) => {
  e.preventDefault();
});

// IPC Handlers from renderer
ipcMain.on('claude-widget:update-tray', (_event, data) => {
  if (!tray || !data) return;
  const positionChanged =
    data.widgetPosition && data.widgetPosition !== lastTrayState.widgetPosition;

  lastTrayState = {
    percent: Math.round(data.percent ?? 0),
    windowLabel: data.windowLabel || '',
    tokenLabel: data.tokenLabel || '',
    planId: data.planId || 'max_5x',
    planName: data.planName || 'Claude',
    statusLevel: data.statusLevel || 'nominal',
    widgetPosition: data.widgetPosition === 'right' ? 'right' : 'left',
  };

  if (positionChanged) {
    positionTaskbarWidget();
    if (flyoutWindow && flyoutWindow.isVisible()) {
      positionFlyoutNearAnchor();
    }
  }

  tray.setToolTip(
    `${lastTrayState.planName} — ${lastTrayState.percent}% (${lastTrayState.windowLabel}) · ${lastTrayState.tokenLabel}`
  );

  if (
    typeof data.iconDataUrl === 'string' &&
    data.iconDataUrl.startsWith('data:image/png;base64,')
  ) {
    const img = nativeImage.createFromDataURL(data.iconDataUrl);
    if (!img.isEmpty()) {
      tray.setImage(img.resize({ width: 16, height: 16 }));
    }
  }

  rebuildTrayMenu();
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
  const hasClaudeCodeOAuth = Boolean(readClaudeCodeOAuthCredentials());
  return {
    hasWebSession,
    hasClaudeCodeOAuth,
    rateLimitedUntilMs: Date.now() < apiRateLimitUntilMs ? apiRateLimitUntilMs : 0,
  };
});

ipcMain.handle('claude-widget:connect-claude-account', () => {
  return openClaudeConnectWindow();
});

ipcMain.handle('claude-widget:disconnect-claude-account', () => {
  return disconnectClaudeAccount();
});

ipcMain.handle('claude-widget:fetch-account-usage', () => {
  return fetchAuthorizedAccountUsage();
});
