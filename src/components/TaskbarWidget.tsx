import React from 'react';
import { AlertCircle, AlertTriangle } from 'lucide-react';
import { formatPercent, formatTokens } from '../data/plans';
import { DerivedUsageMetrics } from '../types/claude';
import { ClaudeCodeSpinner } from './ClaudeMark';

interface TaskbarWidgetProps {
  metrics: DerivedUsageMetrics;
  isOpen: boolean;
  isSyncing: boolean;
  refreshPulseKey: number;
  transparentTaskbar?: boolean;
  onToggle: () => void;
}

export const TaskbarWidget: React.FC<TaskbarWidgetProps> = ({
  metrics,
  isOpen,
  isSyncing,
  refreshPulseKey,
  transparentTaskbar = false,
  onToggle,
}) => {
  const {
    primaryTaskbarPercent,
    primaryTaskbarWindowLabel,
    taskbarTokenCount,
    taskbarTokenWindowLabel,
    primaryStatusLevel,
  } = metrics;
  const clamped = Math.min(100, Math.max(0, primaryTaskbarPercent));

  const accentBarColor =
    primaryStatusLevel === 'critical'
      ? 'var(--cw-critical)'
      : primaryStatusLevel === 'warning'
        ? 'var(--cw-warning)'
        : 'var(--cw-accent)';

  const iconColor =
    primaryStatusLevel === 'critical'
      ? 'var(--cw-critical)'
      : primaryStatusLevel === 'warning'
        ? 'var(--cw-warning)'
        : 'var(--cw-accent-soft)';

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={isOpen}
      aria-label={`Claude usage ${formatPercent(clamped)} (${primaryTaskbarWindowLabel}), ${formatTokens(taskbarTokenCount)} ${taskbarTokenWindowLabel} tokens. Click to toggle details.`}
      style={{
        borderRadius: 'var(--cw-radius-control)',
        textShadow: transparentTaskbar ? 'var(--cw-desktop-shadow)' : undefined,
      }}
      className={`group relative flex h-10 shrink-0 items-center gap-2.5 px-2.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cw-accent)] ${
        isOpen
          ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)]'
          : transparentTaskbar
            ? 'bg-transparent border border-transparent text-[var(--cw-text)] hover:border-[var(--cw-border-subtle)] hover:bg-[var(--cw-hover-bg)] active:bg-[var(--cw-hover-strong)]'
            : 'text-[var(--cw-text)] hover:bg-[var(--cw-hover-bg)] active:bg-[var(--cw-hover-strong)]'
      }`}
    >
      {/* Left emblem: Claude Code CLI stepped spark indicator on data refresh */}
      <div
        className="relative flex h-6 w-6 shrink-0 items-center justify-center"
        style={{ color: iconColor }}
      >
        <ClaudeCodeSpinner
          active={isSyncing}
          pulseKey={refreshPulseKey}
          className="h-[19px] w-[19px]"
        />
      </div>

      {/* Numeric percentage + token usage (5h or Daily for Ultra) + micro bar */}
      <div className="flex flex-col justify-center leading-none">
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <span className="font-mono text-[13px] font-semibold tracking-tight text-[var(--cw-text)] tabular-nums">
            {formatPercent(clamped)}
          </span>
          {primaryStatusLevel === 'critical' && (
            <AlertCircle
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: 'var(--cw-critical)' }}
              aria-label="Limit alert"
            />
          )}
          {primaryStatusLevel === 'warning' && (
            <AlertTriangle
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: 'var(--cw-warning)' }}
              aria-label="High usage warning"
            />
          )}
          <span className="text-[11px] text-[var(--cw-text-faint)]" aria-hidden="true">
            ·
          </span>
          <span className="font-mono text-[11.5px] font-medium text-[var(--cw-text-secondary)] tabular-nums">
            {formatTokens(taskbarTokenCount)}
          </span>
          <span className="text-[10.5px] text-[var(--cw-text-muted)]">
            {taskbarTokenWindowLabel}
          </span>
        </div>

        <div className="mt-1 flex items-center gap-1.5 whitespace-nowrap">
          <div className="h-[3px] w-12 overflow-hidden rounded-full bg-[var(--cw-track-bg)]">
            <div
              className="h-full origin-left transition-transform duration-200 ease-out"
              style={{
                transform: `scaleX(${clamped / 100})`,
                backgroundColor: accentBarColor,
              }}
            />
          </div>
          <span className="text-[10.5px] font-medium text-[var(--cw-text-muted)]">
            {primaryTaskbarWindowLabel}
          </span>
        </div>
      </div>

      {/* Authentic Windows 11 active indicator line at bottom of taskbar item */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-[2px] left-1/2 h-[2.5px] -translate-x-1/2 rounded-full transition-all duration-150 ${
          isOpen
            ? 'w-5 bg-[var(--cw-accent)]'
            : 'w-2 bg-[var(--cw-text-faint)] opacity-0 group-hover:opacity-100'
        }`}
      />
    </button>
  );
};
