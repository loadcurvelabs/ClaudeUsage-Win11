import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { buildReleaseNotes, extractRevisionNotes } from '../scripts/release-notes.mjs';

const readme = [
  '## Revision History',
  '',
  '### `v1.2.0` — 2026-12-20',
  '- **New**: Thing one.',
  '- Thing two.',
  '',
  '### `v1.1.0` — 2026-12-09',
  '- Older change.',
  '',
  '---',
].join('\n');

describe('extractRevisionNotes', () => {
  it('returns only the bullets for the requested version', () => {
    expect(extractRevisionNotes(readme, '1.2.0')).toBe('- **New**: Thing one.\n- Thing two.');
    expect(extractRevisionNotes(readme, 'v1.1.0')).toBe('- Older change.');
  });

  it('returns null for a version without an entry', () => {
    expect(extractRevisionNotes(readme, '9.9.9')).toBeNull();
  });
});

describe('buildReleaseNotes', () => {
  it('includes the changes and both download names', () => {
    const notes = buildReleaseNotes(readme, '1.2.0');
    expect(notes).toContain("## What's new\n\n- **New**: Thing one.");
    expect(notes).toContain('Usage-Widget-for-Claude-Setup-1.2.0.exe');
    expect(notes).toContain('Usage-Widget-for-Claude-Portable-1.2.0.exe');
  });

  it('still lists downloads when the README has no entry', () => {
    const notes = buildReleaseNotes(readme, '9.9.9');
    expect(notes).not.toContain("What's new");
    expect(notes).toContain('Usage-Widget-for-Claude-Setup-9.9.9.exe');
  });

  it('finds the entry for the current package version in the real README', () => {
    const root = path.resolve(import.meta.dirname, '..');
    const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    const real = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
    expect(extractRevisionNotes(real, version)).not.toBeNull();
  });
});
