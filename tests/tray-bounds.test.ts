import { describe, expect, it } from 'vitest';
import trayBounds from '../electron/tray-bounds.cjs';

const { createTrayGapTracker, createTrayRectReader, DEFAULT_TRAY_GAP, WIDGET_TRAY_SPACING } =
  trayBounds;

const display = { x: 0, y: 0, width: 1920, height: 1080 };
const widgetWidth = 224;
const tray = (left: number, right = 1920) => ({ x: left, y: 1032, width: right - left, height: 48 });
const rightEdge = (x: number) => x + widgetWidth;

describe('createTrayGapTracker', () => {
  it('keeps the whole widget window left of the tray', () => {
    const dock = createTrayGapTracker();
    const x = dock({ display, trayRect: tray(1702), widgetWidth });
    expect(rightEdge(x)).toBe(1702 - WIDGET_TRAY_SPACING);
  });

  it('follows the tray as icons appear and disappear', () => {
    const dock = createTrayGapTracker();
    for (const left of [1702, 1670, 1540, 1702]) {
      const x = dock({ display, trayRect: tray(left), widgetWidth });
      expect(rightEdge(x)).toBe(left - WIDGET_TRAY_SPACING);
    }
  });

  it('works when the primary display does not start at 0', () => {
    const dock = createTrayGapTracker();
    const x = dock({ display: { ...display, x: 100 }, trayRect: tray(1800, 2020), widgetWidth });
    expect(rightEdge(x)).toBe(1800 - WIDGET_TRAY_SPACING);
  });

  it('keeps the last known gap when the tray cannot be read, such as while Explorer restarts', () => {
    const dock = createTrayGapTracker();
    const before = dock({ display, trayRect: tray(1600), widgetWidth });
    expect(dock({ display, trayRect: null, widgetWidth })).toBe(before);
  });

  it('uses the default gap when the tray has never been read', () => {
    const dock = createTrayGapTracker();
    expect(rightEdge(dock({ display, trayRect: null, widgetWidth }))).toBe(1920 - DEFAULT_TRAY_GAP);
  });

  it('ignores rectangles that cannot be the tray', () => {
    for (const trayRect of [
      tray(1920, 1920),
      tray(0),
      tray(2000, 2200),
      { x: Number.NaN, y: 0, width: 10, height: 10 },
    ]) {
      const dock = createTrayGapTracker();
      expect(rightEdge(dock({ display, trayRect, widgetWidth }))).toBe(1920 - DEFAULT_TRAY_GAP);
    }
  });
});

describe('createTrayRectReader', () => {
  it('is unavailable off Windows', () => {
    expect(createTrayRectReader({ platform: 'linux' })).toBeNull();
  });

  it('is unavailable when the native bindings fail to load', () => {
    const loadKoffi = () => {
      throw new Error('no native module');
    };
    expect(createTrayRectReader({ platform: 'win32', loadKoffi })).toBeNull();
  });

  it.runIf(process.platform === 'win32')('reads the real taskbar on Windows', () => {
    const read = createTrayRectReader();
    expect(read).toBeTypeOf('function');
    const rect = read!();
    console.log('tray rect:', JSON.stringify(rect));
    // A machine without a running shell has no taskbar.
    if (rect) {
      expect(rect.width).toBeGreaterThan(0);
      expect(rect.height).toBeGreaterThan(0);
    }
  });
});
