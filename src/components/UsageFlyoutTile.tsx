import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Clock,
  Link2,
  Lock,
  LogOut,
  Maximize2,
  Minimize2,
  Palette,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
} from 'lucide-react';
import {
  formatCountdown,
  formatLocalClock,
  formatPercent,
  formatResetSchedule,
  formatTokens,
  PLAN_ORDER,
  PLANS,
  THEME_ORDER,
  THEMES,
} from '../data/plans';
import { getMostUsedModel, modelLabel } from '../lib/models';
import { SyncIntervalMinutes } from '../hooks/useClaudeUsage';
import {
  ClaudeModel,
  ClaudeSurface,
  DataSource,
  DerivedUsageMetrics,
  LiveAccountUsage,
  PlanId,
  StatusLevel,
  ThemeId,
  UsageCalibration,
} from '../types/claude';
import { ClaudeCodeSpinner } from './ClaudeMark';
import { ExtraLimitRows, PaceMarker, PaceText } from './UsageExtras';
import { PublisherCredit } from './PublisherLink';
import { formatAgo, type AccountSyncStatus } from '../lib/accountStatus';

interface UsageFlyoutTileProps {
  metrics: DerivedUsageMetrics;
  now: number;
  theme: ThemeId;
  widgetPosition: 'left' | 'right';
  syncIntervalMinutes: SyncIntervalMinutes;
  lastSyncedAt: number;
  isSyncing: boolean;
  cooldownRemainingSec: number;
  nextAutoSyncAt: number | null;
  calibration: UsageCalibration | null;
  liveAccountUsage: LiveAccountUsage | null;
  accountSyncStatus: AccountSyncStatus;
  isConnectingAccount: boolean;
  dataSource: DataSource;
  onSelectPlan: (planId: PlanId) => void;
  onSelectTheme: (themeId: ThemeId) => void;
  onSetCalibration: (weeklyPercent: number | null, fiveHourPercent: number | null) => void;
  onClearCalibration: () => void;
  onConnectAccount: () => void;
  onDisconnectAccount: () => void;
  onQuickLog: (model: ClaudeModel, surface: ClaudeSurface) => void;
  onManualSync: () => void;
  onChangeSyncInterval: (minutes: SyncIntervalMinutes) => void;
  onOpenLogger: () => void;
  onClose: () => void;
  openAboutKey?: number;
  standalone?: boolean;
  /** Called with the tile content's natural height in CSS pixels (standalone only). */
  onContentHeightChange?: (height: number) => void;
}

type BreakdownTab = 'model' | 'surface' | 'daily';

const COMPACT_STORAGE_KEY = 'win11_claude_usage_flyout_compact_v1';

function getBarColorVar(level: StatusLevel): string {
  if (level === 'critical') return 'var(--cw-critical)';
  if (level === 'warning') return 'var(--cw-warning)';
  return 'var(--cw-accent)';
}

function StatusCaption({ level, label }: { level: StatusLevel; label: string }) {
  if (level === 'critical') {
    return (
      <span
        className="inline-flex items-center gap-1 text-[11.5px] font-medium whitespace-nowrap"
        style={{ color: 'var(--cw-critical)' }}
      >
        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
        {label}
      </span>
    );
  }
  if (level === 'warning') {
    return (
      <span
        className="inline-flex items-center gap-1 text-[11.5px] font-medium whitespace-nowrap"
        style={{ color: 'var(--cw-warning)' }}
      >
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
        {label}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--cw-text-muted)] whitespace-nowrap">
      <CheckCircle2
        className="h-3.5 w-3.5 shrink-0"
        style={{ color: 'var(--cw-nominal-icon)' }}
      />
      {label}
    </span>
  );
}

const ACCOUNT_BADGE: Record<AccountSyncStatus, { label: string; color: string }> = {
  live: { label: 'Authorized', color: 'var(--cw-nominal-icon)' },
  stale: { label: 'Not updating', color: 'var(--cw-warning)' },
  'signed-out': { label: 'Signed out', color: 'var(--cw-warning)' },
  'not-linked': { label: 'Not linked', color: 'var(--cw-text-muted)' },
};

