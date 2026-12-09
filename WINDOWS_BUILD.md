# Building the Windows 11 `.exe` Tray Widget

This project includes a native **Electron** wrapper (`electron/main.cjs` + `electron-builder.yml`) so you can package the Claude Usage widget into a real Windows 11 System Tray app (`.exe`) with a frameless Fluent flyout tile and Usage Logger window.

## Prerequisites (Windows 11)
1. Install **Node.js (LTS)** from [nodejs.org](https://nodejs.org/).
2. Download or clone this project folder onto your Windows 11 PC.

## Build Your Windows `.exe` (PowerShell)

Open **PowerShell** inside the project folder and run:

```powershell
# 1. Install app dependencies
npm install

# 2. Install Electron & Windows packager (one-time)
npm run desktop:setup

# 3. Build the Windows 11 installer & portable .exe
npm run desktop:build
```

When the build finishes, open the **`release/`** folder inside your project:
- **`Claude Usage Widget-1.0.0-nsis.exe`** — Standard one-click Windows 11 installer (adds Start Menu & optional Startup launch).
- **`Claude Usage Widget-1.0.0-portable.exe`** — Standalone portable `.exe` you can run immediately with no install.

## Run Locally in Desktop Mode (Without Packaging)

```powershell
npm run desktop:dev
```

## Native Windows 11 Tray Features Included
- **Live System Tray Icon & Tooltip**: Shows your live usage percentage directly on the Windows 11 taskbar tray icon and displays your active plan, percentage, and 5-hour (or Daily for Max 20x Ultra) token usage on hover.
- **Click to Toggle Flyout**: Left-clicking the tray icon opens the frameless Fluent usage tile anchored right above your Windows 11 taskbar; clicking outside hides it automatically.
- **Right-Click Tray Menu**: Switch plans (`Pro`, `Max 5x`, `Max 20x / Ultra`), trigger a rate-limit-safe refresh, open the Usage Logger window, or toggle **Launch at Windows Startup**.
