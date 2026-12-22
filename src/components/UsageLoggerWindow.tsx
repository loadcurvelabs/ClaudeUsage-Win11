import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Check,
  FolderSync,
  Link2,
  Lock,
  LogOut,
  Maximize2,
  Minimize2,
  Minus,
  Palette,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  computeSessionUnits,
  formatPercent,
  formatSessionTime,
  formatTokens,
  getPresetTokenProfile,
  MODEL_META,
  MODEL_ORDER,
  PLAN_ORDER,
  PLANS,
  SURFACE_META,
  THEME_ORDER,
  THEMES,
} from '../data/plans';
import { modelLabel } from '../lib/models';
import { SyncIntervalMinutes } from '../hooks/useClaudeUsage';
import {
  AlertSettings,
  ClaudeModel,
  ClaudeSurface,
  DataSource,
  DerivedUsageMetrics,
  IntensityPreset,
  LiveAccountUsage,
  PlanId,
  ScenarioId,
  ThemeId,
  UsageCalibration,
  UsageSession,
} from '../types/claude';
import { ClaudeMark } from './ClaudeMark';
import { PublisherCredit } from './PublisherLink';
import { ExtraLimitRows } from './UsageExtras';
import { UsageHistoryChart } from './UsageHistoryChart';
import { ALERT_THRESHOLD_CHOICES } from '../lib/alerts';
import type { AccountSyncStatus } from '../lib/accountStatus';

const ACCOUNT_BADGE: Record<AccountSyncStatus, { label: string; color: string }> = {
  live: { label: 'Authorized', color: 'var(--cw-nominal-icon)' },
  stale: { label: 'Not updating', color: 'var(--cw-warning)' },
  'signed-out': { label: 'Signed out', color: 'var(--cw-warning)' },
  'not-linked': { label: 'Local only', color: 'var(--cw-text-muted)' },
};

interface UsageLoggerWindowProps {
  activePlan: PlanId;
  theme: ThemeId;
  metrics: DerivedUsageMetrics;
  sessions: UsageSession[];
  widgetPosition: 'left' | 'right';
  syncIntervalMinutes: SyncIntervalMinutes;
  calibration: UsageCalibration | null;
  liveAccountUsage: LiveAccountUsage | null;
  accountSyncStatus: AccountSyncStatus;
  isConnectingAccount: boolean;
  dataSource: DataSource;
  alertSettings: AlertSettings;
  now: number;
  isFlyoutOpen: boolean;
  isMaximized: boolean;
  onSelectPlan: (planId: PlanId) => void;
  onSelectTheme: (themeId: ThemeId) => void;
  onSetWidgetPosition: (pos: 'left' | 'right') => void;
  onChangeSyncInterval: (minutes: SyncIntervalMinutes) => void;
  onSetCalibration: (weeklyPercent: number | null, fiveHourPercent: number | null) => void;
  onClearCalibration: () => void;
  onConnectAccount: () => void;
  onDisconnectAccount: () => void;
  onSyncLocalLogs: () => void;
  onLogSession: (entry: Omit<UsageSession, 'id' | 'timestamp'>) => void;
  onDeleteSession: (id: string) => void;
  onClearAll: () => void;
  onResetFiveHour: () => void;
  onApplyScenario: (scenario: ScenarioId) => void;
  onSetAlertSettings: (patch: Partial<AlertSettings>) => void;
  onTestNotification: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
  standalone?: boolean;
}

