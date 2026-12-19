import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  buildLicensesText,
  collectRuntimeDependencyRoots,
  formatLicensesText,
  packageRootFromModuleId,
} from '../scripts/third-party-licenses.mjs';

const projectRoot = path.resolve(import.meta.dirname, '..');

describe('packageRootFromModuleId', () => {
  it('finds plain and scoped package roots', () => {
    expect(packageRootFromModuleId('/app/node_modules/react/cjs/react.production.js')).toBe('/app/node_modules/react');
    expect(packageRootFromModuleId('/app/node_modules/@fontsource/jetbrains-mono/400.css?inline')).toBe(
      '/app/node_modules/@fontsource/jetbrains-mono',
    );
    expect(packageRootFromModuleId('C:\\app\\node_modules\\a\\node_modules\\b\\index.js')).toBe(
      'C:/app/node_modules/a/node_modules/b',
    );
  });

  it('ignores app sources and virtual modules', () => {
    expect(packageRootFromModuleId('/app/src/App.tsx')).toBeNull();
    expect(packageRootFromModuleId('\0vite/preload-helper.js')).toBeNull();
  });
});

describe('formatLicensesText', () => {
  it('lists every package with its licence text, falling back to the licence id', () => {
    const text = formatLicensesText(
      [
        { name: 'zeta', version: '1.0.0', license: 'MIT', homepage: '', licenseText: '' },
        { name: 'alpha', version: '2.0.0', license: 'ISC', homepage: 'git+https://x', licenseText: 'ISC text' },
      ],
      'Test App',
    );
    expect(text.indexOf('  alpha 2.0.0 (ISC)')).toBeLessThan(text.indexOf('  zeta 1.0.0 (MIT)'));
    expect(text).toContain('ISC text');
    expect(text).toContain('Source: https://x');
    expect(text).toContain('Licensed under MIT.');
  });
});

describe('runtime dependencies', () => {
  it('includes electron-updater and its dependency tree with licence texts', () => {
    const roots = collectRuntimeDependencyRoots(projectRoot);
    const text = buildLicensesText(roots, 'Test App');
    expect(text).toMatch(/electron-updater \d/);
    expect(text).toMatch(/builder-util-runtime \d/);
    expect(text).toContain('Permission is hereby granted');
  });
});
