import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const updaterPath = require.resolve('../electron/updater.cjs');

interface MenuItem {
  label: string;
  enabled?: boolean;
  click: (item?: { checked: boolean }) => void;
}

/** Stands in for electron-updater: finds v9.9.9 and downloads it when autoDownload is on. */
class FakeUpdater extends EventEmitter {
  autoDownload = true;
  autoInstallOnAppQuit = true;
  logger: unknown = null;
  downloads = 0;
  async checkForUpdates() {
    this.emit('update-available', { version: '9.9.9' });
    if (this.autoDownload) await this.downloadUpdate();
  }
  async downloadUpdate() {
    this.downloads += 1;
    this.emit('update-downloaded', { version: '9.9.9' });
  }
}

let userData: string;
let fake: FakeUpdater;
let updater: {
  initAutoUpdater: (cb: () => void) => void;
  buildUpdateMenuItems: () => MenuItem[];
  stopAutoUpdater: () => void;
};

function stubModule(id: string, exports: unknown) {
  const file = require.resolve(id);
  require.cache[file] = { id: file, filename: file, loaded: true, exports } as NodeJS.Module;
}

function start(enabled: boolean) {
  fs.writeFileSync(path.join(userData, 'updater.json'), JSON.stringify({ enabled }));
  delete require.cache[updaterPath];
  updater = require(updaterPath);
  updater.initAutoUpdater(() => {});
}

const labels = () => updater.buildUpdateMenuItems().map((i) => i.label);
const flush = () => new Promise((resolve) => setImmediate(resolve));

async function click(label: string, item?: { checked: boolean }) {
  const found = updater.buildUpdateMenuItems().find((i) => i.label.startsWith(label));
  if (!found) throw new Error(`No menu item "${label}" in ${labels().join(', ')}`);
  found.click(item);
  await flush();
}

beforeEach(() => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'cuw-upd-'));
  fake = new FakeUpdater();
  stubModule('electron', { app: { isPackaged: true, getPath: () => userData } });
  stubModule('electron-updater', { autoUpdater: fake });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  updater.stopAutoUpdater();
  for (const id of ['electron', 'electron-updater']) delete require.cache[require.resolve(id)];
  delete require.cache[updaterPath];
  fs.rmSync(userData, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('manual update check', () => {
  it('downloads and installs on quit when automatic updates are on', async () => {
    start(true);
    await click('Check for Updates');
    expect(fake.downloads).toBe(1);
    expect(fake.autoInstallOnAppQuit).toBe(true);
    expect(labels()[0]).toBe('Restart to Update (v9.9.9)');
  });

  it('only offers the download when automatic updates are off', async () => {
    start(false);
    await click('Check for Updates');
    expect(fake.downloads).toBe(0);
    expect(fake.autoInstallOnAppQuit).toBe(false);
    expect(labels()[0]).toBe('Download Update (v9.9.9)');

    await click('Download Update');
    expect(fake.downloads).toBe(1);
    expect(labels()[0]).toBe('Restart to Update (v9.9.9)');
  });

  it('follows the automatic updates setting when it is switched', async () => {
    start(true);
    await click('Automatically Check for Updates', { checked: false });
    expect(fake.autoDownload).toBe(false);
    expect(fake.autoInstallOnAppQuit).toBe(false);
    await click('Automatically Check for Updates', { checked: true });
    expect(fake.autoDownload).toBe(true);
    expect(fake.autoInstallOnAppQuit).toBe(true);
  });
});