export const UsageLoggerWindow: React.FC<UsageLoggerWindowProps> = ({
  activePlan,
  theme,
  metrics,
  sessions,
  widgetPosition,
  syncIntervalMinutes,
  calibration,
  liveAccountUsage,
  accountSyncStatus,
  isConnectingAccount,
  dataSource,
  alertSettings,
  now,
  isFlyoutOpen,
  isMaximized,
  onSelectPlan,
  onSelectTheme,
  onSetWidgetPosition,
  onChangeSyncInterval,
  onSetCalibration,
  onClearCalibration,
  onConnectAccount,
  onDisconnectAccount,
  onSyncLocalLogs,
  onLogSession,
  onDeleteSession,
  onClearAll,
  onResetFiveHour,
  onApplyScenario,
  onSetAlertSettings,
  onTestNotification,
  onMinimize,
  onToggleMaximize,
  onClose,
  standalone = false,
}) => {
  const isElectron =
    typeof window !== 'undefined' && Boolean(window.claudeWidgetDesktop?.isElectron);

  // An input the user has edited keeps their text until they apply, reset or switch plan.
  const [weeklyDirty, setWeeklyDirty] = useState(false);
  const [fiveHourDirty, setFiveHourDirty] = useState(false);
  const clearCalibrationEdits = () => {
    setWeeklyDirty(false);
    setFiveHourDirty(false);
  };
  const [calWeeklyInput, setCalWeeklyInput] = useState<string>(() =>
    String(Math.round(calibration?.weeklyPercent ?? metrics.weeklyPercent))
  );
  const [calFiveHourInput, setCalFiveHourInput] = useState<string>(() =>
    metrics.plan.hasFiveHourGate && metrics.fiveHourPercent !== null
      ? String(Math.round(calibration?.fiveHourPercent ?? metrics.fiveHourPercent))
      : ''
  );

  useEffect(() => {
    setWeeklyDirty(false);
    setFiveHourDirty(false);
  }, [activePlan]);

  useEffect(() => {
    if (weeklyDirty) return;
    setCalWeeklyInput(String(Math.round(calibration?.weeklyPercent ?? metrics.weeklyPercent)));
  }, [weeklyDirty, calibration, metrics.weeklyPercent]);

  useEffect(() => {
    if (fiveHourDirty) return;
    setCalFiveHourInput(
      metrics.plan.hasFiveHourGate && metrics.fiveHourPercent !== null
        ? String(Math.round(calibration?.fiveHourPercent ?? metrics.fiveHourPercent))
        : ''
    );
  }, [fiveHourDirty, calibration, metrics.fiveHourPercent, metrics.plan.hasFiveHourGate]);

  const handleApplyCalibration = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedWeekly =
      calWeeklyInput.trim() === '' ? null : Number.parseFloat(calWeeklyInput);
    const parsedFiveHour =
      !metrics.plan.hasFiveHourGate || calFiveHourInput.trim() === ''
        ? null
        : Number.parseFloat(calFiveHourInput);
    clearCalibrationEdits();
    onSetCalibration(parsedWeekly, parsedFiveHour);
  };

  const [model, setModel] = useState<ClaudeModel>('sonnet');
  const [surface, setSurface] = useState<ClaudeSurface>('code');
  const [intensity, setIntensity] = useState<IntensityPreset>('standard');

  const initialPreset = getPresetTokenProfile('sonnet', 'code', 'standard');
  const [inputTokens, setInputTokens] = useState<string>(String(initialPreset.inputTokens));
  const [outputTokens, setOutputTokens] = useState<string>(String(initialPreset.outputTokens));
  const [cacheReadTokens, setCacheReadTokens] = useState<string>(
    String(initialPreset.cacheReadTokens)
  );
  const [cacheWriteTokens, setCacheWriteTokens] = useState<string>(
    String(initialPreset.cacheWriteTokens)
  );
  const [note, setNote] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);

  const [filterModel, setFilterModel] = useState<ClaudeModel | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const applyPresetFields = (
    nextModel: ClaudeModel,
    nextSurface: ClaudeSurface,
    nextIntensity: IntensityPreset
  ) => {
    const planScale = activePlan === 'pro' ? 1 : activePlan === 'max_5x' ? 4 : 10;
    const p = getPresetTokenProfile(nextModel, nextSurface, nextIntensity);
    setInputTokens(String(Math.round(p.inputTokens * planScale)));
    setOutputTokens(String(Math.round(p.outputTokens * planScale)));
    setCacheReadTokens(String(Math.round(p.cacheReadTokens * planScale)));
    setCacheWriteTokens(String(Math.round(p.cacheWriteTokens * planScale)));
    setFormError(null);
  };

  const parsedInput = Math.max(0, Number.parseInt(inputTokens || '0', 10) || 0);
  const parsedOutput = Math.max(0, Number.parseInt(outputTokens || '0', 10) || 0);
  const parsedCacheRead = Math.max(0, Number.parseInt(cacheReadTokens || '0', 10) || 0);
  const parsedCacheWrite = Math.max(0, Number.parseInt(cacheWriteTokens || '0', 10) || 0);

  const previewStats = useMemo(() => {
    const { effectiveUnits } = computeSessionUnits({
      model,
      inputTokens: parsedInput,
      outputTokens: parsedOutput,
      cacheReadTokens: parsedCacheRead,
      cacheWriteTokens: parsedCacheWrite,
    });
    const plan = PLANS[activePlan];
    const weeklyDelta = (effectiveUnits / plan.weeklyBudgetUnits) * 100;
    const fiveHourDelta =
      plan.hasFiveHourGate && plan.fiveHourBudgetUnits
        ? (effectiveUnits / plan.fiveHourBudgetUnits) * 100
        : null;
    const promptPool = parsedInput + parsedCacheRead + parsedCacheWrite;
    const hitRate = promptPool > 0 ? (parsedCacheRead / promptPool) * 100 : 0;

    return {
      totalTokens: parsedInput + parsedOutput + parsedCacheRead + parsedCacheWrite,
      weeklyDelta,
      fiveHourDelta,
      hitRate,
    };
  }, [activePlan, model, parsedCacheRead, parsedCacheWrite, parsedInput, parsedOutput]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (previewStats.totalTokens <= 0) {
      setFormError('Enter at least one token count above 0 to log a session.');
      return;
    }
    setFormError(null);
    const modelVersion = metrics.currentVersions[model];
    onLogSession({
      model,
      modelVersion,
      surface,
      inputTokens: parsedInput,
      outputTokens: parsedOutput,
      cacheReadTokens: parsedCacheRead,
      cacheWriteTokens: parsedCacheWrite,
      note:
        note.trim() ||
        `${modelLabel(model, modelVersion)} session on ${SURFACE_META[surface].shortLabel}`,
    });
    setNote('');
  };

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sessions.filter((s) => {
      if (filterModel !== 'all' && s.model !== filterModel) return false;
      if (!q) return true;
      return (
        s.note.toLowerCase().includes(q) ||
        `claude ${modelLabel(s.model, s.modelVersion)}`.toLowerCase().includes(q) ||
        SURFACE_META[s.surface].label.toLowerCase().includes(q)
      );
    });
  }, [filterModel, searchQuery, sessions]);

  const plan = metrics.plan;

  const positioningClass = standalone
    ? 'inset-0 border-0'
    : isMaximized
      ? 'inset-x-0 top-0 bottom-[48px] border-x-0 border-t-0'
      : isFlyoutOpen
        ? widgetPosition === 'left'
          ? 'top-5 bottom-[64px] left-5 right-5 xl:left-[444px] xl:right-6'
          : 'top-5 bottom-[64px] left-5 right-5 xl:left-6 xl:right-[444px]'
        : 'top-6 bottom-[68px] left-1/2 -translate-x-1/2 w-[min(1040px,calc(100vw-40px))]';

  return (
    <section
      aria-label="Usage Logger desktop window"
      style={{
        borderRadius: standalone || isMaximized ? 0 : 'var(--cw-radius-window)',
        boxShadow: standalone ? 'none' : 'var(--cw-shadow-elevated)',
      }}
      className={`win11-mica fixed z-20 flex flex-col overflow-hidden border border-[var(--cw-border)] text-[var(--cw-text)] transition-all duration-200 ${positioningClass}`}
    >
      {/* Windows 11 Title Bar */}
      <header
        style={
          standalone
            ? ({ WebkitAppRegion: 'drag' } as React.CSSProperties)
            : undefined
        }
        className="flex h-10 shrink-0 items-center justify-between border-b border-[var(--cw-border-subtle)] bg-[var(--cw-chrome-bg)] pl-4 pr-1 select-none"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span style={{ color: 'var(--cw-accent-soft)' }}>
            <ClaudeMark className="h-4 w-4 shrink-0" />
          </span>
          <span
            className="truncate text-[13px] font-medium text-[var(--cw-text)]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Usage Logger
          </span>
          <span className="hidden sm:inline text-[12px] text-[var(--cw-text-faint)] whitespace-nowrap">
            · {plan.name}
          </span>
        </div>

        <div
          className="flex items-center"
          style={
            standalone
              ? ({ WebkitAppRegion: 'no-drag' } as React.CSSProperties)
              : undefined
          }
        >
          <button
            type="button"
            onClick={onMinimize}
            aria-label="Minimize window"
            className="flex h-8 w-10 items-center justify-center rounded-[4px] text-[var(--cw-text-muted)] transition-colors hover:bg-[var(--cw-hover-bg)] hover:text-[var(--cw-text)]"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onToggleMaximize}
            aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
            className="flex h-8 w-10 items-center justify-center rounded-[4px] text-[var(--cw-text-muted)] transition-colors hover:bg-[var(--cw-hover-bg)] hover:text-[var(--cw-text)]"
          >
            {isMaximized ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close window"
            className="flex h-8 w-10 items-center justify-center rounded-[4px] text-[var(--cw-text-muted)] transition-colors hover:bg-red-600 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Main Window Body */}
      <div className="flex flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        {/* Left Column: Plan Settings + Theme Selector + Manual Session Logger */}
        <aside className="w-full shrink-0 border-b border-[var(--cw-border-subtle)] p-5 lg:w-[348px] lg:overflow-y-auto lg:border-b-0 lg:border-r">
          {/* Subscription Plan Selector */}
          <div>
            <div className="flex items-baseline justify-between">
              <h2
                className="text-[13px] font-semibold text-[var(--cw-text)]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Subscribed Plan
              </h2>
              <span className="text-[11.5px] text-[var(--cw-text-muted)]">{plan.priceLabel}</span>
            </div>

            <div
              className="mt-2.5 grid grid-cols-3 gap-1 bg-[var(--cw-well-bg)] p-1"
              style={{ borderRadius: 'var(--cw-radius-control)' }}
            >
              {PLAN_ORDER.map((id) => {
                const p = PLANS[id];
                const selected = id === activePlan;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onSelectPlan(id)}
                    style={{ borderRadius: 'calc(var(--cw-radius-control) - 1px)' }}
                    className={`py-1.5 text-[12px] font-medium whitespace-nowrap transition-colors ${
                      selected
                        ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)] shadow-sm'
                        : 'text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                    }`}
                  >
                    {p.shortName}
                  </button>
                );
              })}
            </div>

            <p className="mt-2 text-[11.5px] text-[var(--cw-text-muted)] leading-relaxed">
              {plan.hasFiveHourGate
                ? `${plan.name} enforces both a 5-hour rolling session window and a weekly allowance.`
                : 'Claude Max 20x (Ultra) removes the 5-hour session gate completely—only weekly usage is tracked.'}
            </p>
          </div>

          {/* Local Claude Account Authorization */}
          <div className="mt-5 border-t border-[var(--cw-border-subtle)] pt-4">
            <div className="flex items-center justify-between gap-2">
              <h2
                className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--cw-text)]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {liveAccountUsage ? (
                  <UserCheck
                    className="h-3.5 w-3.5"
                    style={{ color: 'var(--cw-nominal-icon)' }}
                  />
                ) : (
                  <Link2
                    className="h-3.5 w-3.5"
                    style={{ color: 'var(--cw-accent-soft)' }}
                  />
                )}
                Claude Account Sync
              </h2>
              <span
                className="text-[11px] font-medium"
                style={{ color: ACCOUNT_BADGE[accountSyncStatus].color }}
              >
                {ACCOUNT_BADGE[accountSyncStatus].label}
              </span>
            </div>

            {liveAccountUsage ? (
              <div className="mt-2.5 space-y-2">
                <p className="text-[11.5px] text-[var(--cw-text-muted)]">
                  Synced with{' '}
                  <span className="font-medium text-[var(--cw-text)]">
                    {liveAccountUsage.accountLabel}
                  </span>{' '}
                  via{' '}
                  {liveAccountUsage.method === 'claude-code-oauth'
                    ? 'Claude Code OAuth'
                    : 'local claude.ai session'}
                  .
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onConnectAccount}
                    disabled={isConnectingAccount}
                    style={{ borderRadius: 'var(--cw-radius-control)' }}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 border border-[var(--cw-border)] bg-[var(--cw-active-bg)] px-3 py-1.5 text-[12px] font-medium text-[var(--cw-text)] transition-colors hover:bg-[var(--cw-hover-strong)]"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    Re-authorize
                  </button>
                  <button
                    type="button"
                    onClick={onDisconnectAccount}
                    style={{ borderRadius: 'var(--cw-radius-control)' }}
                    className="inline-flex items-center justify-center gap-1 border border-[var(--cw-border-subtle)] bg-[var(--cw-hover-bg)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--cw-text-muted)] transition-colors hover:bg-red-500/15 hover:text-red-500"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Disconnect
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-2.5">
                <button
                  type="button"
                  onClick={onConnectAccount}
                  disabled={isConnectingAccount}
                  style={{
                    borderRadius: 'var(--cw-radius-control)',
                    backgroundColor: 'var(--cw-accent)',
                    color: 'var(--cw-accent-fg)',
                  }}
                  className="flex w-full items-center justify-center gap-1.5 px-3 py-2 text-[12px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-60"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  {isConnectingAccount ? 'Waiting for Claude sign-in...' : 'Connect Claude Account'}
                </button>
                {accountSyncStatus === 'signed-out' ? (
                  <p className="mt-1.5 text-[11px] leading-relaxed" style={{ color: 'var(--cw-warning)' }}>
                    Your Claude sign-in has ended, so live account usage has stopped. Reconnect to resume.
                  </p>
                ) : null}
                <p className="mt-1.5 text-[11px] text-[var(--cw-text-muted)] leading-relaxed">
                  Authorizes directly with claude.ai inside your local Windows desktop app (or reuses your local Claude Code OAuth session) for exact server percentages and reset timers.
                </p>
              </div>
            )}
            {isConnectingAccount ? (
              <p className="mt-2 text-[11px] leading-relaxed text-[var(--cw-text-secondary)]">
                Signing in by email? Copy the link in the email without opening it, then click{' '}
                <strong className="font-semibold">Paste email sign-in link</strong> at the top of the
                sign-in window.
              </p>
            ) : null}
          </div>

          {/* Calibrate to Claude GUI % & Local Logs Sync */}
          <form
            onSubmit={handleApplyCalibration}
            className="mt-5 border-t border-[var(--cw-border-subtle)] pt-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2
                className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--cw-text)]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                <SlidersHorizontal
                  className="h-3.5 w-3.5"
                  style={{ color: 'var(--cw-accent-soft)' }}
                />
                Calibrate to Claude GUI
              </h2>
              <span className="text-[11px] text-[var(--cw-text-muted)]">
                {calibration !== null
                  ? 'Calibrated'
                  : dataSource === 'claude-account'
                    ? 'Live account'
                    : dataSource === 'local-logs'
                      ? 'Local logs'
                      : dataSource === 'sample'
                        ? 'Sample'
                        : 'Estimate'}
              </span>
            </div>

            <div
              className={`mt-2.5 grid gap-2.5 ${plan.hasFiveHourGate ? 'grid-cols-2' : 'grid-cols-1'}`}
            >
              {plan.hasFiveHourGate && (
                <div>
                  <label className="block text-[11px] text-[var(--cw-text-muted)]">
                    5-Hour %
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={calFiveHourInput}
                    onChange={(e) => {
                      setFiveHourDirty(true);
                      setCalFiveHourInput(e.target.value);
                    }}
                    placeholder="e.g. 4"
                    style={{ borderRadius: 'var(--cw-radius-control)' }}
                    className="mt-1 w-full border border-[var(--cw-border)] bg-[var(--cw-input-bg)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--cw-text)] tabular-nums focus:border-[var(--cw-accent)] focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block text-[11px] text-[var(--cw-text-muted)]">
                  Weekly %
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={calWeeklyInput}
                  onChange={(e) => {
                    setWeeklyDirty(true);
                    setCalWeeklyInput(e.target.value);
                  }}
                  placeholder="e.g. 4"
                  style={{ borderRadius: 'var(--cw-radius-control)' }}
                  className="mt-1 w-full border border-[var(--cw-border)] bg-[var(--cw-input-bg)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--cw-text)] tabular-nums focus:border-[var(--cw-accent)] focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="submit"
                style={{
                  borderRadius: 'var(--cw-radius-control)',
                  backgroundColor: 'var(--cw-accent)',
                  color: 'var(--cw-accent-fg)',
                }}
                className="flex-1 px-3 py-1.5 text-[12px] font-semibold transition-opacity hover:opacity-90"
              >
                Match Claude %
              </button>
              {calibration !== null && (
                <button
                  type="button"
                  onClick={() => {
                    clearCalibrationEdits();
                    onClearCalibration();
                  }}
                  style={{ borderRadius: 'var(--cw-radius-control)' }}
                  className="border border-[var(--cw-border-subtle)] bg-[var(--cw-hover-bg)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--cw-text-secondary)] transition-colors hover:bg-[var(--cw-hover-strong)] hover:text-[var(--cw-text)]"
                >
                  Reset
                </button>
              )}
            </div>

            {isElectron && (
              <button
                type="button"
                onClick={onSyncLocalLogs}
                style={{ borderRadius: 'var(--cw-radius-control)' }}
                className="mt-2 flex w-full items-center justify-center gap-1.5 border border-[var(--cw-border-subtle)] bg-[var(--cw-well-bg)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--cw-text-secondary)] transition-colors hover:bg-[var(--cw-hover-bg)] hover:text-[var(--cw-text)]"
              >
                <FolderSync className="h-3.5 w-3.5" style={{ color: 'var(--cw-accent-soft)' }} />
                Scan Local Claude Code Logs
              </button>
            )}
          </form>

          {/* Theme Selector (Default + 3 Alternative CSS Themes) */}
          <div className="mt-5 border-t border-[var(--cw-border-subtle)] pt-4">
            <div className="flex items-center justify-between">
              <h2
                className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--cw-text)]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                <Palette className="h-3.5 w-3.5" style={{ color: 'var(--cw-accent-soft)' }} />
                Widget Theme
              </h2>
              <span className="text-[11px] text-[var(--cw-text-muted)]">
                {THEMES[theme].name}
              </span>
            </div>

            <div className="mt-2.5 grid grid-cols-2 gap-1.5">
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
                        ? 'border-[var(--cw-accent)] bg-[var(--cw-active-bg)] text-[var(--cw-text)] shadow-sm'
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

          {/* Manual Token & Cached Usage Form */}
          <form
            onSubmit={handleSubmit}
            className="mt-5 border-t border-[var(--cw-border-subtle)] pt-5"
          >
            <div className="flex items-baseline justify-between">
              <h2
                className="text-[13px] font-semibold text-[var(--cw-text)]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Log Manual Session
              </h2>
              <span className="font-mono text-[11px] text-[var(--cw-text-muted)] tabular-nums">
                {formatTokens(previewStats.totalTokens)} tok
              </span>
            </div>

            {/* Model & Surface selectors */}
            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-[var(--cw-text-muted)]">
                  Model
                </label>
                <select
                  value={model}
                  onChange={(e) => {
                    const next = e.target.value as ClaudeModel;
                    setModel(next);
                    applyPresetFields(next, surface, intensity);
                  }}
                  style={{ borderRadius: 'var(--cw-radius-control)' }}
                  className="mt-1 w-full border border-[var(--cw-border)] bg-[var(--cw-input-bg)] px-2.5 py-1.5 text-[12.5px] text-[var(--cw-text)] focus:border-[var(--cw-accent)] focus:outline-none"
                >
                  {MODEL_ORDER.map((m) => (
                    <option key={m} value={m}>
                      {modelLabel(m, metrics.currentVersions[m])} ({MODEL_META[m].multiplier}x)
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[var(--cw-text-muted)]">
                  Surface
                </label>
                <select
                  value={surface}
                  onChange={(e) => {
                    const next = e.target.value as ClaudeSurface;
                    setSurface(next);
                    applyPresetFields(model, next, intensity);
                  }}
                  style={{ borderRadius: 'var(--cw-radius-control)' }}
                  className="mt-1 w-full border border-[var(--cw-border)] bg-[var(--cw-input-bg)] px-2.5 py-1.5 text-[12.5px] text-[var(--cw-text)] focus:border-[var(--cw-accent)] focus:outline-none"
                >
                  <option value="code">Claude Code</option>
                  <option value="desktop">Claude Desktop</option>
                  <option value="web">Claude.ai Web</option>
                </select>
              </div>
            </div>

            {/* Quick Intensity Auto-Fill */}
            <div className="mt-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-[var(--cw-text-muted)]">
                  Preset Token Fill
                </span>
                <span
                  className="font-mono text-[11px] tabular-nums"
                  style={{ color: 'var(--cw-cache)' }}
                >
                  {previewStats.hitRate.toFixed(0)}% cache hit
                </span>
              </div>
              <div
                className="mt-1.5 grid grid-cols-3 gap-1 bg-[var(--cw-well-bg)] p-0.5"
                style={{ borderRadius: 'var(--cw-radius-control)' }}
              >
                {(['light', 'standard', 'heavy'] as IntensityPreset[]).map((level) => (
                  <button
                    key={level}
                    type="button"
                    onClick={() => {
                      setIntensity(level);
                      applyPresetFields(model, surface, level);
                    }}
                    style={{ borderRadius: 'calc(var(--cw-radius-control) - 2px)' }}
                    className={`py-1 text-[11.5px] font-medium capitalize transition-colors ${
                      intensity === level
                        ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)] shadow-sm'
                        : 'text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                    }`}
                  >
                    {level}
                  </button>
                ))}
              </div>
            </div>

            {/* Granular Token & Cache Inputs */}
            <div className="mt-3 grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-[var(--cw-text-muted)]">
                  Input Tokens
                </label>
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={inputTokens}
                  onChange={(e) => setInputTokens(e.target.value)}
                  style={{ borderRadius: 'var(--cw-radius-control)' }}
                  className="mt-1 w-full border border-[var(--cw-border)] bg-[var(--cw-input-bg)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--cw-text)] tabular-nums focus:border-[var(--cw-accent)] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[var(--cw-text-muted)]">
                  Output Tokens
                </label>
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={outputTokens}
                  onChange={(e) => setOutputTokens(e.target.value)}
                  style={{ borderRadius: 'var(--cw-radius-control)' }}
                  className="mt-1 w-full border border-[var(--cw-border)] bg-[var(--cw-input-bg)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--cw-text)] tabular-nums focus:border-[var(--cw-accent)] focus:outline-none"
                />
              </div>
              <div>
                <label
                  className="block text-[11px]"
                  style={{ color: 'var(--cw-cache-label)' }}
                >
                  Cache Read Tokens
                </label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={cacheReadTokens}
                  onChange={(e) => setCacheReadTokens(e.target.value)}
                  style={{ borderRadius: 'var(--cw-radius-control)' }}
                  className="mt-1 w-full border border-[var(--cw-border)] bg-[var(--cw-input-bg)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--cw-text)] tabular-nums focus:border-[var(--cw-cache)] focus:outline-none"
                />
              </div>
              <div>
                <label
                  className="block text-[11px]"
                  style={{ color: 'var(--cw-accent-soft)' }}
                >
                  Cache Write Tokens
                </label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={cacheWriteTokens}
                  onChange={(e) => setCacheWriteTokens(e.target.value)}
                  style={{ borderRadius: 'var(--cw-radius-control)' }}
                  className="mt-1 w-full border border-[var(--cw-border)] bg-[var(--cw-input-bg)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--cw-text)] tabular-nums focus:border-[var(--cw-accent)] focus:outline-none"
                />
              </div>
            </div>

            {/* Optional Note */}
            <div className="mt-3">
              <label className="block text-[11px] text-[var(--cw-text-muted)]">Session Note</label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="e.g., Refactored auth middleware"
                style={{ borderRadius: 'var(--cw-radius-control)' }}
                className="mt-1 w-full border border-[var(--cw-border)] bg-[var(--cw-input-bg)] px-2.5 py-1.5 text-[12.5px] text-[var(--cw-text)] placeholder:text-[var(--cw-text-faint)] focus:border-[var(--cw-accent)] focus:outline-none"
              />
            </div>

            {formError && (
              <p className="mt-2 text-[11.5px]" style={{ color: 'var(--cw-critical)' }}>
                {formError}
              </p>
            )}

            {/* Estimated Impact Preview + Submit */}
            <div className="mt-3 flex items-center justify-between text-[11px] text-[var(--cw-text-muted)] font-mono tabular-nums">
              <span>Est. impact</span>
              <span>
                {previewStats.fiveHourDelta !== null
                  ? `+${previewStats.fiveHourDelta.toFixed(1)}% 5h · `
                  : ''}
                +{previewStats.weeklyDelta.toFixed(1)}% wk
              </span>
            </div>

            <button
              type="submit"
              style={{
                borderRadius: 'var(--cw-radius-control)',
                backgroundColor: 'var(--cw-accent)',
                color: 'var(--cw-accent-fg)',
              }}
              className="mt-2.5 flex w-full items-center justify-center gap-1.5 px-4 py-2 text-[12.5px] font-semibold transition-opacity hover:opacity-90 active:opacity-80"
            >
              <Plus className="h-4 w-4" />
              Log Session to Widget
            </button>
          </form>

          {/* Taskbar Widget & Rate-Limit-Safe Sync Preferences */}
          <div className="mt-5 border-t border-[var(--cw-border-subtle)] pt-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-[var(--cw-text-secondary)]">
                Widget Alignment
              </span>
              <div
                className="flex items-center gap-0.5 bg-[var(--cw-well-bg)] p-0.5"
                style={{ borderRadius: 'var(--cw-radius-control)' }}
              >
                {(['left', 'right'] as const).map((pos) => (
                  <button
                    key={pos}
                    type="button"
                    onClick={() => onSetWidgetPosition(pos)}
                    style={{ borderRadius: 'calc(var(--cw-radius-control) - 2px)' }}
                    className={`px-2.5 py-0.5 text-[11px] font-medium capitalize transition-colors ${
                      widgetPosition === pos
                        ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)] shadow-sm'
                        : 'text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                    }`}
                  >
                    {pos}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--cw-text-secondary)]">
                <ShieldCheck
                  className="h-3.5 w-3.5"
                  style={{ color: 'var(--cw-nominal-icon)' }}
                />
                Pull Cadence
              </span>
              <div
                className="flex items-center gap-0.5 bg-[var(--cw-well-bg)] p-0.5"
                style={{ borderRadius: 'var(--cw-radius-control)' }}
              >
                {([0, 15, 30, 60] as SyncIntervalMinutes[]).map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => onChangeSyncInterval(mins)}
                    style={{ borderRadius: 'calc(var(--cw-radius-control) - 2px)' }}
                    className={`px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      syncIntervalMinutes === mins
                        ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)] shadow-sm'
                        : 'text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                    }`}
                  >
                    {mins === 0 ? 'Manual' : `${mins}m`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Usage Alerts (Windows notifications) */}
          <div className="mt-5 border-t border-[var(--cw-border-subtle)] pt-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2
                className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--cw-text)]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                <Bell className="h-3.5 w-3.5" style={{ color: 'var(--cw-accent)' }} />
                Usage Alerts
              </h2>
              <button
                type="button"
                role="switch"
                aria-checked={alertSettings.enabled}
                aria-label="Usage alerts"
                onClick={() => onSetAlertSettings({ enabled: !alertSettings.enabled })}
                className={`relative h-5 w-9 shrink-0 rounded-full p-0 transition-colors ${
                  alertSettings.enabled ? 'bg-[var(--cw-accent)]' : 'bg-[var(--cw-track-bg)]'
                }`}
              >
                <span
                  className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${
                    alertSettings.enabled ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
            <p className="text-[11px] text-[var(--cw-text-muted)] leading-relaxed">
              Windows notifications when any limit crosses these levels. Checked against readings the widget already has, so alerts add no requests.
            </p>
            <div
              className={`space-y-3 ${alertSettings.enabled ? '' : 'pointer-events-none opacity-50'}`}
              aria-disabled={!alertSettings.enabled}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-medium text-[var(--cw-text-secondary)]">Alert at</span>
                <div className="flex items-center gap-1">
                  {ALERT_THRESHOLD_CHOICES.map((level) => {
                    const selected = alertSettings.thresholds.includes(level);
                    return (
                      <button
                        key={level}
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          onSetAlertSettings({
                            thresholds: selected
                              ? alertSettings.thresholds.filter((t) => t !== level)
                              : [...alertSettings.thresholds, level],
                          })
                        }
                        style={{ borderRadius: 'var(--cw-radius-control)' }}
                        className={`border px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums transition-colors ${
                          selected
                            ? 'border-[var(--cw-accent)] bg-[var(--cw-active-bg)] text-[var(--cw-text)]'
                            : 'border-[var(--cw-border-subtle)] text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                        }`}
                      >
                        {level}%
                      </button>
                    );
                  })}
                </div>
              </div>
              <label className="flex cursor-pointer items-center justify-between gap-2">
                <span className="text-[12px] font-medium text-[var(--cw-text-secondary)]">
                  Notify when a limit resets
                </span>
                <input
                  type="checkbox"
                  checked={alertSettings.notifyOnReset}
                  onChange={(e) => onSetAlertSettings({ notifyOnReset: e.target.checked })}
                  className="h-3.5 w-3.5 accent-[var(--cw-accent)]"
                />
              </label>
              <button
                type="button"
                onClick={onTestNotification}
                style={{ borderRadius: 'var(--cw-radius-control)' }}
                className="border border-[var(--cw-border-subtle)] bg-[var(--cw-hover-bg)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--cw-text-secondary)] transition-colors hover:bg-[var(--cw-hover-strong)] hover:text-[var(--cw-text)]"
              >
                Send test notification
              </button>
            </div>
          </div>

          {/* About & Privacy Statement */}
          <div className="mt-5 border-t border-[var(--cw-border-subtle)] pt-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2
                className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--cw-text)]"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                <Lock className="h-3.5 w-3.5" style={{ color: 'var(--cw-nominal-icon)' }} />
                About &amp; Privacy
              </h2>
              <span className="font-mono text-[11px] text-[var(--cw-text-muted)] tabular-nums">
                v{__APP_VERSION__}
              </span>
            </div>
            <p className="text-[11.5px] text-[var(--cw-text-muted)] leading-relaxed">
              <span className="font-medium text-[var(--cw-text)]">
                No tracking. No data harvesting. 100% local to you.
              </span>{' '}
              Zero analytics, telemetry, or third-party servers. All logs, settings, and Claude sign-in sessions stay exclusively on your Windows PC and communicate directly with Anthropic only when you authorize sync. The installed app also checks GitHub Releases for updates, which you can turn off from the tray menu.
            </p>
            <div className="text-[11px] text-[var(--cw-text-faint)] leading-relaxed">
              <PublisherCredit>
                An independent project, not affiliated with or endorsed by Anthropic. Claude is a trademark of
                Anthropic, PBC.{' '}
                <a
                  href="third-party-licenses.txt"
                  target="_blank"
                  rel="noreferrer"
                  onClick={(event) => {
                    if (window.claudeWidgetDesktop?.openLicenses) {
                      event.preventDefault();
                      window.claudeWidgetDesktop.openLicenses();
                    }
                  }}
                  className="underline decoration-dotted underline-offset-2 hover:text-[var(--cw-text)]"
                >
                  Open-source licences
                </a>
              </PublisherCredit>
            </div>
          </div>
        </aside>

        {/* Right Column: Telemetry Summary + Scenarios + Filterable Activity Table */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Top KPI Strip (Unboxed, hairline divided) */}
          <div className="grid grid-cols-2 gap-4 border-b border-[var(--cw-border-subtle)] px-5 py-4 sm:grid-cols-4">
            {plan.hasFiveHourGate && metrics.fiveHourPercent !== null ? (
              <div>
                <div className="text-[11px] text-[var(--cw-text-muted)]">5h Window</div>
                <div className="mt-1 font-mono text-[20px] font-semibold text-[var(--cw-text)] tabular-nums">
                  {formatPercent(metrics.fiveHourPercent)}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--cw-text-faint)]">
                  {metrics.fiveHourStatusLabel}
                </div>
              </div>
            ) : (
              <div>
                <div className="text-[11px] text-[var(--cw-text-muted)]">Weekly Quota</div>
                <div className="mt-1 font-mono text-[20px] font-semibold text-[var(--cw-text)] tabular-nums">
                  {formatPercent(metrics.weeklyPercent)}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--cw-text-faint)]">
                  No 5h session cap
                </div>
              </div>
            )}

            {plan.hasFiveHourGate ? (
              <div>
                <div className="text-[11px] text-[var(--cw-text-muted)]">Weekly Quota</div>
                <div className="mt-1 font-mono text-[20px] font-semibold text-[var(--cw-text)] tabular-nums">
                  {formatPercent(metrics.weeklyPercent)}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--cw-text-faint)]">
                  {metrics.weeklyStatusLabel}
                </div>
              </div>
            ) : (
              <div>
                <div className="text-[11px] text-[var(--cw-text-muted)]">Today Tokens</div>
                <div className="mt-1 font-mono text-[20px] font-semibold text-[var(--cw-text)] tabular-nums">
                  {formatTokens(metrics.todayTokens.totalTokens)}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--cw-text-faint)] tabular-nums">
                  {formatTokens(metrics.todayTokens.cacheReadTokens)} cached
                </div>
              </div>
            )}

            <div>
              <div className="text-[11px] text-[var(--cw-text-muted)]">Weekly Tokens</div>
              <div className="mt-1 font-mono text-[20px] font-semibold text-[var(--cw-text)] tabular-nums">
                {formatTokens(metrics.weeklyTokens.totalTokens)}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--cw-text-faint)] tabular-nums">
                {formatTokens(metrics.weeklyTokens.cacheReadTokens)} cache read
              </div>
            </div>

            <div>
              <div className="text-[11px] text-[var(--cw-text-muted)]">Cache Hit Rate</div>
              <div
                className="mt-1 font-mono text-[20px] font-semibold tabular-nums"
                style={{ color: 'var(--cw-cache)' }}
              >
                {metrics.weeklyTokens.cacheHitRate.toFixed(1)}%
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--cw-text-faint)] tabular-nums">
                {formatTokens(metrics.weeklyTokens.cacheWriteTokens)} cache write
              </div>
            </div>
          </div>

          {/* Usage History & Other Limits */}
          <div className="border-b border-[var(--cw-border-subtle)] px-5 py-3.5 space-y-3">
            <h2
              className="text-[13px] font-semibold text-[var(--cw-text)]"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Usage History
            </h2>
            <UsageHistoryChart
              history={metrics.history}
              now={now}
              showFiveHour={plan.hasFiveHourGate}
            />
            {(metrics.modelLimits.length > 0 || metrics.extraUsage) && (
              <div className="border-t border-[var(--cw-border-subtle)] pt-3">
                <ExtraLimitRows
                  modelLimits={metrics.modelLimits}
                  extraUsage={metrics.extraUsage}
                  now={now}
                />
              </div>
            )}
          </div>

          {/* Scenario Presets & Quick Reset Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--cw-border-subtle)] px-5 py-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11.5px] font-medium text-[var(--cw-text-muted)]">
                Scenarios:
              </span>
              {(
                [
                  { id: 'balanced', label: 'Balanced Day' },
                  { id: 'light_morning', label: 'Light Morning' },
                  { id: 'code_sprint', label: 'Code Sprint' },
                  { id: 'near_limit', label: 'Near Limit' },
                ] as { id: ScenarioId; label: string }[]
              ).map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => onApplyScenario(sc.id)}
                  style={{ borderRadius: 'var(--cw-radius-control)' }}
                  className="border border-[var(--cw-border-subtle)] bg-[var(--cw-hover-bg)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--cw-text-secondary)] whitespace-nowrap transition-colors hover:bg-[var(--cw-hover-strong)] hover:text-[var(--cw-text)]"
                >
                  {sc.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {plan.hasFiveHourGate && (
                <button
                  type="button"
                  onClick={onResetFiveHour}
                  style={{ borderRadius: 'var(--cw-radius-control)' }}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-medium text-[var(--cw-text-muted)] whitespace-nowrap transition-colors hover:bg-[var(--cw-hover-bg)] hover:text-[var(--cw-text)]"
                >
                  <RotateCcw className="h-3 w-3" />
                  Clear 5h
                </button>
              )}
              <button
                type="button"
                onClick={onClearAll}
                style={{ borderRadius: 'var(--cw-radius-control)' }}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11.5px] font-medium text-[var(--cw-text-muted)] whitespace-nowrap transition-colors hover:bg-red-500/15 hover:text-red-500"
              >
                <Trash2 className="h-3 w-3" />
                Clear All
              </button>
            </div>
          </div>

          {/* Search & Model Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--cw-border-subtle)] px-5 py-2.5">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--cw-text-faint)]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter logged sessions..."
                style={{ borderRadius: 'var(--cw-radius-control)' }}
                className="w-full border border-[var(--cw-border-subtle)] bg-[var(--cw-input-bg)] py-1.5 pl-8 pr-3 text-[12px] text-[var(--cw-text)] placeholder:text-[var(--cw-text-faint)] focus:border-[var(--cw-accent)] focus:outline-none"
              />
            </div>

            <div
              className="flex items-center gap-0.5 bg-[var(--cw-well-bg)] p-0.5"
              style={{ borderRadius: 'var(--cw-radius-control)' }}
            >
              {(['all', 'fable', 'opus', 'sonnet', 'haiku'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setFilterModel(m)}
                  style={{ borderRadius: 'calc(var(--cw-radius-control) - 2px)' }}
                  className={`px-2 py-1 text-[11px] font-medium capitalize whitespace-nowrap transition-colors ${
                    filterModel === m
                      ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)] shadow-sm'
                      : 'text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                  }`}
                >
                  {m === 'all' ? 'All' : m}
                </button>
              ))}
            </div>
          </div>

          {/* Activity Log Table */}
          <div className="flex-1 overflow-y-auto">
            {filteredSessions.length === 0 ? (
              <div className="flex h-full min-h-[220px] flex-col items-center justify-center px-6 py-10 text-center">
                <p className="text-[13.5px] font-medium text-[var(--cw-text)]">
                  {sessions.length === 0
                    ? 'No Claude sessions logged yet'
                    : 'No sessions match your filter'}
                </p>
                <p className="mt-1 max-w-xs text-[12px] text-[var(--cw-text-muted)]">
                  {sessions.length === 0
                    ? 'Log a session on the left or load a preset scenario to see live taskbar percentages and prompt cache telemetry.'
                    : 'Try clearing your search text or selecting All Models.'}
                </p>
                {sessions.length === 0 && (
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    {isElectron && (
                      <button
                        type="button"
                        onClick={onSyncLocalLogs}
                        style={{
                          borderRadius: 'var(--cw-radius-control)',
                          backgroundColor: 'var(--cw-accent)',
                          color: 'var(--cw-accent-fg)',
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] font-semibold transition-opacity hover:opacity-90"
                      >
                        <FolderSync className="h-3.5 w-3.5" />
                        Scan Local Claude Logs
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onApplyScenario('balanced')}
                      style={{ borderRadius: 'var(--cw-radius-control)' }}
                      className="bg-[var(--cw-active-bg)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--cw-text)] border border-[var(--cw-border)] transition-colors hover:bg-[var(--cw-hover-strong)]"
                    >
                      Load Sample Sessions
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <table className="w-full border-collapse text-left text-[12px]">
                <thead className="sticky top-0 z-10 bg-[var(--cw-thead-bg)] text-[11px] font-medium text-[var(--cw-text-muted)] border-b border-[var(--cw-border-subtle)]">
                  <tr>
                    <th className="py-2.5 pl-5 pr-3 font-medium">Session</th>
                    <th className="px-2.5 py-2.5 font-medium text-right whitespace-nowrap">
                      In / Out
                    </th>
                    <th className="px-2.5 py-2.5 font-medium text-right whitespace-nowrap">
                      Cached
                    </th>
                    <th className="px-2.5 py-2.5 font-medium text-right whitespace-nowrap">
                      Hit %
                    </th>
                    <th className="py-2.5 pl-2.5 pr-4 font-medium text-right whitespace-nowrap">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--cw-border-subtle)]">
                  {filteredSessions.map((s) => {
                    const promptPool = s.inputTokens + s.cacheReadTokens + s.cacheWriteTokens;
                    const hitRate = promptPool > 0 ? (s.cacheReadTokens / promptPool) * 100 : 0;
                    return (
                      <tr
                        key={s.id}
                        className="group transition-colors hover:bg-[var(--cw-hover-bg)]"
                      >
                        <td className="py-2.5 pl-5 pr-3">
                          <div className="max-w-[230px] truncate font-medium text-[var(--cw-text)]">
                            {s.note}
                          </div>
                          <div className="mt-0.5 text-[11px] text-[var(--cw-text-muted)]">
                            {modelLabel(s.model, s.modelVersion)}
                            <span className="mx-1.5">·</span>
                            {SURFACE_META[s.surface].shortLabel}
                            <span className="mx-1.5">·</span>
                            {formatSessionTime(s.timestamp)}
                          </div>
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-mono text-[11.5px] text-[var(--cw-text-secondary)] tabular-nums whitespace-nowrap">
                          {formatTokens(s.inputTokens)} / {formatTokens(s.outputTokens)}
                        </td>
                        <td className="px-2.5 py-2.5 text-right font-mono text-[11.5px] text-[var(--cw-text-secondary)] tabular-nums whitespace-nowrap">
                          {formatTokens(s.cacheReadTokens + s.cacheWriteTokens)}
                        </td>
                        <td
                          className="px-2.5 py-2.5 text-right font-mono text-[11.5px] tabular-nums whitespace-nowrap"
                          style={{ color: 'var(--cw-cache)' }}
                        >
                          {hitRate.toFixed(0)}%
                        </td>
                        <td className="py-2.5 pl-2.5 pr-4 text-right">
                          <button
                            type="button"
                            onClick={() => onDeleteSession(s.id)}
                            aria-label={`Delete ${s.note}`}
                            style={{ borderRadius: 'calc(var(--cw-radius-control) - 1px)' }}
                            className="inline-flex h-7 w-7 items-center justify-center text-[var(--cw-text-faint)] transition-colors hover:bg-red-500/15 hover:text-red-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
