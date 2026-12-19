// Builds third-party-licenses.txt: the licence text of every open-source package
// that ships inside the app (bundled into the renderer, or packaged as a runtime
// dependency of the Electron main process).
import fs from 'fs';
import path from 'path';

export const LICENSES_FILE_NAME = 'third-party-licenses.txt';

const LICENSE_FILE_PATTERN = /^(licen[cs]e|copying|notice)(\.[a-z]+)?$/i;

/** Returns the package root for a module id inside node_modules, or null. */
export function packageRootFromModuleId(id) {
  const clean = id.replace(/^\0/, '').split('?')[0].replace(/\\/g, '/');
  const marker = '/node_modules/';
  const idx = clean.lastIndexOf(marker);
  if (idx === -1) return null;
  const rest = clean.slice(idx + marker.length).split('/');
  const nameParts = rest[0].startsWith('@') ? rest.slice(0, 2) : rest.slice(0, 1);
  if (nameParts.length === 0 || !nameParts[nameParts.length - 1]) return null;
  return clean.slice(0, idx + marker.length) + nameParts.join('/');
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function resolveDependencyDir(fromDir, name) {
  let dir = fromDir;
  for (;;) {
    const candidate = path.join(dir, 'node_modules', name);
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Package roots of the app's runtime dependencies and everything they depend on. */
export function collectRuntimeDependencyRoots(projectRoot) {
  const pkg = readJson(path.join(projectRoot, 'package.json')) ?? {};
  const roots = new Set();
  const queue = Object.keys(pkg.dependencies ?? {}).map((name) => [projectRoot, name]);
  while (queue.length > 0) {
    const [fromDir, name] = queue.shift();
    const dir = resolveDependencyDir(fromDir, name);
    if (!dir) continue;
    const real = fs.realpathSync(dir);
    if (roots.has(real)) continue;
    roots.add(real);
    const depPkg = readJson(path.join(real, 'package.json')) ?? {};
    for (const dep of Object.keys(depPkg.dependencies ?? {})) queue.push([real, dep]);
    for (const dep of Object.keys(depPkg.optionalDependencies ?? {})) queue.push([real, dep]);
  }
  return [...roots];
}

function readPackageEntry(root) {
  const pkg = readJson(path.join(root, 'package.json'));
  if (!pkg?.name) return null;
  let licenseText = '';
  try {
    const file = fs.readdirSync(root).filter((f) => LICENSE_FILE_PATTERN.test(f)).sort()[0];
    if (file) licenseText = fs.readFileSync(path.join(root, file), 'utf8').trim();
  } catch {
    // no licence file in the package
  }
  const license = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type ?? 'UNKNOWN';
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  return {
    name: pkg.name,
    version: pkg.version ?? '',
    license,
    homepage: pkg.homepage ?? repo ?? '',
    licenseText,
  };
}

/** Formats the notices file from package entries. */
export function formatLicensesText(entries, appName) {
  const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  const lines = [
    `${appName} - third-party software notices`,
    '',
    `${appName} includes the open-source software listed below. Each component is`,
    'distributed under its own licence, reproduced in full here.',
    '',
    'The app runs on Electron (https://www.electronjs.org), which includes Chromium',
    'and Node.js. Their licences are installed next to the app as LICENSE.electron.txt',
    'and LICENSES.chromium.html.',
    '',
    'Summary:',
    ...sorted.map((e) => `  ${e.name} ${e.version} (${e.license})`),
  ];
  for (const e of sorted) {
    lines.push('', '='.repeat(78), `${e.name} ${e.version}`, `License: ${e.license}`);
    if (e.homepage) lines.push(`Source: ${e.homepage.replace(/^git\+/, '')}`);
    lines.push('-'.repeat(78), e.licenseText || `Licensed under ${e.license}.`);
  }
  return lines.join('\n') + '\n';
}

/** Builds the full notices text for the given package roots. */
export function buildLicensesText(packageRoots, appName) {
  const seen = new Map();
  for (const root of packageRoots) {
    const entry = readPackageEntry(root);
    if (entry) seen.set(`${entry.name}@${entry.version}`, entry);
  }
  return formatLicensesText([...seen.values()], appName);
}

/**
 * Vite plugin: emits third-party-licenses.txt next to index.html, covering every
 * node_modules package bundled into the renderer plus the app's runtime dependencies.
 * `extraPackages` lists packages whose output reaches the bundle without passing
 * through the module graph (Tailwind CSS generates the stylesheet itself).
 * @param {{ projectRoot: string, appName: string, extraPackages?: string[] }} options
 */
export function thirdPartyLicenses({ projectRoot, appName, extraPackages = [] }) {
  return {
    name: 'third-party-licenses',
    configureServer(server) {
      server.middlewares.use(`/${LICENSES_FILE_NAME}`, (_req, res) => {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end('Third-party licences are generated by the production build (npm run build).\n');
      });
    },
    generateBundle() {
      const roots = new Set(collectRuntimeDependencyRoots(projectRoot));
      for (const name of extraPackages) {
        const dir = resolveDependencyDir(projectRoot, name);
        if (!dir) this.error(`third-party-licenses: package "${name}" is not installed`);
        roots.add(fs.realpathSync(dir));
      }
      for (const id of this.getModuleIds()) {
        const root = packageRootFromModuleId(id);
        if (root && fs.existsSync(path.join(root, 'package.json'))) roots.add(fs.realpathSync(root));
      }
      this.emitFile({
        type: 'asset',
        fileName: LICENSES_FILE_NAME,
        source: buildLicensesText([...roots], appName),
      });
    },
  };
}
