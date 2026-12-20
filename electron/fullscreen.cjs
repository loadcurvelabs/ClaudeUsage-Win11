'use strict';

/**
 * Detects when a fullscreen app (game, video, slideshow) is in front on the
 * primary display, so the taskbar widget can step aside and stop re-raising
 * itself while it runs.
 *
 * Windows only: it reads the foreground window through user32/shell32 with
 * koffi. Each check is a handful of synchronous Win32 calls and makes no
 * network requests. On other platforms, or if the native calls are not
 * available, the detector is null and the widget behaves as before.
 */

// Windows that cover the whole screen but are not apps: the desktop and the taskbar.
const SHELL_WINDOW_CLASSES = new Set([
  'Progman',
  'WorkerW',
  'Shell_TrayWnd',
  'Shell_SecondaryTrayWnd',
]);

// SHQueryUserNotificationState: an exclusive-mode Direct3D app (fullscreen game).
const QUNS_RUNNING_D3D_FULL_SCREEN = 3;
const MONITORINFOF_PRIMARY = 1;
const MONITOR_DEFAULTTONULL = 0;

/**
 * Pure decision used by the detector.
 * @param {{
 *   notificationState?: number | null,
 *   className?: string | null,
 *   isMaximized?: boolean,
 *   windowRect?: { left: number, top: number, right: number, bottom: number } | null,
 *   monitorRect?: { left: number, top: number, right: number, bottom: number } | null,
 *   monitorIsPrimary?: boolean,
 * } | null | undefined} state
 * @returns {boolean}
 */
function isFullscreenOnPrimary(state) {
  if (!state) return false;
  if (state.notificationState === QUNS_RUNNING_D3D_FULL_SCREEN) return true;

  const { className, isMaximized, windowRect, monitorRect, monitorIsPrimary } = state;
  if (!windowRect || !monitorRect || !monitorIsPrimary) return false;
  if (className && SHELL_WINDOW_CLASSES.has(className)) return false;
  // A maximised window can reach the screen edges when the taskbar auto-hides;
  // that is an ordinary window, not fullscreen.
  if (isMaximized) return false;

  const monitorWidth = monitorRect.right - monitorRect.left;
  const monitorHeight = monitorRect.bottom - monitorRect.top;
  if (monitorWidth <= 0 || monitorHeight <= 0) return false;

  return (
    windowRect.left <= monitorRect.left &&
    windowRect.top <= monitorRect.top &&
    windowRect.right >= monitorRect.right &&
    windowRect.bottom >= monitorRect.bottom
  );
}

/**
 * @param {{ platform?: string, loadKoffi?: () => any }} [options]
 * @returns {(() => boolean) | null} a function that reports whether a fullscreen
 * app is in front on the primary display, or null when detection is unavailable.
 */
function createFullscreenDetector({ platform = process.platform, loadKoffi } = {}) {
  if (platform !== 'win32') return null;

  let readState;
  try {
    const koffi = loadKoffi ? loadKoffi() : require('koffi');
    const user32 = koffi.load('user32.dll');
    const shell32 = koffi.load('shell32.dll');

    const HANDLE = koffi.pointer('FS_HANDLE', koffi.opaque());
    const RECT = koffi.struct('FS_RECT', {
      left: 'int32_t',
      top: 'int32_t',
      right: 'int32_t',
      bottom: 'int32_t',
    });
    const MONITORINFO = koffi.struct('FS_MONITORINFO', {
      cbSize: 'uint32_t',
      rcMonitor: RECT,
      rcWork: RECT,
      dwFlags: 'uint32_t',
    });

    const GetForegroundWindow = user32.func('__stdcall', 'GetForegroundWindow', HANDLE, []);
    const GetWindowRect = user32.func('__stdcall', 'GetWindowRect', 'bool', [
      HANDLE,
      koffi.out(koffi.pointer(RECT)),
    ]);
    const IsZoomed = user32.func('__stdcall', 'IsZoomed', 'bool', [HANDLE]);
    const GetClassNameW = user32.func('__stdcall', 'GetClassNameW', 'int', [
      HANDLE,
      'void *',
      'int',
    ]);
    const MonitorFromWindow = user32.func('__stdcall', 'MonitorFromWindow', HANDLE, [
      HANDLE,
      'uint32_t',
    ]);
    const GetMonitorInfoW = user32.func('__stdcall', 'GetMonitorInfoW', 'bool', [
      HANDLE,
      koffi.inout(koffi.pointer(MONITORINFO)),
    ]);
    const SHQueryUserNotificationState = shell32.func(
      '__stdcall',
      'SHQueryUserNotificationState',
      'int32_t',
      [koffi.out(koffi.pointer('int32_t'))]
    );

    const monitorInfoSize = MONITORINFO.size;
    const classBuf = Buffer.alloc(256 * 2);

    readState = () => {
      const quns = [0];
      const notificationState = SHQueryUserNotificationState(quns) === 0 ? quns[0] : null;

      const hwnd = GetForegroundWindow();
      if (!hwnd) return { notificationState };

      const rect = {};
      if (!GetWindowRect(hwnd, rect)) return { notificationState };

      const monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONULL);
      if (!monitor) return { notificationState };
      const info = { cbSize: monitorInfoSize };
      if (!GetMonitorInfoW(monitor, info)) return { notificationState };

      const len = GetClassNameW(hwnd, classBuf, 256);
      const className = len > 0 ? classBuf.toString('utf16le', 0, len * 2) : null;

      return {
        notificationState,
        className,
        isMaximized: Boolean(IsZoomed(hwnd)),
        windowRect: rect,
        monitorRect: info.rcMonitor,
        monitorIsPrimary: (info.dwFlags & MONITORINFOF_PRIMARY) !== 0,
      };
    };
  } catch (err) {
    console.warn('[fullscreen] detection unavailable:', err && err.message ? err.message : err);
    return null;
  }

  return () => {
    try {
      return isFullscreenOnPrimary(readState());
    } catch {
      return false;
    }
  };
}

module.exports = {
  isFullscreenOnPrimary,
  createFullscreenDetector,
  QUNS_RUNNING_D3D_FULL_SCREEN,
};
