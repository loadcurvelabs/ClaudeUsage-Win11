/// <reference types="vitest/config" />
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { thirdPartyLicenses } from './scripts/third-party-licenses.mjs';

export default defineConfig(() => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8'));
  return {
    // Electron loads dist/index.html over file://, so asset URLs must be relative there.
    base: process.env.ELECTRON_BUILD === 'true' ? './' : '/',
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
    },
    plugins: [
      react(),
      tailwindcss(),
      thirdPartyLicenses({
        projectRoot: import.meta.dirname,
        appName: 'Usage Widget for Claude',
        extraPackages: ['tailwindcss'],
      }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    test: {
      include: ['tests/**/*.test.ts'],
      environment: 'node',
    },
  };
});
