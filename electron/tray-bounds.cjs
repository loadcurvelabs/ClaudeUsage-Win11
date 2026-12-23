'use strict';

/**
 * Finds the left edge of the taskbar's notification area (the "show hidden
 * icons" arrow, tray icons and clock), so the taskbar widget can sit beside it.
 * That area changes width while the app runs, for example when the microphone
 * indicator appears.
 *
 * Windows only: it reads one window rectangle through user32 with koffi. Each
 * read is a few synchronous Win32 calls and makes no network requests.
 */

// Used until the notification area has been read, or if it never can be.
const DEFAULT_TRAY_GAP = 260;
// Clear space between the widget window and the notification area.
const WIDGET_TRAY_SPACING = 4;

/**
 * @typedef {{ x: number, y: number, width: number, height: number }} Rect
 */

/**
 * Distance from the display's right edge to the notification area's left edge,
 * or null if the rectangle can't be the notification area of this display or
 * leaves no room for the widget beside it.
 * @param {Rect} display
 * @param {Rect | null | undefined} trayRect
 * @param {number} widgetWidth
 * @returns {number | null}
 */
function measureTrayGap(display, trayRect, widgetWidth) {
  if (!trayRect || !(trayRect.width > 0)) return null;
  const gap = display.x + display.width - trayRect.x;
  if (!(gap > 0) || gap + WIDGET_TRAY_SPACING + widgetWidth > display.width) return null;
  return gap;
}

/**
 * Returns a function giving the widget's x position beside the notification
 * area. It remembers the last good reading, so a failed read doesn't move the
 * widget. All values are in the same (device-independent) pixels.
 * @returns {(state: { display: Rect, trayRect?: Rect | null, widgetWidth: number }) => number}
 */
function createTrayGapTracker() {
  let lastGap = null;
  return ({ display, trayRect, widgetWidth }) => {
    lastGap = measureTrayGap(display, trayRect, widgetWidth) ?? lastGap;
    const reserved = lastGap === null ? DEFAULT_TRAY_GAP : lastGap + WIDGET_TRAY_SPACING;
    return Math.floor(display.x + display.width - reserved - widgetWidth);
  };
}

/**
 * @param {{ platform?: string, loadKoffi?: () => any }} [options]
 * @returns {(() => Rect | null) | null} a function that reads the notification
 * area's rectangle in physical screen pixels (null if there is none), or null
 * when reading it is unavailable.
 */
function createTrayRectReader({ platform = process.platform, loadKoffi } = {}) {
  if (platform !== 'win32') return null;

  try {
    const koffi = loadKoffi ? loadKoffi() : require('koffi');
    const user32 = koffi.load('user32.dll');

    const HANDLE = koffi.pointer('TB_HANDLE', koffi.opaque());
    const RECT = koffi.struct('TB_RECT', {
      left: 'int32_t',
      top: 'int32_t',
      right: 'int32_t',
      bottom: 'int32_t',
    });
    const FindWindowExW = user32.func('__stdcall', 'FindWindowExW', HANDLE, [
      HANDLE,
      HANDLE,
      'str16',
      'str16',
    ]);
    const GetWindowRect = user32.func('__stdcall', 'GetWindowRect', 'bool', [
      HANDLE,
      koffi.out(koffi.pointer(RECT)),
    ]);

    return () => {
      try {
        // Looked up every time: the handles change when Explorer restarts.
        const taskbar = FindWindowExW(null, null, 'Shell_TrayWnd', null);
        if (!taskbar) return null;
        const trayArea = FindWindowExW(taskbar, null, 'TrayNotifyWnd', null);
        if (!trayArea) return null;
        const rect = {};
        if (!GetWindowRect(trayArea, rect)) return null;
        const width = rect.right - rect.left;
        const height = rect.bottom - rect.top;
        return width > 0 && height > 0 ? { x: rect.left, y: rect.top, width, height } : null;
      } catch {
        return null;
      }
    };
  } catch (err) {
    console.warn('[tray-bounds] unavailable:', err && err.message ? err.message : err);
    return null;
  }
}

module.exports = {
  createTrayGapTracker,
  createTrayRectReader,
  DEFAULT_TRAY_GAP,
  WIDGET_TRAY_SPACING,
};
