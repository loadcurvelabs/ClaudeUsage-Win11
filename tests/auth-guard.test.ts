import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import authGuard from '../electron/auth-guard.cjs';

const { guardAuthContents } = authGuard;

type OpenHandler = (details: { url: string }) => {
  action: string;
  overrideBrowserWindowOptions?: { webPreferences: Record<string, unknown> };
};

class FakeContents extends EventEmitter {
  open: OpenHandler = () => ({ action: 'allow' });
  setWindowOpenHandler(handler: OpenHandler) {
    this.open = handler;
  }
  navigate(url: string) {
    const event = { preventDefault: vi.fn() };
    this.emit('will-navigate', event, url);
    return event.preventDefault.mock.calls.length === 0;
  }
}

function guarded() {
  const contents = new FakeContents();
  guardAuthContents(contents, 'persist:test');
  return contents;
}

describe('guardAuthContents', () => {
  it('allows HTTPS navigation only', () => {
    const contents = guarded();
    expect(contents.navigate('https://accounts.google.com/')).toBe(true);
    expect(contents.navigate('http://example.com/')).toBe(false);
    expect(contents.navigate('file:///C:/secret.txt')).toBe(false);
  });

  it('opens HTTPS and blank popups in the locked-down partition', () => {
    const contents = guarded();
    for (const url of ['https://accounts.google.com/', 'about:blank']) {
      const res = contents.open({ url });
      expect(res.action).toBe('allow');
      expect(res.overrideBrowserWindowOptions?.webPreferences).toEqual({
        partition: 'persist:test',
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      });
    }
    expect(contents.open({ url: 'http://example.com/' }).action).toBe('deny');
  });

  it('applies the same rules to popups and their popups', () => {
    const contents = guarded();
    const popup = new FakeContents();
    contents.emit('did-create-window', { webContents: popup });
    expect(popup.navigate('http://example.com/')).toBe(false);
    expect(popup.open({ url: 'http://example.com/' }).action).toBe('deny');

    const nested = new FakeContents();
    popup.emit('did-create-window', { webContents: nested });
    expect(nested.navigate('http://example.com/')).toBe(false);
  });
});
