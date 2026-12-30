# Usage Widget for Claude — Windows 11 Taskbar Widget

A Windows 11-styled taskbar widget, system tray utility, and Fluent flyout tile for monitoring your **Claude Pro**, **Claude Max 5x**, and **Claude Max 20x (Ultra)** subscription usage, prompt-cache telemetry, and reset timers—running 100% locally on your PC.

Made by [Loadcurve Labs](https://loadcurvelabs.com).

**An independent app, not affiliated with or endorsed by Anthropic.** Claude is a trademark of Anthropic, PBC. You choose whether to connect your own Claude account, and your login stays on your PC.

![Version](https://img.shields.io/badge/version-1.3.9-cc785c)
![Platform](https://img.shields.io/badge/platform-Windows%2011%20(x64)-0078D4)
![Privacy](https://img.shields.io/badge/privacy-100%25%20local%20%7C%20zero%20tracking-22c55e)
![Stack](https://img.shields.io/badge/stack-React%2019%20%7C%20TypeScript%20%7C%20Electron-181a20)
[![CI](https://github.com/loadcurvelabs/ClaudeUsage-Win11/actions/workflows/ci.yml/badge.svg)](https://github.com/loadcurvelabs/ClaudeUsage-Win11/actions/workflows/ci.yml)

---

## About

**Usage Widget for Claude** is a local-first Windows 11 desktop widget with a Fluent-styled flyout, built with Electron, for Claude Pro, Claude Max 5x, and Claude Max 20x (Ultra) subscribers who want instant visibility into their real quota percentages, reset timers, and prompt-cache efficiency without leaving their desktop or triggering aggressive rate limits.

## Download

Grab the latest build from the **[Releases page](https://github.com/loadcurvelabs/ClaudeUsage-Win11/releases/latest)**. You'll see two files:

| File | Use it if |
| :--- | :--- |
| `Usage-Widget-for-Claude-Setup-<version>.exe` | You want a normal install with a Start Menu shortcut, an optional launch at startup and automatic updates. **Recommended.** |
| `Usage-Widget-for-Claude-Portable-<version>.exe` | You want a single `.exe` that runs without installing anything, for example from a USB stick. It doesn't auto-update. |

Releases up to v1.3.2 name these files `Claude-Usage-Widget-Setup-<version>.exe` and `Claude-Usage-Widget-Portable-<version>.exe`.

> **First run**: From v1.3.8 the files are signed, and Windows shows the publisher as **Intelliwan Ltd**, the company behind Loadcurve Labs. SmartScreen can still say *"Windows protected your PC"* until enough people have run a new version: check that the publisher is Intelliwan Ltd, then click **More info** and **Run anyway**. To avoid prebuilt binaries entirely, build from source (see [Quick Start](#quick-start-build-windows-11-exe)).

### Verifying a Download

Every release includes `SHA256SUMS.txt` and a GitHub build provenance attestation, which shows the `.exe` was built from this repository by its [Release workflow](.github/workflows/release.yml).

From v1.3.8 every `.exe` is also signed. In PowerShell, `Status` must be `Valid` and the signer `CN=Intelliwan Ltd`:

```powershell
Get-AuthenticodeSignature .\Usage-Widget-for-Claude-Setup-<version>.exe | Format-List Status, SignerCertificate
```

Check the SHA-256 checksum in PowerShell and compare it with the matching line in `SHA256SUMS.txt`:

```powershell
Get-FileHash .\Usage-Widget-for-Claude-Setup-<version>.exe -Algorithm SHA256
```

Or verify the attestation with the [GitHub CLI](https://cli.github.com/):

```powershell
gh attestation verify .\Usage-Widget-for-Claude-Setup-<version>.exe --repo loadcurvelabs/ClaudeUsage-Win11
```

## Screenshots

<img src="docs/screenshots/flyout-tile.png" width="320" alt="Fluent flyout tile with 5-hour and weekly quotas, token and cache telemetry" />

![Taskbar widget, flyout and Usage Logger on Windows 11](docs/screenshots/overview.png)

![Usage Logger window with plan, account sync, calibration and session log](docs/screenshots/usage-logger.png)

<sub>Screenshots use the built-in sample data.</sub>

---

## Privacy Statement

**No tracking. No data harvesting. 100% local to you.**

- **Zero Telemetry & Zero Analytics**: This application contains no analytics SDKs, crash reporters, tracking pixels, advertising identifiers, or background usage collection.
- **Zero Data Harvesting**: Your prompts, session logs, token totals, subscription details, and account credentials are never collected, logged externally, or transmitted to any developer or third-party server.
- **100% Local Execution & Storage**: All preferences, cached snapshots, and local `.claude` JSONL log reads run strictly on your own Windows 11 PC.
- **No Third-Party Assets**: Fonts and images are bundled into the app, so nothing is loaded from Google Fonts or any CDN at runtime.
- **Notifications & History**: Usage alerts are shown by Windows on your PC. Usage history readings are stored locally for 30 days and never uploaded.
- **Update Checks**: The installed (NSIS) build checks this repository's GitHub Releases for new versions every 6 hours. No personal or usage data is sent. Turn it off from the tray menu (**Automatically Check for Updates**); **Check for Updates** then only looks for a new version and lets you choose whether to download it. The portable `.exe` never checks.
- **Direct Anthropic Communication Only**: If you choose to authorize your Claude account inside the desktop app, your login session is stored inside Electron's local persistent OS partition on your machine and communicates directly only with `claude.ai` and `api.anthropic.com`. You can clear this local session at any time by clicking **Disconnect**.

---

## Key Features

- **Always-Visible Windows 11 Taskbar Widget**: Docks a compact, glanceable usage bar directly onto your Windows 11 taskbar (left Widgets slot or right next to the system tray) alongside a live percentage system tray icon. The widget steps aside while a fullscreen app (game, video or slideshow) is in front on the primary display and comes back when it closes.
- **Plan-Aware Usage Quotas**:
  - **Claude Pro (`$20/mo`)** & **Claude Max 5x (`$100/mo`)**: Tracks both the **5-hour rolling session window** (with local-time reset countdown) and **weekly allowance**, displaying live **5h token usage** directly on the taskbar widget.
  - **Claude Max 20x / Ultra (`$200/mo`)**: Automatically removes the 5-hour session cap UI completely and promotes **weekly allowance** + **daily token usage** on the taskbar widget.
- **100% Local Claude Account Sync**:
  - **Direct Local Sign-In**: Click **Connect Claude Account** to sign into `claude.ai` inside a sandboxed Electron window on your own PC—pulls your exact server-side usage percentages and reset timestamps without sending credentials to any third-party server.
  - **Automatic Claude Code OAuth & Local Logs**: Automatically detects local Claude Code CLI OAuth credentials (`%USERPROFILE%\.claude\.credentials.json`) and scans local session logs (`%USERPROFILE%\.claude\projects\**\*.jsonl`) from disk with zero API calls for granular token & prompt-cache breakdowns.
  - **Manual GUI Calibration Fallback**: Anchor the widget to your exact Claude app percentage anytime.
- **Rate-Limit-Safe Sync Engine**: Opening the flyout reads local cached state immediately (zero network requests). Background sync defaults to a conservative `15m` interval (`Manual`, `15m`, `30m`, `60m`), manual refreshes enforce a `60s` cooldown guard, and HTTP `429` responses automatically trigger backoff.
- **Usage Alerts**: Windows notifications when the 5-hour, weekly, per-model or Extra Usage limit crosses the levels you pick (`50%`, `75%`, `90%`, `95%`, `100%`; default `75 / 90 / 100`), plus an optional notification when a limit you were close to resets. Each level alerts once per window. Set them in the Usage Logger under **Usage Alerts**. Alerts are checked against readings the widget already has, so they add no requests.
- **Pace & Time-to-Limit Forecast**: A marker on each usage bar shows where even use across the window would be right now, the status reads **Under pace**, **On pace** or **Over pace**, and the flyout shows either **Lasts to reset** or the estimated time you'll hit the limit at your current rate.
- **Usage History**: The Usage Logger charts your weekly and 5-hour usage over the last `24h`, `7d` or `30d`. One reading is stored per sync, on your PC only, for 30 days.
- **Every Limit Claude Reports**: Per-model weekly limits (for example Opus or Sonnet) and **Extra Usage** spend against your monthly cap appear in the flyout and Usage Logger when your account reports them. They come from the same usage request, so no extra calls are made.
- **Token & Prompt-Cache Telemetry**: Tracks Input, Output, Total, Cache Read, Cache Write, and Cache Hit Rate (`%`) with estimated plan quota savings across Claude Fable, Opus, Sonnet and Haiku. **By Model** lists each version you used on its own row (for example **Opus 5.6** and **Opus 5.5**), read from your Claude Code logs.
- **Fits Without Scrolling & Mini View**: The flyout window sizes itself to its content, growing when per-model or Extra Usage rows appear, so there's no scrollbar unless the screen is too short. The arrows button in the flyout header switches to a mini view with just your limits, pace, resets, most used model over the last 7 days and sync status. The choice is remembered.
- **Live Sync Animation & 4 Themes**: The usage bars in the taskbar widget, flyout and tray icon fill while syncing, plus 4 switchable CSS themes (**Obsidian Acrylic**, **Claude Terminal**, **Arctic Slate**, and **Warm Daylight**).
- **Local Timezone Native**: All reset timers, daily 7-day trend buckets, and session timestamps render in your Windows OS local timezone.

---

## Prerequisites

- **Windows 11** (x64)
- **Node.js 22+ (LTS)** — [Download from nodejs.org](https://nodejs.org/)

---

## Quick Start (Build Windows 11 `.exe`)

Open **PowerShell** inside the cloned/extracted project folder and run:

```powershell
# 1. Install dependencies (Electron and electron-builder are pinned in package-lock.json)
npm ci

# 2. Build the Windows 11 installer & portable .exe
npm run desktop:build
```

When finished, open the **`release/`** folder. `<version>` is the `version` in `package.json`:

| Artifact | Description |
| :--- | :--- |
| `Usage-Widget-for-Claude-Setup-<version>.exe` | One-click Windows 11 installer (Start Menu shortcut + optional **Launch at Windows Startup**) |
| `Usage-Widget-for-Claude-Portable-<version>.exe` | Standalone portable executable—run directly with no installation |

---

## Development Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Run the interactive browser preview at `http://localhost:3000` |
| `npm run desktop:dev` | Launch the Electron taskbar widget, flyout tile, and logger in live dev mode |
| `npm run desktop:build` | Compile Vite assets and package Windows 11 NSIS + Portable `.exe` builds into `release/` (never publishes) |
| `npm run build` | Build the production web bundle into `dist/` |
| `npm run lint` | Run strict TypeScript type-checking (`tsc --noEmit`) |
| `npm test` | Run the Vitest unit tests (log parser, usage payload parser, reset timers, alerts, pace forecast, formatters) |
| `npm run test:sign-in` | Run the app and sign in by email link, code and provider popup against a stand-in for `claude.ai` (needs `npm run build` first) |
| `npm run test:taskbar` | Run the app and check the taskbar widget stays clear of the notification area as it changes width (needs `npm run build` first) |
| `npm run clean` | Delete `dist/` and `release/` (works in PowerShell and bash) |

---

## Connecting Your Claude Account (Local Only)

1. Launch **Usage Widget for Claude** on Windows 11.
2. Click the taskbar widget (or system tray icon) to open the Fluent flyout tile.
3. Click **Connect Claude** in the footer (or open the Account & Calibration icon in the header / right-click tray menu -> **Connect Claude Account...**).
4. Sign into your `claude.ai` account in the local Electron sign-in window. If you sign in by email, don't open the link in the email: copy it, then paste it into the box at the top of the sign-in window. Once verified, the window closes automatically and your exact server percentages and reset timers sync immediately.
5. You can click **Disconnect** at any time to wipe the local Electron session storage.

> **Privacy Note**: All authentication cookies, Claude Code OAuth tokens, and session logs remain strictly on your Windows PC. The app communicates directly only with `claude.ai` and `api.anthropic.com` when authorized.

---

## Project Structure

```text
├── assets/
│   └── icon.svg / icon.ico / icon.png  # App icon (source SVG; .ico holds 16–256 px for Windows)
├── electron/
│   ├── main.cjs            # Electron main process (taskbar widget, tray, flyout, local auth & sync)
│   ├── usage-core.cjs      # Pure, unit-tested helpers: JSONL log parser, usage payload parser, plan detection
│   ├── fullscreen.cjs      # Fullscreen app detection on the primary display (Win32 calls via koffi)
│   ├── tray-bounds.cjs     # Taskbar notification area position, for docking the widget beside it (Win32 calls via koffi)
│   ├── updater.cjs         # Auto-update via GitHub Releases (installed build only, can be disabled)
│   ├── preload.cjs         # Secure contextBridge IPC API
│   └── run-desktop.mjs     # Cross-platform dev/build runner script
├── src/
│   ├── components/
│   │   ├── UsageMark.tsx           # The app's own mark (two usage bars) and its syncing animation
│   │   ├── TaskbarWidget.tsx       # Compact taskbar pill (% + 5h/daily token readout)
│   │   ├── UsageExtras.tsx         # Pace marker, time-to-limit text, per-model and Extra Usage rows
│   │   ├── UsageFlyoutTile.tsx     # Fluent acrylic flyout tile (quotas, cache telemetry, themes, auth)
│   │   ├── UsageHistoryChart.tsx   # 24h / 7d / 30d usage history chart for the Usage Logger
│   │   ├── UsageLoggerWindow.tsx   # Desktop Usage Logger & settings window
│   │   └── WindowsTaskbar.tsx      # Browser preview Windows 11 taskbar shell
│   ├── data/plans.ts       # Pro / Max 5x / Max 20x plans, Claude 5.5/5.2 model weights, themes, local formatters
│   ├── hooks/useClaudeUsage.ts # Local state, rate-limit-safe sync, account sync, and metrics derivation
│   ├── lib/alerts.ts       # Pure usage-alert thresholds and reset notifications
│   ├── lib/pace.ts         # Pure pace, time-to-limit forecast and usage history helpers
│   ├── lib/usageMath.ts    # Pure token/cache aggregation and weekly reset maths
│   ├── types/              # TypeScript interfaces & Electron desktop bridge declarations
│   └── utils/trayIconCanvas.ts # HiDPI dynamic percentage PNG generator for the Windows tray icon
├── scripts/third-party-licenses.mjs # Build step that writes the bundled open-source licence notices
├── tests/                  # Vitest unit tests
├── docs/screenshots/       # README screenshots (not bundled into the app)
├── .github/workflows/      # CI and release builds
├── electron-builder.yml    # Windows NSIS & Portable .exe packaging configuration
├── WINDOWS_BUILD.md        # Condensed PowerShell build cheat sheet
├── LICENSE                 # MIT licence
└── package.json
```

---

## Known Limitations

- **Undocumented usage endpoints**: Live percentages come from `claude.ai/api/organizations/{org}/usage` and `api.anthropic.com/api/oauth/usage`. Neither is a public, documented API, so Anthropic may change them without notice. If the format changes, the app shows *"Claude changed its usage format"* and keeps working from local `.claude` logs and manual calibration.
- **Plan quotas are estimates** when running from local logs alone. Connect your Claude account or calibrate manually for exact numbers.
- **Taskbar widget placement**: Windows 11 no longer lets apps embed in the taskbar, so the widget is a small always-on-top window placed over it, re-raised every `300ms` so clicking the taskbar doesn't cover it. This brings some edge cases:
  - **Primary display only**: The widget and flyout appear on the primary display. Taskbars on other monitors don't get a widget. Display scaling (DPI) is followed, and the widget moves when you change scaling or resolution.
  - **Next to the tray**: In the **Right** position the widget follows the left edge of the notification area, checking it locally each time it re-raises itself. It can overlap app icons if the taskbar is nearly full.
  - **Bottom taskbar only**: The widget assumes the taskbar is at the bottom of the screen.
  - **Auto-hide taskbar**: The widget stays visible at the bottom of the screen when the taskbar slides away, so it can sit over the bottom of other windows. Turn it off from the tray menu (**Show Taskbar Widget Bar**) if that gets in the way. The tray icon keeps showing your usage.
  - **Left-aligned taskbar icons**: The **Left** position uses the Widgets slot of a centred taskbar. With left-aligned icons it overlaps the Start button, so use **Right** (next to the system tray) instead.
  - **Fullscreen apps**: The widget hides while a fullscreen app is in front on the primary display and checks once a second for it to close. Fullscreen apps on other monitors don't hide it. A maximised window is not treated as fullscreen.

---

## License

Released under the [MIT License](LICENSE). Copyright © 2026 Intelliwan Ltd, trading as [Loadcurve Labs](https://loadcurvelabs.com).

The app bundles open-source components (React, Lucide icons, Tailwind CSS, electron-updater, koffi, and the DM Sans, Plus Jakarta Sans and JetBrains Mono fonts) under their own licences. `npm run build` writes their full licence texts to `dist/third-party-licenses.txt`, which ships with the app and opens from **About & Privacy → Open-source licences** in the Usage Logger. Electron and Chromium licences are installed next to the app as `LICENSE.electron.txt` and `LICENSES.chromium.html`.

Usage Widget for Claude is an independent project and is not affiliated with or endorsed by Anthropic. Claude is a trademark of Anthropic, PBC.

---

## Revision History

### `v1.3.9` — 2026-12-30
- **New symbol**: The taskbar widget, flyout, tray icon and Usage Logger show two usage bars, matching the app icon. The bars fill while the app syncs.
- **Updated components**: The bundled and build-time open-source components are at their latest fixed versions.

### `v1.3.8` — 2026-12-30
- **Signed files**: The installer, the portable `.exe` and the app itself are now digitally signed by Intelliwan Ltd, the company behind Loadcurve Labs, so Windows shows a verified publisher instead of *Unknown publisher*. After this update, automatic updates are only installed if they carry the same signature. Nothing else in the app changed.

### `v1.3.7` — 2026-12-23
- **Widget stays clear of the tray arrow**: In the **Right** position, the taskbar widget kept a fixed distance from the screen edge, so it could cover the **^** (show hidden icons) arrow and block clicks on it when the tray was wide, for example while the microphone icon was showing. It now follows the tray's real edge and moves as icons appear and disappear. The position is read locally from Windows and adds no Claude requests.

### `v1.3.6` — 2026-12-22
- **Paste your email sign-in link**: Links in Claude's sign-in emails open in your default browser, which doesn't sign the app in. The sign-in window now has a box at the top: copy the link from the email without opening it, paste it into the box, and it opens inside the app. Only `https://claude.ai` sign-in links are accepted (including ones wrapped by Outlook Safe Links or email click tracking), and the link is never saved or logged. If you have already opened the link, type the code it shows into the sign-in window instead.
- **Opus 5.6 and Sonnet 5.6**: The quick-log buttons and Usage Logger form offer the latest models, or a newer version found in your Claude Code logs.
- **Usage by model version**: **By Model** shows each version you used on its own row (for example Opus 5.6 and Opus 5.5), read from your Claude Code logs, instead of one fixed label per model. Shares under 1% show as `<1%`.
- **Clearer limit names**: Per-model limit rows now read, for example, **Fable weekly limit**.
- **Most used model**: The mini view shows the model version you've used most over the last 7 days, using the same figures as **By Model**.

### `v1.3.5` — 2026-12-21
- **Lower CPU & smoother background operation**: Split the 1-second countdown clock from derived metrics, pace regression, usage alerts, and chart path rendering (now updated on a 15-second cadence and paused while windows are hidden). Only the persistent taskbar widget pushes native tray updates, eliminating duplicate canvas renders, menu flicker, and cross-window storage write-backs.
- **Async cached local log scanning**: Local `.claude` JSONL logs are now read asynchronously off the main thread with an mtime/size cache and deduplicated config paths, preventing UI stalls on large Claude Code histories.
- **Electron hardening & reliability**: Enabled sandboxing and navigation/popup guards across all app windows, restricted Claude sign-in cookie matching and SSO popups, added 15-second network fetch timeouts, fixed the single-instance startup race, and wired successful sign-ins directly into the rate-limit gate.
- **Auto-updater & calibration fixes**: Manual **Check for Updates** now works even when automatic background checks are turned off, and then asks before downloading anything; update timers and quit cleanup are properly torn down on exit, manual calibration inputs in the Usage Logger no longer reset mid-edit, and plan auto-detection uses strict token boundaries.
- **Refresh countdown**: The 60-second refresh countdown is shared by the tray menu, flyout and Usage Logger. If your PC is offline, nothing is sent and you can retry straight away.

### `v1.3.4` — 2026-12-21
- **Flyout fits without scrolling**: The flyout window now sizes itself to its content instead of a fixed height, so the quick-log buttons and footer are always visible. It grows when per-model limits or Extra Usage rows appear, stays anchored above the taskbar, and only scrolls if the screen is too short.
- **Mini view**: The new shrink button in the flyout header switches to a mini view with just your limits, pace, reset times, per-model and Extra Usage rows, and sync status. The expand button switches back. Your choice is remembered after a restart.

### `v1.3.3` — 2026-12-21
- **Download names**: The installer and portable app are now `Usage-Widget-for-Claude-Setup-<version>.exe` and `Usage-Widget-for-Claude-Portable-<version>.exe`, with no spaces, so the file you build or download matches the name on the release page and in `SHA256SUMS.txt`. Installed copies update as usual; this first update may download the full installer instead of only the changes.
- README: download tables and verification commands use the exact file names.

### `v1.3.2` — 2026-12-21
- **New name and icon**: The app now shows as **Usage Widget for Claude**, with its own icon (two usage bars and a pace marker) for the app, installer and Start menu. The Usage Logger window is titled **Usage Logger**. Existing installs update in place and keep their settings, history and Claude sign-in.
- **About & Privacy**: Shows the Loadcurve Labs logo and a link to [loadcurvelabs.com](https://loadcurvelabs.com), which opens in your browser. Settings > Apps lists Loadcurve Labs as the publisher.
- **Release notes**: GitHub release notes now list what changed in each version, the two download options and how to verify them.

### `v1.3.1` — 2026-12-21
- **Fullscreen apps**: The taskbar widget hides while a fullscreen game, video or slideshow is in front on the primary display, and comes back when it closes.
- **Verifiable downloads**: Releases include `SHA256SUMS.txt` and a GitHub build provenance attestation. See [Verifying a Download](#verifying-a-download).
- **Security policy**: Added `SECURITY.md` with how to report a vulnerability privately.
- README: clearer description of the app and new Known Limitations notes for taskbar placement.

### `v1.3.0` — 2026-12-20
- **Usage alerts**: Windows notifications when the 5-hour, weekly, per-model or Extra Usage limit crosses the levels you pick (default 75%, 90% and 100%), and optionally when a limit you were close to resets. Set them in the Usage Logger under **Usage Alerts**.
- **Pace forecast**: Each usage bar shows where even use would be right now, the status reads *Under pace*, *On pace* or *Over pace*, and the flyout shows *Lasts to reset* or the estimated time you'll hit the limit.
- **Usage history**: The Usage Logger charts weekly and 5-hour usage over 24 hours, 7 days or 30 days. Readings are kept on your PC for 30 days.
- **Every limit**: Per-model weekly limits and Extra Usage spend appear in the flyout and Usage Logger when your account reports them.
- None of these add requests to Claude: they use the readings the app already fetches.

### `v1.2.5` — 2026-12-20
- **Restart to Update**: After installing an update, the app now starts again on its own. Updater events are written to `updater.log` in the app's data folder (`%APPDATA%\claude-usage-win11-widget`); nothing is sent anywhere.
- **Flyout footer**: The bottom of the flyout is laid out in fixed rows: quick-log buttons, then sync status with the Usage Logger link, then the connection status with About & Privacy. Nothing wraps mid-row in wider fonts such as the Terminal theme.

### `v1.2.4` — 2026-12-20
- **Flyout fit**: In the Terminal theme the quick-log row at the bottom of the flyout no longer runs past the edge. It wraps instead, so the flyout has no horizontal scrollbar and the Usage Logger link is fully visible.

### `v1.2.3` — 2026-12-20
- **Release fix**: The Release workflow uploads build files into a draft release and publishes it once every file is in place. The `v1.2.2` release was published without its installer and portable `.exe`; `v1.2.3` contains the same changes.
- **Signed-out state**: When neither the claude.ai session nor Claude Code has a working sign-in, the app clears the old usage reading and shows *Signed out* with a Reconnect prompt instead of stale percentages.
- **Not updating**: After temporary failures (network or HTTP errors) cause two missed scheduled syncs, the last reading stays on screen marked *Not updating* with its age. *Synced X ago* now reflects the last account sync rather than the local log read. No extra requests are made to the usage endpoints.
- **Open-source licences**: Builds now ship `third-party-licenses.txt` with the full licence text of every bundled component (React, Lucide icons, Tailwind CSS, electron-updater and the bundled fonts). Open it from **About & Privacy → Open-source licences** in the Usage Logger.
- **About & Privacy**: Now states that the app is an independent project, not affiliated with or endorsed by Anthropic.
- **Licence**: The project is released under the MIT License.
- **Build**: The Release workflow creates the GitHub release before uploading build files, so each version is published as a single release. README build instructions use a `<version>` placeholder for output file names.

### `v1.2.1` — 2026-12-19
- **Fewer Claude API requests**: Only the taskbar widget window runs the startup and scheduled syncs; the flyout and Usage Logger reuse its results. All account-usage requests go through one gate in the main process, so the app sends at most one request at a time and at most one per minute, however many windows are open. The tray menu's **Refresh Snapshot** now triggers one sync instead of one per window. Sign-in verification respects the rate-limit backoff.
- **Claude Code spinner**: The refresh indicator now uses the exact glyphs and pacing of Claude Code's working prompt (`· ✢ ✳ ✶ ✻ ✽`), plays on every sync (scheduled or manual) in the taskbar widget, flyout and tray icon, and stays up for at least 1.2 seconds so it is visible. The flyout footer shows *Syncing…* while it runs.

### `v1.2.0` — 2026-12-18
- **Reliability**: Hardened parsing of Claude's usage responses (alternate key names, nested containers, numeric strings, epoch timestamps, HTTP-date `Retry-After`) and added clear *schema changed*, *expired Claude Code login* and *network error* messages instead of falling back to "not signed in".
- **Privacy**: Fonts are now bundled locally (removed runtime Google Fonts requests).
- **Auto-update**: Installed builds check GitHub Releases every 6 hours (opt-out from the tray menu); portable builds never check.
- **Downloads**: Prebuilt installer and portable `.exe` are published on GitHub Releases.
- **Build**: Removed unused dependencies, pinned Electron via `package-lock.json`, and made `npm run clean` work in PowerShell.

### `v1.1.4` — 2026-12-18
- Made the docked Windows 11 taskbar widget **100% transparent** at rest (removed the opaque box fill, border, and `#root` canvas background) so it blends natively into the user's underlying Windows 11 taskbar theme and wallpaper while keeping theme-colored accent highlights, crisp legibility shadow, and a subtle Fluent hover state.

### `v1.1.3` — 2026-12-09
- Added **About & Privacy** panel inside the flyout tile, Usage Logger sidebar, and Windows system tray right-click menu stating the exact build version and strict **no tracking, no data harvesting, 100% local** privacy guarantee.
- Added dedicated **About** and **Privacy Statement** sections to `README.md`.
- Wired automatic build version injection (`__APP_VERSION__`) from `package.json` into the UI.

### `v1.1.2` — 2026-12-09
- Fixed Windows 11 taskbar z-order glitch where clicking directly on the taskbar while the flyout was open briefly hid the docked taskbar widget for ~2 seconds; widget now re-asserts top z-order immediately on blur/hide and polls at `300ms`.
- Added blur-hide toggle debounce (`200ms`) so clicking the taskbar widget while the flyout is open cleanly closes the tile without bouncing open again.

### `v1.1.1` — 2026-12-09
- Upgraded local `.jsonl` log parser with **global cross-file `message.id` deduplication** and **1-hour session bucketing** so multi-day resumed Claude Code chats divide accurately across `Daily`, `5h Window`, and `7-Day Trend`.
- Replaced speculative `>100%` quota-savings estimate with exact **non-cached token** telemetry alongside cache hit rate.
- Adjusted Electron flyout window sizing (clamped to display work area) and section padding so the quick-log bar and sync status footer display without clipping.
- Shortened plan subtitle copy (`No 5h cap · Weekly`) so the flyout header never truncates with ellipsis.

### `v1.1.0` — 2026-12-09
- Added **100% local Claude Account Authorization** (`Connect Claude Account` via sandboxed Electron `claude.ai` sign-in window + automatic local Claude Code OAuth detection) for exact server percentages and local-time reset timers.
- Added local disk reader for `%USERPROFILE%\.claude\projects\**\*.jsonl` session logs (zero API calls) and clean `0%` desktop startup instead of seeded demo data.
- Added **Manual GUI % Calibration** drawer and logger controls to anchor usage to your exact Claude app percentage.
- Added always-visible docked Windows 11 taskbar widget bar (`left`/`right` placement) alongside the live HiDPI system tray icon.
- Updated model catalog to **Claude Fable 5.2**, **Claude Opus 5.5**, **Claude Sonnet 5.5**, and **Claude Haiku 5.5** and switched all clocks, daily rollups, and reset schedules to strict OS local time.
- Added active version readout (`v1.1.0`) to the Windows system tray context menu and automatic docs version sync on desktop builds.

### `v1.0.0` — 2026-12-09
- Initial Windows 11 taskbar widget, Fluent acrylic flyout tile, and Usage Logger window supporting **Claude Pro**, **Claude Max 5x**, and **Claude Max 20x (Ultra)** (no 5-hour session cap on Ultra).
- Added token & prompt-cache telemetry, rate-limit-safe sync intervals (`Manual`, `15m`, `30m`, `60m`) with `60s` manual refresh cooldown, stepped Claude Code CLI refresh spinner, 4 CSS themes, and Electron Windows `.exe` packaging.
