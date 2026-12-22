import { useCallback, useEffect, useState } from 'react';
import { Check, Layers, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { ClaudeMark } from './components/ClaudeMark';
import { TaskbarWidget } from './components/TaskbarWidget';
import { UsageFlyoutTile } from './components/UsageFlyoutTile';
import { UsageLoggerWindow } from './components/UsageLoggerWindow';
import { WindowsTaskbar } from './components/WindowsTaskbar';
import { formatTokens, PLAN_ORDER, PLANS, THEME_ORDER, THEMES } from './data/plans';
import { useClaudeUsage } from './hooks/useClaudeUsage';
import { PlanId } from './types/claude';
import type { ClaudeAccountUsageResult } from './types/desktop';
import { renderTrayIconDataUrl, renderTraySpinnerFrames } from './utils/trayIconCanvas';
import WALLPAPER_URL from './assets/images/win11_dark_wallpaper_1796847491810.jpg';

function getDesktopMode(): 'widget' | 'tray' | 'logger' | null {
  if (typeof window === 'undefined') return null;
  const param = new URLSearchParams(window.location.search).get('mode');
  if (param === 'widget' || param === 'tray' || param === 'logger') return param;
  return null;
}

/** Vertical padding (2 x 6px) plus the tile border (2 x 1px) around the flyout content. */
const FLYOUT_FRAME_PX = 14;

export default function App() {
  const desktopMode = getDesktopMode();
  const {
    activePlan,
    sessions,
    widgetPosition,
    theme,
    calibration,
    liveAccountUsage,
    accountSyncStatus,
    dataSource,
    alertSettings,
    setAlertSettings,
    sendTestNotification,
    syncIntervalMinutes,
    lastSyncedAt,
    isSyncing,
    isConnectingAccount,
    refreshPulseKey,
    cooldownRemainingSec,
    nextAutoSyncAt,
    now,
    metrics,
    lastToast,
    setActivePlan,
    setWidgetPosition,
    setTheme,
    setCalibration,
    clearCalibration,
    syncLocalLogs,
    connectClaudeAccount,
    disconnectClaudeAccount,
    applyAccountUsageResult,
    setSyncIntervalMinutes,
    manualSync,
    logSession,
    quickLog,
    deleteSession,
    clearAllSessions,
    applyScenario,
    resetFiveHourWindow,
  } = useClaudeUsage();

  // Tray flyout: the window is sized to the tile's content (plus the p-1.5 padding
  // and the tile's 1px border on each side) so it never needs to scroll.
  const reportFlyoutHeight = useCallback((contentHeight: number) => {
    window.claudeWidgetDesktop?.setFlyoutHeight?.(contentHeight + FLYOUT_FRAME_PX);
  }, []);

  const [isFlyoutOpen, setIsFlyoutOpen] = useState(true);
  const [isLoggerOpen, setIsLoggerOpen] = useState(true);
  const [isLoggerMaximized, setIsLoggerMaximized] = useState(false);
  const [isStartOpen, setIsStartOpen] = useState(false);
  const [wallpaperFailed, setWallpaperFailed] = useState(false);
  const [openAboutKey, setOpenAboutKey] = useState(0);

  // Sync active theme attribute on root <html> for scrollbars and transparent Electron windows
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    if (desktopMode === 'tray' || desktopMode === 'widget') {
      document.documentElement.setAttribute('data-desktop-mode', desktopMode);
      document.documentElement.style.backgroundColor = 'transparent';
      document.body.style.backgroundColor = 'transparent';
      const rootEl = document.getElementById('root');
      if (rootEl) rootEl.style.backgroundColor = 'transparent';
    } else {
      document.documentElement.removeAttribute('data-desktop-mode');
    }
  }, [desktopMode, theme]);

  // Push live usage percentage + HiDPI badge PNG + widget alignment to native Windows 11 Electron tray
  // Only the persistent taskbar widget window (sync leader) pushes tray updates so opening
  // the flyout or logger doesn't render duplicate canvases or flicker the native tray menu.
  useEffect(() => {
    const api = window.claudeWidgetDesktop;
    if (!api || desktopMode !== 'widget') return;

    // The main process animates the tray with spinnerFrames while a sync runs.
    const iconDataUrl = renderTrayIconDataUrl(metrics.primaryTaskbarPercent, metrics.primaryStatusLevel);
    const spinnerFrames = renderTraySpinnerFrames(metrics.primaryTaskbarPercent, metrics.primaryStatusLevel);

    api.updateTray({
      percent: metrics.primaryTaskbarPercent,
      windowLabel: metrics.primaryTaskbarWindowLabel,
      tokenLabel: `${formatTokens(metrics.taskbarTokenCount)} ${metrics.taskbarTokenWindowLabel}`,
      planId: activePlan,
      planName: metrics.plan.name,
      statusLevel: metrics.primaryStatusLevel,
      widgetPosition,
      iconDataUrl,
      spinnerFrames,
    });
  }, [
    desktopMode,
    activePlan,
    metrics.plan.name,
    metrics.primaryStatusLevel,
    metrics.primaryTaskbarPercent,
    metrics.primaryTaskbarWindowLabel,
    metrics.taskbarTokenCount,
    metrics.taskbarTokenWindowLabel,
    widgetPosition,
  ]);

  // Listen for native Windows 11 tray / widget context-menu commands
  useEffect(() => {
    const api = window.claudeWidgetDesktop;
    if (!api) return;

    return api.onCommand(({ command, payload }) => {
      if (
        command === 'set-plan' &&
        (payload === 'pro' || payload === 'max_5x' || payload === 'max_20x')
      ) {
        setActivePlan(payload as PlanId);
      } else if (command === 'manual-sync') {
        manualSync();
      } else if (
        command === 'set-widget-position' &&
        (payload === 'left' || payload === 'right')
      ) {
        setWidgetPosition(payload);
      } else if (command === 'account-connected' && payload && typeof payload === 'object') {
        applyAccountUsageResult(payload as ClaudeAccountUsageResult, true);
      } else if (command === 'open-about') {
        setOpenAboutKey((k) => k + 1);
      }
    });
  }, [applyAccountUsageResult, manualSync, setActivePlan, setWidgetPosition]);

  // Native Electron Mode 0: Transparent Docked Windows 11 Taskbar Widget (blends with OS taskbar)
  if (desktopMode === 'widget') {
    return (
      <div
        data-theme={theme}
        onContextMenu={(e) => {
          e.preventDefault();
          window.claudeWidgetDesktop?.showWidgetContextMenu();
        }}
        className="flex h-screen w-screen items-center justify-center overflow-hidden bg-transparent select-none"
        style={{ fontFamily: 'var(--cw-font-ui)' }}
      >
        <div className="flex h-[40px] w-full items-center justify-center bg-transparent">
          <TaskbarWidget
            metrics={metrics}
            isOpen={false}
            isSyncing={isSyncing}
            refreshPulseKey={refreshPulseKey}
            transparentTaskbar
            onToggle={() => window.claudeWidgetDesktop?.toggleFlyout()}
          />
        </div>
      </div>
    );
  }

  // Native Electron Mode 1: Standalone Frameless Tray Flyout Tile
  if (desktopMode === 'tray') {
    return (
      <div
        data-theme={theme}
        className="h-screen w-screen overflow-hidden bg-transparent p-1.5 text-[var(--cw-text)]"
        style={{ fontFamily: 'var(--cw-font-ui)' }}
      >
        <UsageFlyoutTile
          standalone
          metrics={metrics}
          now={now}
          theme={theme}
          widgetPosition={widgetPosition}
          syncIntervalMinutes={syncIntervalMinutes}
          lastSyncedAt={lastSyncedAt}
          isSyncing={isSyncing}
          cooldownRemainingSec={cooldownRemainingSec}
          nextAutoSyncAt={nextAutoSyncAt}
          calibration={calibration}
          liveAccountUsage={liveAccountUsage}
          accountSyncStatus={accountSyncStatus}
          isConnectingAccount={isConnectingAccount}
          dataSource={dataSource}
          onSelectPlan={setActivePlan}
          onSelectTheme={setTheme}
          onSetCalibration={setCalibration}
          onClearCalibration={clearCalibration}
          onConnectAccount={connectClaudeAccount}
          onDisconnectAccount={disconnectClaudeAccount}
          onQuickLog={(m, s) => quickLog(m, s, 'standard')}
          onManualSync={manualSync}
          onChangeSyncInterval={setSyncIntervalMinutes}
          onOpenLogger={() => window.claudeWidgetDesktop?.openLogger()}
          onClose={() => window.claudeWidgetDesktop?.hideFlyout()}
          openAboutKey={openAboutKey}
          onContentHeightChange={reportFlyoutHeight}
        />
      </div>
    );
  }

  // Native Electron Mode 2: Standalone Usage Logger Window
  if (desktopMode === 'logger') {
    return (
      <div
        data-theme={theme}
        className="h-screen w-screen overflow-hidden bg-[var(--cw-canvas)] text-[var(--cw-text)]"
        style={{ fontFamily: 'var(--cw-font-ui)' }}
      >
        <UsageLoggerWindow
          standalone
          activePlan={activePlan}
          theme={theme}
          metrics={metrics}
          sessions={sessions}
          widgetPosition={widgetPosition}
          syncIntervalMinutes={syncIntervalMinutes}
          calibration={calibration}
          liveAccountUsage={liveAccountUsage}
          accountSyncStatus={accountSyncStatus}
          isConnectingAccount={isConnectingAccount}
          dataSource={dataSource}
          isFlyoutOpen={false}
          isMaximized={true}
          onSelectPlan={setActivePlan}
          onSelectTheme={setTheme}
          onSetWidgetPosition={setWidgetPosition}
          onChangeSyncInterval={setSyncIntervalMinutes}
          onSetCalibration={setCalibration}
          onClearCalibration={clearCalibration}
          onConnectAccount={connectClaudeAccount}
          onDisconnectAccount={disconnectClaudeAccount}
          onSyncLocalLogs={() => void syncLocalLogs(false)}
          onLogSession={logSession}
          onDeleteSession={deleteSession}
          onClearAll={clearAllSessions}
          onResetFiveHour={resetFiveHourWindow}
          alertSettings={alertSettings}
          now={now}
          onSetAlertSettings={setAlertSettings}
          onTestNotification={sendTestNotification}
          onApplyScenario={applyScenario}
          onMinimize={() => window.claudeWidgetDesktop?.windowAction('minimize')}
          onToggleMaximize={() => window.claudeWidgetDesktop?.windowAction('maximize')}
          onClose={() => window.claudeWidgetDesktop?.windowAction('close')}
        />
      </div>
    );
  }

  const handleDesktopBackdropClick = () => {
    if (isStartOpen) setIsStartOpen(false);
  };

  return (
    <div
      data-theme={theme}
      className="relative h-screen w-screen overflow-hidden bg-[var(--cw-canvas)] text-[var(--cw-text)]"
      style={{ fontFamily: 'var(--cw-font-ui)' }}
    >
      {/* Windows 11 Wallpaper Layer with Theme-Aware Tint & Fallback */}
      <div
        className="pointer-events-none fixed inset-0 z-0 transition-all duration-300"
        style={{ background: 'var(--cw-wallpaper-bg)' }}
      >
        {!wallpaperFailed && (
          <img
            src={WALLPAPER_URL}
            alt="Windows 11 desktop background"
            referrerPolicy="no-referrer"
            onError={() => setWallpaperFailed(true)}
            className="h-full w-full object-cover transition-all duration-300"
            style={{
              opacity: 'var(--cw-wallpaper-opacity)',
              filter: 'var(--cw-wallpaper-filter)',
            }}
          />
        )}
        <div
          className="absolute inset-0 transition-all duration-300"
          style={{ background: 'var(--cw-wallpaper-scrim)' }}
        />
      </div>

      {/* Desktop Canvas Layer */}
      <main
        onClick={handleDesktopBackdropClick}
        className="relative z-10 h-[calc(100vh-48px)] w-full p-5"
      >
        {/* Minimal Desktop Shortcut Icons (top-left) */}
        <div className="flex flex-col items-start gap-3">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIsLoggerOpen(true);
            }}
            style={{ borderRadius: 'var(--cw-radius-control)' }}
            className="group flex w-[84px] flex-col items-center gap-1.5 p-2 text-center transition-colors hover:bg-[var(--cw-hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cw-accent)]"
          >
            <div
              className="flex h-11 w-11 items-center justify-center border border-[var(--cw-border)] bg-[var(--cw-shortcut-bg)] shadow-md"
              style={{
                borderRadius: 'var(--cw-radius-window)',
                color: 'var(--cw-accent-soft)',
              }}
            >
              <ClaudeMark className="h-6 w-6" />
            </div>
            <span
              className="text-[11.5px] font-medium leading-tight"
              style={{
                color: 'var(--cw-desktop-label)',
                textShadow: 'var(--cw-desktop-shadow)',
              }}
            >
              Usage Widget
            </span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setIsFlyoutOpen((v) => !v);
            }}
            style={{ borderRadius: 'var(--cw-radius-control)' }}
            className="group flex w-[84px] flex-col items-center gap-1.5 p-2 text-center transition-colors hover:bg-[var(--cw-hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cw-accent)]"
          >
            <div
              className="flex h-11 w-11 items-center justify-center border border-[var(--cw-border)] bg-[var(--cw-shortcut-bg)] text-[var(--cw-text)] shadow-md"
              style={{ borderRadius: 'var(--cw-radius-window)' }}
            >
              <SlidersHorizontal className="h-5 w-5" />
            </div>
            <span
              className="text-[11.5px] font-medium leading-tight"
              style={{
                color: 'var(--cw-desktop-label)',
                textShadow: 'var(--cw-desktop-shadow)',
              }}
            >
              Toggle Tile
            </span>
          </button>
        </div>

        {/* Desktop App Window: Claude Usage Logger */}
        {isLoggerOpen && (
          <div onClick={(e) => e.stopPropagation()}>
            <UsageLoggerWindow
              activePlan={activePlan}
              theme={theme}
              metrics={metrics}
              sessions={sessions}
              widgetPosition={widgetPosition}
              syncIntervalMinutes={syncIntervalMinutes}
              calibration={calibration}
              liveAccountUsage={liveAccountUsage}
              accountSyncStatus={accountSyncStatus}
              isConnectingAccount={isConnectingAccount}
              dataSource={dataSource}
              isFlyoutOpen={isFlyoutOpen}
              isMaximized={isLoggerMaximized}
              onSelectPlan={setActivePlan}
              onSelectTheme={setTheme}
              onSetWidgetPosition={setWidgetPosition}
              onChangeSyncInterval={setSyncIntervalMinutes}
              onSetCalibration={setCalibration}
              onClearCalibration={clearCalibration}
              onConnectAccount={connectClaudeAccount}
              onDisconnectAccount={disconnectClaudeAccount}
              onSyncLocalLogs={() => void syncLocalLogs(false)}
              onLogSession={logSession}
              onDeleteSession={deleteSession}
              onClearAll={clearAllSessions}
              onResetFiveHour={resetFiveHourWindow}
              alertSettings={alertSettings}
              now={now}
              onSetAlertSettings={setAlertSettings}
              onTestNotification={sendTestNotification}
              onApplyScenario={applyScenario}
              onMinimize={() => setIsLoggerOpen(false)}
              onToggleMaximize={() => setIsLoggerMaximized((m) => !m)}
              onClose={() => {
                setIsLoggerOpen(false);
                setIsLoggerMaximized(false);
              }}
            />
          </div>
        )}
      </main>

      {/* Subtle Toast Confirmation (top-right, non-blocking) */}
      {lastToast && (
        <div
          role="status"
          aria-live="polite"
          style={{
            borderRadius: 'var(--cw-radius-control)',
            boxShadow: 'var(--cw-shadow-elevated)',
          }}
          className="win11-acrylic fixed right-5 top-5 z-50 flex items-center gap-2 border border-[var(--cw-border)] px-3.5 py-2 text-[12px] font-medium text-[var(--cw-text)]"
        >
          <Check
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: 'var(--cw-nominal-icon)' }}
          />
          <span>{lastToast}</span>
        </div>
      )}

      {/* Windows 11 Start Quick-Menu Popover */}
      {isStartOpen && (
        <div
          role="dialog"
          aria-label="Windows 11 Start quick menu"
          style={{
            borderRadius: 'var(--cw-radius-tile)',
            boxShadow: 'var(--cw-shadow-elevated)',
          }}
          className="win11-acrylic fixed bottom-[58px] left-1/2 z-40 w-[356px] max-w-[calc(100vw-24px)] -translate-x-1/2 border border-[var(--cw-border)] p-4 text-[var(--cw-text)]"
        >
          <div className="flex items-center justify-between">
            <span
              className="text-[13px] font-semibold text-[var(--cw-text)]"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Claude Widget Shortcuts
            </span>
            <span className="text-[11px] text-[var(--cw-text-muted)]">
              {THEMES[theme].name}
            </span>
          </div>

          <div className="mt-3 space-y-1">
            {PLAN_ORDER.map((id) => {
              const p = PLANS[id];
              const active = id === activePlan;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setActivePlan(id);
                    setIsStartOpen(false);
                    setIsFlyoutOpen(true);
                  }}
                  style={{ borderRadius: 'var(--cw-radius-control)' }}
                  className={`flex w-full items-center justify-between px-3 py-2 text-left text-[12.5px] transition-colors ${
                    active
                      ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)]'
                      : 'text-[var(--cw-text-secondary)] hover:bg-[var(--cw-hover-bg)] hover:text-[var(--cw-text)]'
                  }`}
                >
                  <div>
                    <div className="font-medium">{p.name}</div>
                    <div className="text-[11px] text-[var(--cw-text-muted)]">
                      {p.capacitySummary}
                    </div>
                  </div>
                  <span className="font-mono text-[11.5px] text-[var(--cw-text-muted)]">
                    {p.priceLabel}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Quick Theme Switcher Row */}
          <div className="mt-3 border-t border-[var(--cw-border-subtle)] pt-3">
            <div className="text-[11px] font-medium text-[var(--cw-text-muted)]">
              Quick Theme Switch
            </div>
            <div className="mt-1.5 grid grid-cols-4 gap-1">
              {THEME_ORDER.map((id) => {
                const t = THEMES[id];
                const selected = id === theme;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTheme(id)}
                    style={{ borderRadius: 'var(--cw-radius-control)' }}
                    className={`flex flex-col items-center gap-1 border py-1.5 text-[10.5px] font-medium transition-colors ${
                      selected
                        ? 'border-[var(--cw-accent)] bg-[var(--cw-active-bg)] text-[var(--cw-text)]'
                        : 'border-[var(--cw-border-subtle)] bg-[var(--cw-well-bg)] text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="h-3.5 w-3.5 rounded-full border border-black/20"
                      style={{
                        background: `linear-gradient(135deg, ${t.swatchSurface} 50%, ${t.swatchAccent} 50%)`,
                      }}
                    />
                    <span>{t.shortName}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-[var(--cw-border-subtle)] pt-3 text-[11.5px] text-[var(--cw-text-muted)]">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck
                className="h-3.5 w-3.5"
                style={{ color: 'var(--cw-nominal-icon)' }}
              />
              Rate-limit safe sync
            </span>
            <button
              type="button"
              onClick={() => {
                setIsLoggerOpen(true);
                setIsStartOpen(false);
              }}
              style={{ color: 'var(--cw-accent-soft)' }}
              className="inline-flex items-center gap-1 font-medium hover:opacity-80"
            >
              <Layers className="h-3.5 w-3.5" />
              Open Logger
            </button>
          </div>
        </div>
      )}

      {/* Expanded Windows 11 Fluent Flyout Tile */}
      {isFlyoutOpen && (
        <UsageFlyoutTile
          metrics={metrics}
          now={now}
          theme={theme}
          widgetPosition={widgetPosition}
          syncIntervalMinutes={syncIntervalMinutes}
          lastSyncedAt={lastSyncedAt}
          isSyncing={isSyncing}
          cooldownRemainingSec={cooldownRemainingSec}
          nextAutoSyncAt={nextAutoSyncAt}
          calibration={calibration}
          liveAccountUsage={liveAccountUsage}
          accountSyncStatus={accountSyncStatus}
          isConnectingAccount={isConnectingAccount}
          dataSource={dataSource}
          onSelectPlan={setActivePlan}
          onSelectTheme={setTheme}
          onSetCalibration={setCalibration}
          onClearCalibration={clearCalibration}
          onConnectAccount={connectClaudeAccount}
          onDisconnectAccount={disconnectClaudeAccount}
          onQuickLog={(m, s) => quickLog(m, s, 'standard')}
          onManualSync={manualSync}
          onChangeSyncInterval={setSyncIntervalMinutes}
          onOpenLogger={() => setIsLoggerOpen(true)}
          onClose={() => setIsFlyoutOpen(false)}
        />
      )}

      {/* Windows 11 Taskbar */}
      <WindowsTaskbar
        metrics={metrics}
        now={now}
        widgetPosition={widgetPosition}
        isFlyoutOpen={isFlyoutOpen}
        isLoggerOpen={isLoggerOpen}
        isStartOpen={isStartOpen}
        isSyncing={isSyncing}
        refreshPulseKey={refreshPulseKey}
        onToggleFlyout={() => {
          setIsStartOpen(false);
          setIsFlyoutOpen((v) => !v);
        }}
        onToggleLogger={() => setIsLoggerOpen((v) => !v)}
        onToggleStart={() => {
          setIsFlyoutOpen(false);
          setIsStartOpen((v) => !v);
        }}
        onQuickLogCode={() => {
          quickLog('sonnet', 'code', 'standard');
          setIsFlyoutOpen(true);
        }}
        onOpenFilesHint={() => setIsLoggerOpen(true)}
        onSelectPlan={setActivePlan}
      />
    </div>
  );
}
