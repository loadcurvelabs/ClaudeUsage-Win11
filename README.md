# Claude Usage — Windows 11 Taskbar Widget

A native Windows 11 taskbar widget, system tray utility, and Fluent flyout tile for monitoring your **Claude Pro**, **Claude Max 5x**, and **Claude Max 20x (Ultra)** subscription usage, prompt-cache telemetry, and reset timers—running 100% locally on your PC.

![Version](https://img.shields.io/badge/version-1.1.0-cc785c)
![Platform](https://img.shields.io/badge/platform-Windows%2011%20(x64)-0078D4)
![Stack](https://img.shields.io/badge/stack-React%2019%20%7C%20TypeScript%20%7C%20Electron-181a20)

---

## Key Features

- **Always-Visible Windows 11 Taskbar Widget**: Docks a compact, glanceable usage bar directly onto your Windows 11 taskbar (left Widgets slot or right next to the system tray) alongside a live percentage system tray icon.
- **Plan-Aware Usage Quotas**:
  - **Claude Pro (`$20/mo`)** & **Claude Max 5x (`$100/mo`)**: Tracks both the **5-hour rolling session window** (with local-time reset countdown) and **weekly allowance**, displaying live **5h token usage** directly on the taskbar widget.
  - **Claude Max 20x / Ultra (`$200/mo`)**: Automatically removes the 5-hour session cap UI completely and promotes **weekly allowance** + **daily token usage** on the taskbar widget.
- **100% Local Claude Account Sync**:
  - **Direct Local Sign-In**: Click **Connect Claude Account** to sign into `claude.ai` inside a sandboxed Electron window on your own PC—pulls your exact server-side usage percentages and reset timestamps without sending credentials to any third-party server.
  - **Automatic Claude Code OAuth & Local Logs**: Automatically detects local Claude Code CLI OAuth credentials (`%USERPROFILE%\.claude\.credentials.json`) and scans local session logs (`%USERPROFILE%\.claude\projects\**\*.jsonl`) from disk with zero API calls for granular token & prompt-cache breakdowns.
  - **Manual GUI Calibration Fallback**: Anchor the widget to your exact Claude app percentage anytime.
- **Rate-Limit-Safe Sync Engine**: Opening the flyout reads local cached state immediately (zero network requests). Background sync defaults to a conservative `15m` interval (`Manual`, `15m`, `30m`, `60m`), manual refreshes enforce a `60s` cooldown guard, and HTTP `429` responses automatically trigger backoff.
- **Token & Prompt-Cache Telemetry**: Tracks Input, Output, Total, Cache Read, Cache Write, and Cache Hit Rate (`%`) with estimated plan quota savings across **Claude Fable 5.2**, **Claude Opus 5.5**, **Claude Sonnet 5.5**, and **Claude Haiku 5.5**.
- **Claude Code CLI Spinner & 4 Themes**: Features the stepped Claude Code CLI glyph refresh indicator (`· ✢ ✳ ✶ ✻ ✽`) and 4 switchable CSS themes (**Obsidian Acrylic**, **Claude Terminal**, **Arctic Slate**, and **Warm Daylight**).
- **Local Timezone Native**: All reset timers, daily 7-day trend buckets, and session timestamps render in your Windows OS local timezone.

---

## Prerequisites

- **Windows 11** (x64)
- **Node.js 20+ (LTS)** — [Download from nodejs.org](https://nodejs.org/)

---

## Quick Start (Build Windows 11 `.exe`)

Open **PowerShell** inside the cloned/extracted project folder and run:

```powershell
# 1. Install web app dependencies
npm install

# 2. Install Electron & Windows packager (one-time)
npm run desktop:setup

# 3. Build the Windows 11 installer & portable .exe
npm run desktop:build
```

When finished, open the **`release/`** folder:

| Artifact | Description |
| :--- | :--- |
| `Claude Usage Widget-Setup-1.1.0.exe` | One-click Windows 11 installer (Start Menu shortcut + optional **Launch at Windows Startup**) |
| `Claude Usage Widget-Portable-1.1.0.exe` | Standalone portable executable—run directly with no installation |

---

## Development Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Run the interactive browser preview at `http://localhost:3000` |
| `npm run desktop:dev` | Launch the Electron taskbar widget, flyout tile, and logger in live dev mode |
| `npm run desktop:build` | Compile Vite assets and package Windows 11 NSIS + Portable `.exe` builds into `release/` |
| `npm run build` | Build the production web bundle into `dist/` |
| `npm run lint` | Run strict TypeScript type-checking (`tsc --noEmit`) |

---

## Connecting Your Claude Account (Local Only)

1. Launch **Claude Usage Widget** on Windows 11.
2. Click the taskbar widget (or system tray icon) to open the Fluent flyout tile.
3. Click **Connect Claude** in the footer (or open the Account & Calibration icon in the header / right-click tray menu -> **Connect Claude Account...**).
4. Sign into your `claude.ai` account in the local Electron sign-in window. Once verified, the window closes automatically and your exact server percentages and reset timers sync immediately.
5. You can click **Disconnect** at any time to wipe the local Electron session storage.

> **Privacy Note**: All authentication cookies, Claude Code OAuth tokens, and session logs remain strictly on your Windows PC. The app communicates directly only with `claude.ai` and `api.anthropic.com` when authorized.

---

## Project Structure

```text
├── electron/
│   ├── main.cjs            # Electron main process (taskbar widget, tray, flyout, local auth & JSONL log reader)
│   ├── preload.cjs         # Secure contextBridge IPC API
│   └── run-desktop.mjs     # Cross-platform dev/build runner script
├── src/
│   ├── components/
│   │   ├── ClaudeMark.tsx          # Claude brand mark + stepped Claude Code CLI spinner
│   │   ├── TaskbarWidget.tsx       # Compact taskbar pill (% + 5h/daily token readout)
│   │   ├── UsageFlyoutTile.tsx     # Fluent acrylic flyout tile (quotas, cache telemetry, themes, auth)
│   │   ├── UsageLoggerWindow.tsx   # Desktop Usage Logger & settings window
│   │   └── WindowsTaskbar.tsx      # Browser preview Windows 11 taskbar shell
│   ├── data/plans.ts       # Pro / Max 5x / Max 20x plans, Claude 5.5/5.2 model weights, themes, local formatters
│   ├── hooks/useClaudeUsage.ts # Local state, rate-limit-safe sync, account sync, and metrics derivation
│   ├── types/              # TypeScript interfaces & Electron desktop bridge declarations
│   └── utils/trayIconCanvas.ts # HiDPI dynamic percentage PNG generator for the Windows tray icon
├── electron-builder.yml    # Windows NSIS & Portable .exe packaging configuration
├── WINDOWS_BUILD.md        # Condensed PowerShell build cheat sheet
└── package.json
```

---

## Publishing to a Private GitHub Repository

```powershell
git init
git add .
git commit -m "Initial commit: Claude Usage Windows 11 Taskbar Widget v1.1.0"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-private-repo>.git
git push -u origin main
```

> `node_modules/`, `dist/`, and `release/` are excluded via `.gitignore` so large binaries are never pushed to Git.
