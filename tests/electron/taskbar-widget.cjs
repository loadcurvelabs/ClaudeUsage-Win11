/**
 * Runs the real app and checks that the taskbar widget's window stays clear of the taskbar's
 * notification area as that area changes width. The notification area's rectangle is supplied
 * here; nothing else is stubbed. Needs `npm run build` first. Run with `npm run test:taskbar`.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow, screen } = require('electron');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'taskbar-widget-'));
app.setPath('userData', userData);

const trayBounds = require('../../electron/tray-bounds.cjs');
const readRealTray = trayBounds.createTrayRectReader();
let trayRect = null;
trayBounds.createTrayRectReader = () => () => trayRect;

require('../../electron/main.cjs');

async function until(what, check) {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const findWindow = (mode) =>
  BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes(`mode=${mode}`));

async function run() {
  await app.whenReady();
  // Electron only converts physical pixels on Windows.
  if (process.platform !== 'win32') screen.screenToDipRect = (_win, rect) => rect;

  const widget = await until('the widget', () => findWindow('widget'));
  await until('the widget to show', () => !widget.webContents.isLoading() && widget.isVisible());
  const { bounds } = screen.getPrimaryDisplay();
  const right = bounds.x + bounds.width;
  const scale = process.platform === 'win32' ? screen.getPrimaryDisplay().scaleFactor : 1;
  const setTray = (width) => {
    const dip = { x: right - width, y: bounds.y + bounds.height - 48, width, height: 48 };
    trayRect = Object.fromEntries(Object.entries(dip).map(([k, v]) => [k, Math.round(v * scale)]));
  };
  const gapTo = (width) => right - width - (widget.getBounds().x + widget.getBounds().width);

  setTray(218);
  const leftSlot = widget.getBounds().x;
  await until('the widget to move to the right', async () => {
    await widget.webContents.executeJavaScript(
      "window.claudeWidgetDesktop.updateTray({ widgetPosition: 'right' })"
    );
    return widget.getBounds().x !== leftSlot;
  });

  const size = widget.getSize();
  // The arrow, tray icons and clock take more or less room while the app runs.
  for (const width of [218, 251, 400, 218, 190]) {
    setTray(width);
    await until(`the widget to sit beside a ${width}px notification area`, () => {
      const gap = gapTo(width);
      return gap >= 0 && gap <= 8;
    });
    assert.deepEqual(widget.getSize(), size, 'the widget keeps its size');
    console.log(`ok - clear of a ${width}px notification area`);
  }

  const before = widget.getBounds();
  trayRect = null;
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.deepEqual(widget.getBounds(), before);
  console.log('ok - stays put when the notification area cannot be read');

  const real = readRealTray ? readRealTray() : null;
  console.log(`this machine's notification area: ${JSON.stringify(real)}`);
}

run()
  .then(() => 0)
  .catch((err) => {
    console.error(err);
    return 1;
  })
  .then((code) => {
    process.on('exit', () => {
      try {
        fs.rmSync(userData, { recursive: true, force: true });
      } catch {
        // Windows can hold the profile's files open until the process ends.
      }
    });
    app.exit(code);
  });
