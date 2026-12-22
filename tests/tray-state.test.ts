import { describe, expect, it } from 'vitest';
import trayState from '../electron/tray-state.cjs';

const { trayMenuChanged } = trayState;

const base = {
  percent: 42,
  windowLabel: '5h',
  tokenLabel: '1.2M',
  planId: 'max_5x',
  planName: 'Max 5x',
  widgetPosition: 'left',
};

describe('trayMenuChanged', () => {
  it('is false when nothing shown in the menu changed', () => {
    expect(trayMenuChanged(base, { ...base })).toBe(false);
  });

  it('is true when only the token count changed', () => {
    expect(trayMenuChanged(base, { ...base, tokenLabel: '1.9M' })).toBe(true);
  });

  it('is true when the percentage, plan or position changed', () => {
    expect(trayMenuChanged(base, { ...base, percent: 43 })).toBe(true);
    expect(trayMenuChanged(base, { ...base, planId: 'pro' })).toBe(true);
    expect(trayMenuChanged(base, { ...base, widgetPosition: 'right' })).toBe(true);
  });
});
