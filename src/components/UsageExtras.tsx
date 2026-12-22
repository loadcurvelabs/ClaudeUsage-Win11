import React from 'react';
import { formatCredits, formatPercent, formatResetMoment, getStatusFromPercent } from '../data/plans';
import type { ExtraUsage, ModelLimit, PaceForecast, StatusLevel } from '../types/claude';

function barColor(level: StatusLevel): string {
  if (level === 'critical') return 'var(--cw-critical)';
  if (level === 'warning') return 'var(--cw-warning)';
  return 'var(--cw-accent)';
}

/** Thin tick on a usage bar showing where even use would be right now. */
export function PaceMarker({ pace }: { pace: PaceForecast | null }) {
  if (!pace) return null;
  const left = Math.min(100, Math.max(0, pace.expectedPercent));
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute top-1/2 h-[calc(100%+6px)] w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full"
      style={{ left: `${left}%`, backgroundColor: 'var(--cw-text-secondary)', opacity: 0.85 }}
    />
  );
}

/** Short forecast text for a limit, plus a longer tooltip. */
export function describePace(
  pace: PaceForecast | null,
  now: number
): { text: string; tooltip: string; level: StatusLevel } | null {
  if (!pace) return null;
  const even = `Even use would be at ${Math.round(pace.expectedPercent)}% now.`;
  if (pace.state === 'idle') {
    return { text: 'No usage yet', tooltip: even, level: 'nominal' };
  }
  if (pace.limitAt !== null) {
    if (pace.limitAt <= now) {
      return { text: 'Limit reached', tooltip: even, level: 'critical' };
    }
    return {
      text: `Limit ~${formatResetMoment(pace.limitAt, now).replace(/^at /, '')}`,
      tooltip: `At the current rate you'll reach this limit ${formatResetMoment(pace.limitAt, now)}, before it resets. ${even}`,
      level: 'warning',
    };
  }
  return {
    text: 'Lasts to reset',
    tooltip: `At the current rate this limit lasts until it resets. ${even}`,
    level: 'nominal',
  };
}

export function PaceText({ pace, now }: { pace: PaceForecast | null; now: number }) {
  const info = describePace(pace, now);
  if (!info) return null;
  return (
    <span
      title={info.tooltip}
      className="tabular-nums whitespace-nowrap"
      style={{ color: info.level === 'nominal' ? undefined : barColor(info.level) }}
    >
      {info.text}
    </span>
  );
}

function LimitRow({
  label,
  percent,
  value,
  title,
}: {
  label: string;
  percent: number | null;
  value: string;
  title?: string;
}) {
  const level = getStatusFromPercent(percent ?? 0).level;
  return (
    <div className="flex items-center gap-2.5" title={title}>
      <span className="w-[134px] shrink-0 truncate text-[11.5px] text-[var(--cw-text-secondary)]">
        {label}
      </span>
      <div className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--cw-track-bg)]">
        {percent !== null && (
          <div
            className="h-full origin-left transition-transform duration-300 ease-out"
            style={{
              transform: `scaleX(${Math.min(1, percent / 100)})`,
              backgroundColor: barColor(level),
            }}
          />
        )}
      </div>
      <span className="shrink-0 text-right font-mono text-[11.5px] text-[var(--cw-text)] tabular-nums whitespace-nowrap">
        {value}
      </span>
    </div>
  );
}

/**
 * Per-model weekly caps and Extra Usage, shown only when the account reports them.
 */
export function ExtraLimitRows({
  modelLimits,
  extraUsage,
  now,
}: {
  modelLimits: ModelLimit[];
  extraUsage: ExtraUsage | null;
  now: number;
}) {
  if (modelLimits.length === 0 && !extraUsage) return null;
  return (
    <div className="space-y-1.5">
      {modelLimits.map((limit) => (
        <LimitRow
          key={limit.key}
          label={`${limit.label} weekly limit`}
          percent={limit.percent}
          value={formatPercent(limit.percent ?? 0)}
          title={
            limit.resetAt !== null && limit.resetAt > now
              ? `${limit.label} weekly limit · resets ${formatResetMoment(limit.resetAt, now)}`
              : `${limit.label} weekly limit`
          }
        />
      ))}
      {extraUsage && (
        <LimitRow
          label="Extra Usage"
          percent={extraUsage.percent}
          value={
            extraUsage.monthlyLimit !== null
              ? `${formatCredits(extraUsage.usedCredits, extraUsage.currency)} / ${formatCredits(extraUsage.monthlyLimit, extraUsage.currency)}`
              : formatCredits(extraUsage.usedCredits, extraUsage.currency)
          }
          title={
            extraUsage.outOfCredits
              ? 'Extra Usage spend this month · out of credits'
              : 'Extra Usage spend this month (paid usage beyond your plan)'
          }
        />
      )}
    </div>
  );
}
