/**
 * Auto-update via electron-updater + GitHub Releases.
 *
 * - Only runs in the packaged NSIS install (not dev, not the portable .exe).
 * - Can be switched off from the tray menu; the choice is stored in userData.
 * - Only contacts GitHub Releases; nothing about the user or their usage is sent.
 * - Failures (offline, no releases yet, private repository) are logged and ignored.
 */
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const FIRST_CHECK_DELAY_MS = 30 * 1000;

let autoUpdater = null;
let firstCheckTimer = null;
let timer = null;
let onChange = () => {};

const state = {
  supported: false,
  enabled: true,
  status: 'idle', // idle | checking | found | available (downloading) | downloaded | up-to-date | error
  version: null,
};

function settingsPath() {
  return path.join(app.getPath('userData'), 'updater.json');
}

function loadEnabled() {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    return raw.enabled !== false;
  } catch {
    return true;
  }
}

function saveEnabled(enabled) {
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify({ enabled }), 'utf8');
  } catch {
    // Non-fatal
  }
}

// Local log of update events (userData/updater.log, rotated at ~256 KB) so a
// failed install or relaunch can be diagnosed. Nothing is sent anywhere.
const LOG_MAX_BYTES = 256 * 1024;

function createFileLogger() {
  const file = path.join(app.getPath('userData'), 'updater.log');
  const write = (level, args) => {
    try {
      if (fs.existsSync(file) && fs.statSync(file).size > LOG_MAX_BYTES) {
        fs.renameSync(file, `${file}.old`);
      }
      const text = args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ');
      fs.appendFileSync(file, `${new Date().toISOString()} [${level}] ${text}\n`, 'utf8');
    } catch {
      // Non-fatal
    }
  };
  return {
    info: (...a) => write('info', a),
    warn: (...a) => write('warn', a),
    error: (...a) => write('error', a),
    debug: () => {},
  };
}

/** With automatic updates off, nothing is downloaded or installed unless the user picks it. */
function applyEnabled() {
  if (!autoUpdater) return;
  autoUpdater.autoDownload = state.enabled;
  autoUpdater.autoInstallOnAppQuit = state.enabled;
}

function setStatus(status, version) {
  state.status = status;
  if (version !== undefined) state.version = version;
  onChange();
}

function clearTimers() {
  if (firstCheckTimer) clearTimeout(firstCheckTimer);
  firstCheckTimer = null;
  if (timer) clearInterval(timer);
  timer = null;
}

function checkNow(manual = false) {
  if (!autoUpdater) return;
  if (!manual && !state.enabled) return;
  if (state.status === 'checking' || state.status === 'available') return;
  setStatus('checking');
  autoUpdater.checkForUpdates().catch((err) => {
    console.warn('[updater] check failed:', err && err.message ? err.message : err);
    setStatus('error');
  });
}

function downloadNow() {
  if (!autoUpdater || state.status !== 'found') return;
  setStatus('available');
  autoUpdater.downloadUpdate().catch((err) => {
    console.warn('[updater] download failed:', err && err.message ? err.message : err);
    setStatus('error');
  });
}

function schedule() {
  clearTimers();
  if (!state.enabled || !autoUpdater) return;
  firstCheckTimer = setTimeout(() => {
    firstCheckTimer = null;
    checkNow(false);
  }, FIRST_CHECK_DELAY_MS);
  timer = setInterval(() => checkNow(false), CHECK_INTERVAL_MS);
}

function initAutoUpdater(changeCallback) {
  onChange = typeof changeCallback === 'function' ? changeCallback : () => {};
  const isPortable = Boolean(process.env.PORTABLE_EXECUTABLE_DIR);
  if (!app.isPackaged || isPortable) return;

  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (err) {
    console.warn('[updater] electron-updater unavailable:', err && err.message);
    return;
  }

  state.supported = true;
  state.enabled = loadEnabled();
  applyEnabled();
  autoUpdater.logger = createFileLogger();

  autoUpdater.on('update-available', (info) =>
    setStatus(autoUpdater.autoDownload ? 'available' : 'found', info && info.version)
  );
  autoUpdater.on('update-not-available', () => setStatus('up-to-date'));
  autoUpdater.on('update-downloaded', (info) => setStatus('downloaded', info && info.version));
  autoUpdater.on('error', (err) => {
    console.warn('[updater] error:', err && err.message ? err.message : err);
    setStatus('error');
  });

  schedule();
}

function setAutoUpdateEnabled(enabled) {
  state.enabled = Boolean(enabled);
  saveEnabled(state.enabled);
  applyEnabled();
  schedule();
  onChange();
}

function stopAutoUpdater() {
  clearTimers();
}

function quitAndInstall() {
  if (autoUpdater && state.status === 'downloaded') {
    clearTimers();
    app.isQuiting = true;
    // Install silently, then always start the new version. The default
    // (non-silent) call could leave the app closed after the update.
    autoUpdater.quitAndInstall(true, true);
  }
}

/** Tray menu entries for updates. Empty when updates are not supported (dev / portable). */
function buildUpdateMenuItems() {
  if (!state.supported) return [];
  const items = [];
  if (state.status === 'downloaded') {
    items.push({
      label: `Restart to Update${state.version ? ` (v${state.version})` : ''}`,
      click: quitAndInstall,
    });
  } else if (state.status === 'found') {
    items.push({
      label: `Download Update${state.version ? ` (v${state.version})` : ''}`,
      click: downloadNow,
    });
  } else {
    const suffix =
      state.status === 'checking'
        ? ' (checking…)'
        : state.status === 'available'
          ? ' (downloading…)'
          : state.status === 'up-to-date'
            ? ' (up to date)'
            : '';
    items.push({
      label: `Check for Updates${suffix}`,
      enabled: state.status !== 'checking' && state.status !== 'available',
      click: () => checkNow(true),
    });
  }
  items.push({
    label: 'Automatically Check for Updates',
    type: 'checkbox',
    checked: state.enabled,
    click: (item) => setAutoUpdateEnabled(item.checked),
  });
  return items;
}

module.exports = { initAutoUpdater, buildUpdateMenuItems, stopAutoUpdater };
