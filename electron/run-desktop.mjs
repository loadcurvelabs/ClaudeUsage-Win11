import { spawn } from 'node:child_process';
import process from 'node:process';

const mode = process.argv[2];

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
  if (mode === 'build') {
    await run('npx vite build', { ELECTRON_BUILD: 'true' });
    await run('npx electron-builder --win');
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

  console.error('Usage: node electron/run-desktop.mjs <dev|build>');
  process.exit(1);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
