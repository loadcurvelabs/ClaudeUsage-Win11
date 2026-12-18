import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const mode = process.argv[2];

function syncDocsVersion() {
  const root = process.cwd();
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const version = pkg.version || '1.0.0';

  const docFiles = ['README.md', 'WINDOWS_BUILD.md'];
  for (const relPath of docFiles) {
    const filePath = path.join(root, relPath);
    if (!fs.existsSync(filePath)) continue;
    const original = fs.readFileSync(filePath, 'utf8');
    const updated = original
      .replace(/version-\d+\.\d+\.\d+-cc785c/g, `version-${version}-cc785c`)
      .replace(/Claude Usage Widget-Setup-\d+\.\d+\.\d+\.exe/g, `Claude Usage Widget-Setup-${version}.exe`)
      .replace(/Claude Usage Widget-Portable-\d+\.\d+\.\d+\.exe/g, `Claude Usage Widget-Portable-${version}.exe`);
    if (updated !== original) {
      fs.writeFileSync(filePath, updated, 'utf8');
      console.log(`Synced ${relPath} to v${version}`);
    }
  }

  return version;
}

function run(commandLine, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(commandLine, {
      stdio: 'inherit',
      env: { ...process.env, ...env },
      shell: true,
    });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`"${commandLine}" exited with code ${code}`));
    });
  });
}

async function main() {
  if (mode === 'build' || mode === 'release') {
    const version = syncDocsVersion();
    const publish = mode === 'release' ? 'always' : 'never';
    console.log(`Building Claude Usage Widget v${version} (publish: ${publish})...`);
    await run('npx vite build', { ELECTRON_BUILD: 'true' });
    await run(`npx electron-builder --win --publish ${publish}`);
    return;
  }

  if (mode === 'dev') {
    const vite = spawn('npx vite --port=3000 --host=127.0.0.1', {
      stdio: 'inherit',
      env: { ...process.env },
      shell: true,
    });

    // Wait briefly for Vite dev server to start before launching Electron tray
    await new Promise((r) => setTimeout(r, 2200));

    const electron = spawn('npx electron .', {
      stdio: 'inherit',
      env: { ...process.env, ELECTRON_DEV: 'true' },
      shell: true,
    });

    electron.on('exit', () => {
      vite.kill();
      process.exit(0);
    });
    return;
  }

  console.error('Usage: node electron/run-desktop.mjs <dev|build|release>');
  process.exit(1);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
