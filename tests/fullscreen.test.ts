import { describe, expect, it } from 'vitest';
import fullscreen from '../electron/fullscreen.cjs';

const { isFullscreenOnPrimary, createFullscreenDetector, QUNS_RUNNING_D3D_FULL_SCREEN } = fullscreen;

const monitor = { left: 0, top: 0, right: 1920, bottom: 1080 };

describe('isFullscreenOnPrimary', () => {
  it('detects a borderless window covering the primary monitor', () => {
    expect(
      isFullscreenOnPrimary({
        className: 'Chrome_WidgetWin_1',
        windowRect: { ...monitor },
        monitorRect: monitor,
        monitorIsPrimary: true,
      })
    ).toBe(true);
  });

  it('detects an exclusive fullscreen game from the notification state alone', () => {
    expect(isFullscreenOnPrimary({ notificationState: QUNS_RUNNING_D3D_FULL_SCREEN })).toBe(true);
  });

  it('ignores fullscreen windows on a secondary monitor', () => {
    expect(
      isFullscreenOnPrimary({
        className: 'Chrome_WidgetWin_1',
        windowRect: { left: 1920, top: 0, right: 3840, bottom: 1080 },
        monitorRect: { left: 1920, top: 0, right: 3840, bottom: 1080 },
        monitorIsPrimary: false,
      })
    ).toBe(false);
  });

  it('ignores maximised windows, even when they reach past the screen edges', () => {
    expect(
      isFullscreenOnPrimary({
        className: 'Notepad',
        isMaximized: true,
        windowRect: { left: -8, top: -8, right: 1928, bottom: 1088 },
        monitorRect: monitor,
        monitorIsPrimary: true,
      })
    ).toBe(false);
  });

  it('ignores the desktop and the taskbar', () => {
    for (const className of ['Progman', 'WorkerW', 'Shell_TrayWnd']) {
      expect(
        isFullscreenOnPrimary({
          className,
          windowRect: { ...monitor },
          monitorRect: monitor,
          monitorIsPrimary: true,
        })
      ).toBe(false);
    }
  });

  it('ignores ordinary windows and missing data', () => {
    expect(
      isFullscreenOnPrimary({
        className: 'Notepad',
        windowRect: { left: 100, top: 100, right: 900, bottom: 700 },
        monitorRect: monitor,
        monitorIsPrimary: true,
      })
    ).toBe(false);
    expect(isFullscreenOnPrimary({ notificationState: 5 })).toBe(false);
    expect(isFullscreenOnPrimary(null)).toBe(false);
  });
});

describe('createFullscreenDetector', () => {
  it('is unavailable off Windows', () => {
    expect(createFullscreenDetector({ platform: 'linux' })).toBeNull();
  });

  it('is unavailable when the native bindings fail to load', () => {
    const detector = createFullscreenDetector({
      platform: 'win32',
      loadKoffi: () => {
        throw new Error('no native module');
      },
    });
    expect(detector).toBeNull();
  });

  it.runIf(process.platform === 'win32')('reads the real foreground window on Windows', () => {
    const detector = createFullscreenDetector();
    expect(detector).toBeTypeOf('function');
    expect(typeof detector!()).toBe('boolean');
  });
});