function formatSyncAgo(now: number, lastSyncedAt: number): string {
  const sec = Math.max(0, Math.floor((now - lastSyncedAt) / 1000));
  if (sec < 10) return 'Just synced';
  if (sec < 60) return `Synced ${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `Synced ${min}m ago`;
  const hr = Math.floor(min / 60);
  return `Synced ${hr}h ago`;
}

export const UsageFlyoutTile: React.FC<UsageFlyoutTileProps> = ({
  metrics,
  now,
  theme,
  widgetPosition,
  syncIntervalMinutes,
  lastSyncedAt,
  isSyncing,
  cooldownRemainingSec,
  nextAutoSyncAt,
  calibration,
  liveAccountUsage,
  accountSyncStatus,
  isConnectingAccount,
  dataSource,
  onSelectPlan,
  onSelectTheme,
  onSetCalibration,
  onClearCalibration,
  onConnectAccount,
  onDisconnectAccount,
  onQuickLog,
  onManualSync,
  onChangeSyncInterval,
  onOpenLogger,
  onClose,
  openAboutKey = 0,
  standalone = false,
  onContentHeightChange,
}) => {
  const { plan } = metrics;
  const [tokenScope, setTokenScope] = useState<'5h' | 'daily' | 'weekly'>('5h');
  const [breakdownTab, setBreakdownTab] = useState<BreakdownTab>('model');
  const [hoveredDayKey, setHoveredDayKey] = useState<string | null>(null);
  const mostUsedModel = getMostUsedModel(metrics.modelBreakdown);
  const [compact, setCompact] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(COMPACT_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const toggleCompact = () => {
    setCompact((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(COMPACT_STORAGE_KEY, next ? '1' : '0');
      } catch {
        /* storage unavailable: keep the choice for this session only */
      }
      return next;
    });
  };
  // Reports the natural height of everything in the tile so the desktop flyout
  // window can be sized to fit it instead of scrolling.
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = contentRef.current;
    if (!el || !onContentHeightChange || typeof ResizeObserver === 'undefined') return;
    const report = () => onContentHeightChange(Math.ceil(el.getBoundingClientRect().height));
    const observer = new ResizeObserver(report);
    observer.observe(el);
    report();
    return () => observer.disconnect();
  }, [onContentHeightChange]);
  const [activeDrawer, setActiveDrawer] = useState<
    'none' | 'sync' | 'theme' | 'calibrate' | 'about'
  >('none');

  useEffect(() => {
    if (openAboutKey > 0) {
      setActiveDrawer('about');
    }
  }, [openAboutKey]);
  const [calWeeklyInput, setCalWeeklyInput] = useState<string>('');
  const [calFiveHourInput, setCalFiveHourInput] = useState<string>('');

  const openCalibrateDrawer = () => {
    setActiveDrawer((prev) => {
      if (prev === 'calibrate') return 'none';
      setCalWeeklyInput(String(Math.round(metrics.weeklyPercent)));
      setCalFiveHourInput(
        plan.hasFiveHourGate && metrics.fiveHourPercent !== null
          ? String(Math.round(metrics.fiveHourPercent))
          : ''
      );
      return 'calibrate';
    });
  };

  const handleApplyCalibration = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedWeekly =
      calWeeklyInput.trim() === '' ? null : Number.parseFloat(calWeeklyInput);
    const parsedFiveHour =
      !plan.hasFiveHourGate || calFiveHourInput.trim() === ''
        ? null
        : Number.parseFloat(calFiveHourInput);
    onSetCalibration(parsedWeekly, parsedFiveHour);
    setActiveDrawer('none');
  };

  // Align active token scope when switching between 5h-gated plans (Pro/Max 5x) and Ultra (Daily/Weekly only)
  useEffect(() => {
    if (!plan.hasFiveHourGate && tokenScope === '5h') {
      setTokenScope('daily');
    } else if (plan.hasFiveHourGate && tokenScope === 'daily') {
      setTokenScope('5h');
    }
  }, [plan.hasFiveHourGate, tokenScope]);

  // Escape key closes the flyout tile
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const activeTokens =
    plan.hasFiveHourGate && tokenScope === '5h' && metrics.fiveHourTokens
      ? metrics.fiveHourTokens
      : !plan.hasFiveHourGate && tokenScope === 'daily'
        ? metrics.todayTokens
        : metrics.weeklyTokens;

  const totalTokenDenominator = Math.max(1, activeTokens.totalTokens);
  const cacheReadShare = (activeTokens.cacheReadTokens / totalTokenDenominator) * 100;
  const cacheWriteShare = (activeTokens.cacheWriteTokens / totalTokenDenominator) * 100;
  const inputShare = (activeTokens.inputTokens / totalTokenDenominator) * 100;
  const outputShare = (activeTokens.outputTokens / totalTokenDenominator) * 100;

  const maxDailyPercent = Math.max(
    1,
    ...metrics.dailyHistory.map((d) => d.weeklyQuotaPercent)
  );
  const hoveredDay =
    metrics.dailyHistory.find((d) => d.dateKey === hoveredDayKey) ??
    metrics.dailyHistory[metrics.dailyHistory.length - 1];

  const fiveHourRemainingMs =
    metrics.fiveHourResetAt !== null ? Math.max(0, metrics.fiveHourResetAt - now) : 0;

  const nextSyncInMin =
    nextAutoSyncAt !== null ? Math.max(1, Math.ceil((nextAutoSyncAt - now) / 60_000)) : null;

  const positionClass = widgetPosition === 'right' ? 'right-3' : 'left-3';
  const containerClass = standalone
    ? 'win11-acrylic relative h-full w-full overflow-y-auto border border-[var(--cw-border)] text-[var(--cw-text)]'
    : `win11-acrylic fixed bottom-[58px] ${positionClass} z-40 w-[412px] max-w-[calc(100vw-24px)] max-h-[calc(100vh-80px)] overflow-y-auto border border-[var(--cw-border)] text-[var(--cw-text)] transition-all duration-150 ease-out`;

  return (
    <div
      role="dialog"
      aria-label="Claude usage details tile"
      style={{
        borderRadius: 'var(--cw-radius-tile)',
        boxShadow: standalone
          ? 'inset 0 1px 0 var(--cw-inset-highlight)'
          : 'var(--cw-shadow-elevated), inset 0 1px 0 var(--cw-inset-highlight)',
      }}
      className={containerClass}
    >
      <div ref={contentRef}>
      {/* Section 1: Plan Header, Actions & Inline Plan Switcher */}
      <div className="px-5 pt-4 pb-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="flex h-8 w-8 shrink-0 items-center justify-center"
              style={{
                borderRadius: 'var(--cw-radius-control)',
                backgroundColor: 'var(--cw-accent-tint)',
                color: 'var(--cw-accent-soft)',
              }}
            >
              <ClaudeCodeSpinner active={isSyncing} className="h-[18px] w-[18px]" />
            </div>
            <div className="min-w-0">
              <h2
                className="truncate text-[15px] font-semibold tracking-tight text-[var(--cw-text)]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {plan.name}
              </h2>
              <p className="mt-0.5 truncate text-[12px] text-[var(--cw-text-muted)]">
                {plan.priceLabel}
                <span className="mx-1.5" aria-hidden="true">
                  ·
                </span>
                {plan.capacitySummary}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={toggleCompact}
              title={compact ? 'Full view' : 'Mini view'}
              aria-label={compact ? 'Switch to full view' : 'Switch to mini view'}
              aria-pressed={compact}
              style={{ borderRadius: 'var(--cw-radius-control)' }}
              className="flex h-8 w-8 items-center justify-center text-[var(--cw-text-muted)] transition-colors duration-150 hover:bg-[var(--cw-hover-bg)] hover:text-[var(--cw-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cw-accent)]"
            >
              {compact ? <Maximize2 className="h-4 w-4" /> : <Minimize2 className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={onManualSync}
              disabled={isSyncing}
              title={
                cooldownRemainingSec > 0
                  ? `Rate-limit cooldown: ${cooldownRemainingSec}s`
                  : 'Refresh cached usage snapshot'
              }
              style={{ borderRadius: 'var(--cw-radius-control)' }}
              className={`flex h-8 items-center gap-1.5 px-2 text-[11.5px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cw-accent)] ${
                cooldownRemainingSec > 0
                  ? 'text-[var(--cw-text-faint)] hover:bg-[var(--cw-hover-bg)]'
                  : 'text-[var(--cw-text-secondary)] hover:bg-[var(--cw-hover-bg)] hover:text-[var(--cw-text)]'
              }`}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`}
                style={isSyncing ? { color: 'var(--cw-accent-soft)' } : undefined}
              />
              {cooldownRemainingSec > 0 ? (
                <span className="font-mono tabular-nums">{cooldownRemainingSec}s</span>
              ) : null}
            </button>

            <button
              type="button"
              onClick={openCalibrateDrawer}
              title={
                liveAccountUsage
                  ? `Connected to ${liveAccountUsage.accountLabel} · Account & calibration`
                  : 'Connect Claude account or calibrate %'
              }
              aria-expanded={activeDrawer === 'calibrate'}
              style={{ borderRadius: 'var(--cw-radius-control)' }}
              className={`flex h-8 w-8 items-center justify-center transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cw-accent)] ${
                activeDrawer === 'calibrate'
                  ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)]'
                  : 'text-[var(--cw-text-muted)] hover:bg-[var(--cw-hover-bg)] hover:text-[var(--cw-text)]'
              }`}
            >
              {liveAccountUsage ? (
                <UserCheck
                  className="h-4 w-4"
                  style={
                    activeDrawer !== 'calibrate'
                      ? { color: 'var(--cw-nominal-icon)' }
                      : undefined
                  }
                />
              ) : (
                <SlidersHorizontal
                  className="h-4 w-4"
                  style={
                    calibration !== null && activeDrawer !== 'calibrate'
                      ? { color: 'var(--cw-accent-soft)' }
                      : undefined
                  }
                />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveDrawer((d) => (d === 'theme' ? 'none' : 'theme'))}
              title="Switch widget theme"
              aria-expanded={activeDrawer === 'theme'}
              style={{ borderRadius: 'var(--cw-radius-control)' }}
              className={`flex h-8 w-8 items-center justify-center transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cw-accent)] ${
                activeDrawer === 'theme'
                  ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)]'
                  : 'text-[var(--cw-text-muted)] hover:bg-[var(--cw-hover-bg)] hover:text-[var(--cw-text)]'
              }`}
            >
              <Palette className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => setActiveDrawer((d) => (d === 'sync' ? 'none' : 'sync'))}
              title="Rate-limit safe sync settings"
              aria-expanded={activeDrawer === 'sync'}
              style={{ borderRadius: 'var(--cw-radius-control)' }}
              className={`flex h-8 w-8 items-center justify-center transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cw-accent)] ${
                activeDrawer === 'sync'
                  ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)]'
                  : 'text-[var(--cw-text-muted)] hover:bg-[var(--cw-hover-bg)] hover:text-[var(--cw-text)]'
              }`}
            >
              <ShieldCheck className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Inline Plan Switcher (Pro / Max 5x / Max 20x) */}
        {!compact && (
        <div
          className="mt-3.5 grid grid-cols-3 gap-1 bg-[var(--cw-well-bg)] p-1"
          style={{ borderRadius: 'var(--cw-radius-control)' }}
        >
          {PLAN_ORDER.map((id) => {
            const p = PLANS[id];
            const active = id === plan.id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectPlan(id)}
                style={{ borderRadius: 'calc(var(--cw-radius-control) - 1px)' }}
                className={`px-2.5 py-1.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cw-accent)] ${
                  active
                    ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)] shadow-sm'
                    : 'text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                }`}
              >
                {p.shortName}
              </button>
            );
          })}
        </div>
        )}

        {/* Local Claude Account Sync & Manual GUI % Calibration Drawer */}
        {activeDrawer === 'calibrate' && (
          <div className="mt-3 border-t border-[var(--cw-border-subtle)] pt-3 space-y-3">
            {/* Local Claude Account Authorization */}
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-[var(--cw-text-secondary)]">
                  Claude Account Sync (Local)
                </span>
                <span
                  className="text-[11px] font-medium"
                  style={{ color: ACCOUNT_BADGE[accountSyncStatus].color }}
                >
                  {ACCOUNT_BADGE[accountSyncStatus].label}
                </span>
              </div>

              {liveAccountUsage ? (
                <div className="mt-2 space-y-2">
                  <div className="text-[11px] text-[var(--cw-text-muted)]">
                    <span className="font-medium text-[var(--cw-text)]">
                      {liveAccountUsage.accountLabel}
                    </span>
                    <span className="mx-1.5">·</span>
                    <span>
                      {liveAccountUsage.method === 'claude-code-oauth'
                        ? 'Claude Code OAuth'
                        : 'Claude.ai session'}
                    </span>
                    {accountSyncStatus === 'stale' ? (
                      <span className="block mt-0.5" style={{ color: 'var(--cw-warning)' }}>
                        Can't reach Claude · showing last reading from{' '}
                        {formatAgo(now, liveAccountUsage.fetchedAt)}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onConnectAccount}
                      disabled={isConnectingAccount}
                      style={{ borderRadius: 'var(--cw-radius-control)' }}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 border border-[var(--cw-border-subtle)] bg-[var(--cw-hover-bg)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--cw-text-secondary)] transition-colors hover:bg-[var(--cw-hover-strong)] hover:text-[var(--cw-text)]"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      Re-authorize
                    </button>
                    <button
                      type="button"
                      onClick={onDisconnectAccount}
                      style={{ borderRadius: 'var(--cw-radius-control)' }}
                      className="inline-flex items-center justify-center gap-1 border border-[var(--cw-border-subtle)] bg-[var(--cw-hover-bg)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--cw-text-muted)] transition-colors hover:bg-red-500/15 hover:text-red-500"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Disconnect
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-2">
                  <button
                    type="button"
                    onClick={onConnectAccount}
                    disabled={isConnectingAccount}
                    style={{
                      borderRadius: 'var(--cw-radius-control)',
                      backgroundColor: 'var(--cw-accent)',
                      color: 'var(--cw-accent-fg)',
                    }}
                    className="flex w-full items-center justify-center gap-1.5 px-3 py-1.5 text-[11.5px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-60"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    {isConnectingAccount ? 'Waiting for Claude sign-in...' : 'Connect Claude Account'}
                  </button>
                  {accountSyncStatus === 'signed-out' ? (
                    <p
                      className="mb-1.5 text-[10.5px] leading-relaxed"
                      style={{ color: 'var(--cw-warning)' }}
                    >
                      Your Claude sign-in has ended, so live account usage has stopped. Reconnect to resume.
                    </p>
                  ) : null}
                  <p className="mt-1.5 text-[10.5px] text-[var(--cw-text-muted)] leading-relaxed">
                    Signs into claude.ai directly on your Windows PC (or reads your local Claude Code OAuth login). Credentials never leave your device.
                  </p>
                </div>
              )}
              {isConnectingAccount ? (
                <p className="mt-2 text-[10.5px] leading-relaxed text-[var(--cw-text-secondary)]">
                  Signing in by email? Copy the link in the email without opening it, then paste it into the
                  box at the top of the sign-in window.
                </p>
              ) : null}
            </div>

            {/* Manual GUI % Fallback Calibration */}
            <form
              onSubmit={handleApplyCalibration}
              className="border-t border-[var(--cw-border-subtle)] pt-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-[var(--cw-text-secondary)]">
                  Manual % Calibration
                </span>
                <span className="text-[11px] text-[var(--cw-text-muted)]">
                  {calibration !== null ? 'Override active' : 'Optional fallback'}
                </span>
              </div>

              <div
                className={`mt-2 grid gap-2 ${plan.hasFiveHourGate ? 'grid-cols-2' : 'grid-cols-1'}`}
              >
                {plan.hasFiveHourGate && (
                  <div>
                    <label className="block text-[10.5px] text-[var(--cw-text-muted)]">
                      5-Hour Session %
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      value={calFiveHourInput}
                      onChange={(e) => setCalFiveHourInput(e.target.value)}
                      placeholder="e.g. 4"
                      style={{ borderRadius: 'var(--cw-radius-control)' }}
                      className="mt-1 w-full border border-[var(--cw-border)] bg-[var(--cw-input-bg)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--cw-text)] tabular-nums focus:border-[var(--cw-accent)] focus:outline-none"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[10.5px] text-[var(--cw-text-muted)]">
                    Weekly Allowance %
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={calWeeklyInput}
                    onChange={(e) => setCalWeeklyInput(e.target.value)}
                    placeholder="e.g. 4"
                    style={{ borderRadius: 'var(--cw-radius-control)' }}
                    className="mt-1 w-full border border-[var(--cw-border)] bg-[var(--cw-input-bg)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--cw-text)] tabular-nums focus:border-[var(--cw-accent)] focus:outline-none"
                  />
                </div>
              </div>

              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="submit"
                  style={{ borderRadius: 'var(--cw-radius-control)' }}
                  className="flex-1 border border-[var(--cw-border)] bg-[var(--cw-active-bg)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--cw-text)] transition-colors hover:bg-[var(--cw-hover-strong)]"
                >
                  Match Claude GUI %
                </button>
                {calibration !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      onClearCalibration();
                      setActiveDrawer('none');
                    }}
                    style={{ borderRadius: 'var(--cw-radius-control)' }}
                    className="border border-[var(--cw-border-subtle)] bg-[var(--cw-hover-bg)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--cw-text-secondary)] transition-colors hover:bg-[var(--cw-hover-strong)] hover:text-[var(--cw-text)]"
                  >
                    Reset
                  </button>
                )}
              </div>
            </form>
          </div>
        )}

        {/* Theme Selector Drawer (Default + 3 Alternative CSS Themes) */}
        {activeDrawer === 'theme' && (
          <div className="mt-3 border-t border-[var(--cw-border-subtle)] pt-3">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] font-medium text-[var(--cw-text-secondary)]">
                Appearance Theme
              </span>
              <span className="text-[11px] text-[var(--cw-text-muted)]">
                {THEMES[theme].name}
              </span>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              {THEME_ORDER.map((id) => {
                const t = THEMES[id];
                const selected = id === theme;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onSelectTheme(id)}
                    style={{ borderRadius: 'var(--cw-radius-control)' }}
                    className={`flex items-center justify-between gap-2 border px-2.5 py-2 text-left transition-colors ${
                      selected
                        ? 'border-[var(--cw-accent)] bg-[var(--cw-active-bg)] text-[var(--cw-text)]'
                        : 'border-[var(--cw-border-subtle)] bg-[var(--cw-well-bg)] text-[var(--cw-text-secondary)] hover:bg-[var(--cw-hover-bg)]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        aria-hidden="true"
                        className="flex h-4 w-4 shrink-0 overflow-hidden rounded-full border border-black/20"
                        style={{
                          background: `linear-gradient(135deg, ${t.swatchSurface} 50%, ${t.swatchAccent} 50%)`,
                        }}
                      />
                      <span className="truncate text-[11.5px] font-medium">{t.shortName}</span>
                    </div>
                    {selected && (
                      <Check
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: 'var(--cw-accent-soft)' }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Rate-Limit-Safe Sync Policy Drawer */}
        {activeDrawer === 'sync' && (
          <div className="mt-3 border-t border-[var(--cw-border-subtle)] pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-medium text-[var(--cw-text-secondary)]">
                Pull cadence (rate-limit safe)
              </span>
              <span className="text-[11px] text-[var(--cw-text-muted)]">60s refresh guard</span>
            </div>
            <div
              className="mt-2 grid grid-cols-4 gap-1 bg-[var(--cw-well-bg)] p-1"
              style={{ borderRadius: 'var(--cw-radius-control)' }}
            >
              {([0, 15, 30, 60] as SyncIntervalMinutes[]).map((mins) => {
                const selected = syncIntervalMinutes === mins;
                return (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => onChangeSyncInterval(mins)}
                    style={{ borderRadius: 'calc(var(--cw-radius-control) - 1px)' }}
                    className={`py-1 text-[11.5px] font-medium whitespace-nowrap transition-colors ${
                      selected
                        ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)] shadow-sm'
                        : 'text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                    }`}
                  >
                    {mins === 0 ? 'Manual' : `${mins}m`}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[11px] text-[var(--cw-text-muted)] leading-relaxed">
              Opening this tile reads the cached snapshot locally—zero requests are sent until the scheduled interval or manual refresh.
            </p>
          </div>
        )}

        {/* About & Privacy Statement Drawer */}
        {activeDrawer === 'about' && (
          <div className="mt-3 border-t border-[var(--cw-border-subtle)] pt-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--cw-text)]">
                <Lock
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: 'var(--cw-nominal-icon)' }}
                />
                About &amp; Privacy
              </span>
              <span className="font-mono text-[11px] text-[var(--cw-text-muted)] tabular-nums">
                v{__APP_VERSION__}
              </span>
            </div>

            <p className="text-[11px] text-[var(--cw-text-secondary)] leading-relaxed">
              Native Windows 11 taskbar widget for tracking Claude Pro, Max 5x, and Max 20x (Ultra) usage and prompt-cache telemetry.
            </p>

            <div className="border-t border-[var(--cw-border-subtle)] pt-2 space-y-1.5 text-[11px] text-[var(--cw-text-muted)] leading-relaxed">
              <p>
                <span className="font-medium text-[var(--cw-text)]">100% local to your PC:</span>{' '}
                No tracking, no analytics, no telemetry, and no data harvesting of any kind.
              </p>
              <p>
                <span className="font-medium text-[var(--cw-text)]">Zero third-party servers:</span>{' '}
                Your credentials, session cookies, and local{' '}
                <span className="font-mono text-[10.5px]">.claude</span> logs never leave your device. Authorized sync requests talk directly to Anthropic only. The installed app checks GitHub Releases for updates (no personal data sent); turn this off from the tray menu.
              </p>
            </div>

            <div className="border-t border-[var(--cw-border-subtle)] pt-2 text-[10.5px] text-[var(--cw-text-faint)] leading-relaxed">
              <PublisherCredit>Not affiliated with Anthropic.</PublisherCredit>
            </div>
          </div>
        )}
      </div>

      {/* Section 2: Plan-Aware Usage Quotas */}
      <div className="border-t border-[var(--cw-border-subtle)] px-5 py-3.5 space-y-3.5">
        {/* 5-Hour Rolling Session Window — STRICTLY HIDDEN on Max 20x (Ultra) */}
        {plan.hasFiveHourGate &&
          metrics.fiveHourPercent !== null &&
          metrics.fiveHourStatusLevel &&
          metrics.fiveHourStatusLabel && (
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[12.5px] font-medium text-[var(--cw-text-secondary)]">
                  5-Hour Session Window
                </span>
                <div className="flex items-baseline gap-2.5">
                  <StatusCaption
                    level={metrics.fiveHourStatusLevel}
                    label={metrics.fiveHourStatusLabel}
                  />
                  <span className="font-mono text-[20px] font-semibold leading-none text-[var(--cw-text)] tabular-nums">
                    {formatPercent(metrics.fiveHourPercent)}
                  </span>
                </div>
              </div>

              <div className="relative mt-2.5">
                <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--cw-track-bg)]">
                  <div
                    className="h-full origin-left transition-transform duration-300 ease-out"
                    style={{
                      transform: `scaleX(${Math.min(1, metrics.fiveHourPercent / 100)})`,
                      backgroundColor: getBarColorVar(metrics.fiveHourStatusLevel),
                    }}
                  />
                </div>
                <PaceMarker pace={metrics.fiveHourPace} />
              </div>

              <div className="mt-2 flex items-center justify-between text-[11.5px] text-[var(--cw-text-muted)]">
                <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                  <Clock className="h-3 w-3 text-[var(--cw-text-faint)]" />
                  {metrics.fiveHourResetAt !== null
                    ? `Resets in ${formatCountdown(fiveHourRemainingMs)} · ${formatLocalClock(metrics.fiveHourResetAt)}`
                    : 'Window idle · starts on first prompt'}
                </span>
                {metrics.fiveHourPace && metrics.fiveHourPace.state !== 'idle' ? (
                  <PaceText pace={metrics.fiveHourPace} now={now} />
                ) : (
                  <span className="tabular-nums">
                    {metrics.fiveHourSessionCount}{' '}
                    {metrics.fiveHourSessionCount === 1 ? 'session' : 'sessions'}
                  </span>
                )}
              </div>
            </div>
          )}

        {/* Weekly Allowance */}
        <div
          className={
            plan.hasFiveHourGate ? 'border-t border-[var(--cw-border-subtle)] pt-3.5' : ''
          }
        >
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <span className="text-[12.5px] font-medium text-[var(--cw-text-secondary)]">
                Weekly Allowance
              </span>
              {!plan.hasFiveHourGate && (
                <p className="mt-0.5 text-[11.5px] text-[var(--cw-text-muted)]">
                  No 5-hour session cap on Max 20x (Ultra)
                </p>
              )}
            </div>
            <div className="flex items-baseline gap-2.5">
              <StatusCaption
                level={metrics.weeklyStatusLevel}
                label={metrics.weeklyStatusLabel}
              />
              <span
                className={`font-mono font-semibold leading-none text-[var(--cw-text)] tabular-nums ${
                  plan.hasFiveHourGate ? 'text-[17px]' : 'text-[24px]'
                }`}
              >
                {formatPercent(metrics.weeklyPercent)}
              </span>
            </div>
          </div>

          <div className="relative mt-2.5">
            <div
              className={`w-full overflow-hidden rounded-full bg-[var(--cw-track-bg)] ${
                plan.hasFiveHourGate ? 'h-1.5' : 'h-2.5'
              }`}
            >
              <div
                className="h-full origin-left transition-transform duration-300 ease-out"
                style={{
                  transform: `scaleX(${Math.min(1, metrics.weeklyPercent / 100)})`,
                  backgroundColor: getBarColorVar(metrics.weeklyStatusLevel),
                }}
              />
            </div>
            <PaceMarker pace={metrics.weeklyPace} />
          </div>

          <div className="mt-2 flex items-center justify-between text-[11.5px] text-[var(--cw-text-muted)]">
            <span className="font-mono tabular-nums">
              Resets {formatResetSchedule(metrics.weeklyResetAt)}
            </span>
            {metrics.weeklyPace ? (
              <PaceText pace={metrics.weeklyPace} now={now} />
            ) : (
              <span className="tabular-nums">No usage yet</span>
            )}
          </div>
        </div>

        {(metrics.modelLimits.length > 0 || metrics.extraUsage) && (
          <div className="border-t border-[var(--cw-border-subtle)] pt-3">
            <ExtraLimitRows
              modelLimits={metrics.modelLimits}
              extraUsage={metrics.extraUsage}
              now={now}
            />
          </div>
        )}

        {compact && mostUsedModel && (
          <div
            className="flex items-baseline justify-between gap-2 border-t border-[var(--cw-border-subtle)] pt-3 text-[11.5px]"
            title="Largest share of the last 7 days of sessions, as in By Model (Claude Code logs and sessions you log yourself)"
          >
            <span className="text-[var(--cw-text-secondary)]">Most used, 7 days</span>
            <span className="font-mono text-[var(--cw-text)] tabular-nums whitespace-nowrap">
              {mostUsedModel.label} · {formatPercent(mostUsedModel.sharePercent)}
            </span>
          </div>
        )}
      </div>

      {!compact && (
      <>
      {/* Section 3: Token Usage & Cached Usage */}
      <div className="border-t border-[var(--cw-border-subtle)] px-5 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[12.5px] font-medium text-[var(--cw-text-secondary)]">
            Token &amp; Cached Usage
          </h3>
          {plan.hasFiveHourGate ? (
            <div
              className="flex items-center gap-0.5 bg-[var(--cw-well-bg)] p-0.5"
              style={{ borderRadius: 'var(--cw-radius-control)' }}
            >
              <button
                type="button"
                onClick={() => setTokenScope('5h')}
                style={{ borderRadius: 'calc(var(--cw-radius-control) - 2px)' }}
                className={`px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  tokenScope === '5h'
                    ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)] shadow-sm'
                    : 'text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                }`}
              >
                5h Window
              </button>
              <button
                type="button"
                onClick={() => setTokenScope('weekly')}
                style={{ borderRadius: 'calc(var(--cw-radius-control) - 2px)' }}
                className={`px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  tokenScope === 'weekly'
                    ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)] shadow-sm'
                    : 'text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                }`}
              >
                Weekly
              </button>
            </div>
          ) : (
            <div
              className="flex items-center gap-0.5 bg-[var(--cw-well-bg)] p-0.5"
              style={{ borderRadius: 'var(--cw-radius-control)' }}
            >
              <button
                type="button"
                onClick={() => setTokenScope('daily')}
                style={{ borderRadius: 'calc(var(--cw-radius-control) - 2px)' }}
                className={`px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  tokenScope === 'daily'
                    ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)] shadow-sm'
                    : 'text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                }`}
              >
                Daily
              </button>
              <button
                type="button"
                onClick={() => setTokenScope('weekly')}
                style={{ borderRadius: 'calc(var(--cw-radius-control) - 2px)' }}
                className={`px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  tokenScope === 'weekly'
                    ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)] shadow-sm'
                    : 'text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                }`}
              >
                Weekly
              </button>
            </div>
          )}
        </div>

        {/* Summary headline row */}
        <div className="mt-3 flex items-baseline justify-between gap-3">
          <div>
            <div className="font-mono text-[20px] font-semibold leading-none text-[var(--cw-text)] tabular-nums">
              {formatTokens(activeTokens.totalTokens)}
            </div>
            <div className="mt-1 text-[11px] text-[var(--cw-text-muted)]">
              Total tokens processed
            </div>
          </div>

          <div className="text-right">
            <div className="flex items-baseline justify-end gap-1.5">
              <span
                className="font-mono text-[16px] font-semibold leading-none tabular-nums"
                style={{ color: 'var(--cw-cache)' }}
              >
                {activeTokens.cacheHitRate.toFixed(1)}%
              </span>
              <span
                className="text-[11.5px] font-medium"
                style={{ color: 'var(--cw-cache-label)' }}
              >
                cache hit
              </span>
            </div>
            <div className="mt-1 text-[11px] text-[var(--cw-text-muted)] font-mono tabular-nums">
              {activeTokens.cacheReadTokens > 0
                ? `${formatTokens(
                    activeTokens.inputTokens +
                      activeTokens.outputTokens +
                      activeTokens.cacheWriteTokens
                  )} non-cached`
                : 'Prompt cache ready'}
            </div>
          </div>
        </div>

        {/* Segmented distribution bar */}
        <div
          className="mt-3 flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--cw-track-bg)]"
          aria-label="Token distribution between cached reads, cache writes, fresh input, and output"
        >
          <div
            className="h-full transition-all duration-300"
            style={{ width: `${cacheReadShare}%`, backgroundColor: 'var(--cw-cache)' }}
            title={`Cache Read: ${formatTokens(activeTokens.cacheReadTokens)}`}
          />
          <div
            className="h-full transition-all duration-300"
            style={{ width: `${cacheWriteShare}%`, backgroundColor: 'var(--cw-accent)' }}
            title={`Cache Write: ${formatTokens(activeTokens.cacheWriteTokens)}`}
          />
          <div
            className="h-full transition-all duration-300"
            style={{ width: `${inputShare}%`, backgroundColor: 'var(--cw-input-bar)' }}
            title={`Fresh Input: ${formatTokens(activeTokens.inputTokens)}`}
          />
          <div
            className="h-full transition-all duration-300"
            style={{ width: `${outputShare}%`, backgroundColor: 'var(--cw-output-bar)' }}
            title={`Output: ${formatTokens(activeTokens.outputTokens)}`}
          />
        </div>

        {/* 4-column unboxed tabular token metrics */}
        <div className="mt-3 grid grid-cols-4 gap-2">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--cw-text-muted)]">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: 'var(--cw-cache)' }}
                aria-hidden="true"
              />
              <span>Cache Rd</span>
            </div>
            <div className="mt-0.5 font-mono text-[12.5px] font-medium text-[var(--cw-text)] tabular-nums">
              {formatTokens(activeTokens.cacheReadTokens)}
            </div>
          </div>
          <div>
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--cw-text-muted)]">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: 'var(--cw-accent)' }}
                aria-hidden="true"
              />
              <span>Cache Wr</span>
            </div>
            <div className="mt-0.5 font-mono text-[12.5px] font-medium text-[var(--cw-text)] tabular-nums">
              {formatTokens(activeTokens.cacheWriteTokens)}
            </div>
          </div>
          <div>
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--cw-text-muted)]">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: 'var(--cw-input-bar)' }}
                aria-hidden="true"
              />
              <span>Input</span>
            </div>
            <div className="mt-0.5 font-mono text-[12.5px] font-medium text-[var(--cw-text)] tabular-nums">
              {formatTokens(activeTokens.inputTokens)}
            </div>
          </div>
          <div>
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--cw-text-muted)]">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: 'var(--cw-output-bar)' }}
                aria-hidden="true"
              />
              <span>Output</span>
            </div>
            <div className="mt-0.5 font-mono text-[12.5px] font-medium text-[var(--cw-text)] tabular-nums">
              {formatTokens(activeTokens.outputTokens)}
            </div>
          </div>
        </div>
      </div>

      {/* Section 4: Breakdown & 7-Day Activity */}
      <div className="border-t border-[var(--cw-border-subtle)] px-5 py-3.5">
        <div className="flex items-center justify-between gap-2">
          <div
            className="flex items-center gap-0.5 bg-[var(--cw-well-bg)] p-0.5"
            style={{ borderRadius: 'var(--cw-radius-control)' }}
          >
            {(
              [
                { id: 'model', label: 'By Model' },
                { id: 'surface', label: 'By Surface' },
                { id: 'daily', label: '7-Day Trend' },
              ] as { id: BreakdownTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setBreakdownTab(tab.id)}
                style={{ borderRadius: 'calc(var(--cw-radius-control) - 2px)' }}
                className={`px-2.5 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  breakdownTab === tab.id
                    ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)] shadow-sm'
                    : 'text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-[var(--cw-text-faint)] tabular-nums">
            {metrics.weeklySessionCount} sessions / 7d
          </span>
        </div>

        {breakdownTab === 'daily' ? (
          <div className="mt-3.5">
            <div className="flex items-baseline justify-between text-[11.5px] text-[var(--cw-text-secondary)]">
              <span>
                {hoveredDay.isToday ? 'Today' : hoveredDay.dayLabel}
                <span className="mx-1.5 text-[var(--cw-text-faint)]">·</span>
                <span className="font-mono tabular-nums text-[var(--cw-text)]">
                  {formatPercent(hoveredDay.weeklyQuotaPercent)}
                </span>{' '}
                weekly
              </span>
              <span className="font-mono text-[11px] text-[var(--cw-text-muted)] tabular-nums">
                {formatTokens(hoveredDay.totalTokens)} tok ·{' '}
                {formatTokens(hoveredDay.cacheReadTokens)} cached
              </span>
            </div>

            <div className="mt-3 grid h-16 grid-cols-7 items-end gap-2">
              {metrics.dailyHistory.map((day) => {
                const heightPct =
                  day.weeklyQuotaPercent > 0
                    ? Math.max(12, Math.round((day.weeklyQuotaPercent / maxDailyPercent) * 100))
                    : 6;
                const isSelected = hoveredDay.dateKey === day.dateKey;
                const barFill =
                  day.weeklyQuotaPercent === 0
                    ? 'var(--cw-track-bg)'
                    : isSelected
                      ? 'var(--cw-accent-soft)'
                      : day.isToday
                        ? 'var(--cw-accent)'
                        : 'var(--cw-bar-muted)';
                return (
                  <button
                    key={day.dateKey}
                    type="button"
                    onMouseEnter={() => setHoveredDayKey(day.dateKey)}
                    onFocus={() => setHoveredDayKey(day.dateKey)}
                    onClick={() => setHoveredDayKey(day.dateKey)}
                    className="group flex h-full flex-col items-center justify-end gap-1.5 focus-visible:outline-none"
                  >
                    <div className="flex w-full flex-1 items-end">
                      <div
                        className="w-full rounded-t-[3px] transition-colors duration-150"
                        style={{ height: `${heightPct}%`, backgroundColor: barFill }}
                      />
                    </div>
                    <span
                      className={`text-[10.5px] ${
                        day.isToday
                          ? 'font-medium text-[var(--cw-text)]'
                          : 'text-[var(--cw-text-faint)] group-hover:text-[var(--cw-text-secondary)]'
                      }`}
                    >
                      {day.dayLabel.slice(0, 2)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="mt-3 space-y-2.5">
            {(breakdownTab === 'model' ? metrics.modelBreakdown : metrics.surfaceBreakdown).map(
              (row) => (
                <div key={row.key}>
                  <div className="flex items-baseline justify-between gap-2 text-[12px]">
                    <span className="font-medium text-[var(--cw-text-secondary)]">
                      {row.label}
                    </span>
                    <div className="flex items-baseline gap-2.5 font-mono tabular-nums">
                      <span className="text-[11px] text-[var(--cw-text-muted)]">
                        {formatTokens(row.totalTokens)} tok
                      </span>
                      <span className="w-9 text-right text-[12px] text-[var(--cw-text)]">
                        {formatPercent(row.sharePercent)}
                      </span>
                    </div>
                  </div>
                  <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-[var(--cw-track-bg)]">
                    <div
                      className="h-full origin-left transition-transform duration-200"
                      style={{
                        transform: `scaleX(${Math.min(1, row.sharePercent / 100)})`,
                        backgroundColor: 'var(--cw-bar-muted)',
                      }}
                    />
                  </div>
                </div>
              )
            )}
          </div>
        )}
      </div>

      </>
      )}

      {/* Section 5: Quick-Log Bar & Sync Status Footer */}
      <div className="border-t border-[var(--cw-border-subtle)] bg-[var(--cw-chrome-bg)] px-5 py-3">
        {/* Quick-log buttons on their own row; sync status and links below in two fixed rows,
            each with one item on the left and one on the right. Compact view keeps only the status rows. */}
        {!compact && (
        <div className="mb-2.5 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onQuickLog('sonnet', 'code')}
            style={{ borderRadius: 'var(--cw-radius-control)' }}
            className="inline-flex items-center gap-1 bg-[var(--cw-hover-bg)] px-2 py-1 text-[11.5px] font-medium text-[var(--cw-text-secondary)] whitespace-nowrap transition-colors hover:bg-[var(--cw-hover-strong)] hover:text-[var(--cw-text)]"
          >
            <Plus className="h-3 w-3" style={{ color: 'var(--cw-accent-soft)' }} />
            {modelLabel('sonnet', metrics.currentVersions.sonnet)}
          </button>
          <button
            type="button"
            onClick={() => onQuickLog('opus', 'code')}
            style={{ borderRadius: 'var(--cw-radius-control)' }}
            className="inline-flex items-center gap-1 bg-[var(--cw-hover-bg)] px-2 py-1 text-[11.5px] font-medium text-[var(--cw-text-secondary)] whitespace-nowrap transition-colors hover:bg-[var(--cw-hover-strong)] hover:text-[var(--cw-text)]"
          >
            <Plus className="h-3 w-3" style={{ color: 'var(--cw-accent-soft)' }} />
            {modelLabel('opus', metrics.currentVersions.opus)}
          </button>
          <button
            type="button"
            onClick={() => onQuickLog('fable', 'desktop')}
            style={{ borderRadius: 'var(--cw-radius-control)' }}
            className="inline-flex items-center gap-1 bg-[var(--cw-hover-bg)] px-2 py-1 text-[11.5px] font-medium text-[var(--cw-text-secondary)] whitespace-nowrap transition-colors hover:bg-[var(--cw-hover-strong)] hover:text-[var(--cw-text)]"
          >
            <Plus className="h-3 w-3" style={{ color: 'var(--cw-accent-soft)' }} />
            {modelLabel('fable', metrics.currentVersions.fable)}
          </button>
        </div>
        )}

        <div className="flex items-center justify-between gap-3 text-[10.5px] text-[var(--cw-text-faint)]">
          {isSyncing ? (
            <span
              className="inline-flex items-center gap-1 font-medium"
              style={{ color: 'var(--cw-accent-soft)' }}
              role="status"
            >
              <ClaudeCodeSpinner active className="h-[13px] w-[13px]" />
              Syncing…
            </span>
          ) : (
            <span className="whitespace-nowrap">
              {accountSyncStatus === 'stale' && liveAccountUsage ? (
                <span style={{ color: 'var(--cw-warning)' }}>
                  Last reading {formatAgo(now, liveAccountUsage.fetchedAt)}
                </span>
              ) : (
                formatSyncAgo(now, liveAccountUsage ? liveAccountUsage.fetchedAt : lastSyncedAt)
              )}
              <span className="mx-1.5">·</span>
              {syncIntervalMinutes === 0
                ? 'Manual pull'
                : `Next ${nextSyncInMin}m`}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              onOpenLogger();
              onClose();
            }}
            style={{ color: 'var(--cw-accent-soft)' }}
            className="inline-flex items-center gap-1 font-medium whitespace-nowrap transition-opacity hover:opacity-80"
          >
            Usage Logger
            <ArrowUpRight className="h-3 w-3" />
          </button>
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-3 text-[10.5px] text-[var(--cw-text-faint)]">
          <span className="whitespace-nowrap">
            {liveAccountUsage ? (
              <span style={{ color: 'var(--cw-nominal-icon)' }}>
                {liveAccountUsage.method === 'claude-code-oauth'
                  ? 'Claude Code OAuth'
                  : 'Claude Account'}
              </span>
            ) : (
              <button
                type="button"
                onClick={openCalibrateDrawer}
                style={{ color: 'var(--cw-accent-soft)' }}
                className="font-medium hover:underline"
              >
                {accountSyncStatus === 'signed-out'
                  ? 'Signed out · Reconnect'
                  : calibration !== null
                  ? 'Calibrated'
                  : dataSource === 'local-logs'
                    ? 'Connect Claude'
                    : dataSource === 'sample'
                      ? 'Sample · Connect'
                      : 'Connect Claude'}
              </button>
            )}
          </span>
          <button
            type="button"
            onClick={() => setActiveDrawer((d) => (d === 'about' ? 'none' : 'about'))}
            className={`whitespace-nowrap transition-colors hover:text-[var(--cw-text)] ${
              activeDrawer === 'about' ? 'font-medium text-[var(--cw-text)]' : ''
            }`}
          >
            About &amp; Privacy
          </button>
        </div>
      </div>
      </div>
    </div>
  );
};
