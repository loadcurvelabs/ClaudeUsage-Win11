# Building the Windows 11 `.exe` Tray Widget

This project includes a native **Electron** wrapper (`electron/main.cjs` + `electron-builder.yml`) so you can package the Claude Usage widget into a real Windows 11 System Tray app (`.exe`) with a frameless Fluent flyout tile and Usage Logger window.

## Prerequisites (Windows 11)
1. Install **Node.js 20+ (LTS)** from [nodejs.org](https://nodejs.org/).
2. Download or clone this project folder onto your Windows 11 PC.

## Build Your Windows `.exe` (PowerShell)

Open **PowerShell** inside the project folder and run:

```powershell
# 1. Install dependencies (exact versions from package-lock.json, including Electron)
npm ci

# 2. Build the Windows 11 installer & portable .exe
npm run desktop:build
```

When the build finishes, open the **`release/`** folder inside your project:
- **`Claude Usage Widget-Setup-1.2.0.exe`** — Standard one-click Windows 11 installer (adds Start Menu & optional Startup launch). Receives auto-updates.
- **`Claude Usage Widget-Portable-1.2.0.exe`** — Standalone portable `.exe` you can run immediately with no install. Never checks for updates.

To sign the build, set `CSC_LINK` (path to your `.pfx`) and `CSC_KEY_PASSWORD` first. See **Code Signing** in `README.md`.

## Run Locally in Desktop Mode (Without Packaging)

```powershell
npm run desktop:dev
```

## Checks

```powershell
npm run lint   # TypeScript
npm test       # Vitest unit tests
```

## Native Windows 11 Desktop Features Included
- **Docked Taskbar Widget & Live Tray Icon**: Displays your live usage percentage and 5-hour (or Daily for Max 20x Ultra) token usage directly on the Windows 11 taskbar and system tray.
- **100% Local Claude Account Sync**: Authorize directly with `claude.ai` inside the desktop app (or auto-sync with your local Claude Code OAuth session & `.claude` logs) for exact server percentages and local-time reset timers.
- **Click to Toggle Flyout**: Left-clicking the taskbar widget or tray icon opens the frameless Fluent usage tile anchored right above your Windows 11 taskbar; clicking outside hides it automatically.
- **Right-Click Menu**: Switch plans (`Pro`, `Max 5x`, `Max 20x / Ultra`), connect your Claude account, move the widget left/right, trigger a rate-limit-safe refresh, open the Usage Logger window, check for updates, or toggle **Launch at Windows Startup**.
