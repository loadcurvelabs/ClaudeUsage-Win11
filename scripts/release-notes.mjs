// Writes the GitHub release notes for a version from its README "Revision History" entry.
// Usage: node scripts/release-notes.mjs <version> <output-file>
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const REPO_URL = 'https://github.com/loadcurvelabs/ClaudeUsage-Win11';

/** Returns the bullet list under "### `v<version>`" in the README, or null if there is none. */
export function extractRevisionNotes(readme, version) {
  const tag = version.startsWith('v') ? version : `v${version}`;
  const lines = readme.split(/\r?\n/);
  const start = lines.findIndex((line) => line.startsWith(`### \`${tag}\``));
  if (start === -1) return null;
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (/^#{1,3} /.test(line) || line.trim() === '---') break;
    body.push(line);
  }
  const text = body.join('\n').trim();
  return text || null;
}

export function buildReleaseNotes(readme, version) {
  const tag = version.startsWith('v') ? version : `v${version}`;
  const changes = extractRevisionNotes(readme, tag);
  return [
    `Usage Widget for Claude ${tag} for Windows 11 (x64), by [Loadcurve Labs](https://loadcurvelabs.com).`,
    '',
    changes ? `## What's new\n\n${changes}` : null,
    changes ? '' : null,
    '## Download',
    '',
    `- \`Usage-Widget-for-Claude-Setup-${tag.slice(1)}.exe\`: installer with automatic updates (recommended).`,
    `- \`Usage-Widget-for-Claude-Portable-${tag.slice(1)}.exe\`: single file, no install, no automatic updates.`,
    '',
    `Check a download against \`SHA256SUMS.txt\`, or verify its build provenance with \`gh attestation verify <file> --repo loadcurvelabs/ClaudeUsage-Win11\`. See [Download](${REPO_URL}#download) in the README.`,
    '',
  ]
    .filter((line) => line !== null)
    .join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [version, outFile] = process.argv.slice(2);
  if (!version || !outFile) {
    console.error('Usage: node scripts/release-notes.mjs <version> <output-file>');
    process.exit(1);
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  if (!extractRevisionNotes(readme, version)) {
    console.warn(`README has no Revision History entry for ${version}; release notes will list downloads only.`);
  }
  fs.writeFileSync(outFile, buildReleaseNotes(readme, version));
}
