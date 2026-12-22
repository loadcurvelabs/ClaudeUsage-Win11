import React, { useMemo, useRef, useState } from 'react';
import type { UsageHistoryPoint } from '../types/claude';

type RangeId = '24h' | '7d' | '30d';

const RANGES: Record<RangeId, { label: string; ms: number }> = {
  '24h': { label: '24h', ms: 24 * 60 * 60 * 1000 },
  '7d': { label: '7d', ms: 7 * 24 * 60 * 60 * 1000 },
  '30d': { label: '30d', ms: 30 * 24 * 60 * 60 * 1000 },
};

const WIDTH = 600;
const HEIGHT = 120;
/** Readings further apart than this are drawn as a gap (the app was closed). */
const GAP_MS = 3 * 60 * 60 * 1000;

function buildPath(
  points: Array<{ t: number; v: number }>,
  x: (t: number) => number,
  y: (v: number) => number
): string {
  let d = '';
  let prevT: number | null = null;
  for (const p of points) {
    const cmd = prevT === null || p.t - prevT > GAP_MS ? 'M' : 'L';
    d += `${cmd}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`;
    prevT = p.t;
  }
  return d;
}

function formatPointTime(t: number, range: RangeId): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: range === '24h' ? undefined : 'short',
    day: range === '30d' ? 'numeric' : undefined,
    month: range === '30d' ? 'short' : undefined,
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(t));
}

/**
 * Line chart of stored weekly (and 5-hour) usage readings.
 */
export function UsageHistoryChart({
  history,
  now,
  showFiveHour,
}: {
  history: UsageHistoryPoint[];
  now: number;
  showFiveHour: boolean;
}) {
  const [range, setRange] = useState<RangeId>('7d');
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  // Bucket the chart's right edge to 15s so 1-second UI ticks don't re-filter
  // thousands of points or rebuild SVG paths every second.
  const chartNow = Math.ceil(now / 15_000) * 15_000;
  const start = chartNow - RANGES[range].ms;
  const visible = useMemo(
    () => history.filter((p) => p.t >= start && p.t <= chartNow),
    [history, start, chartNow]
  );

  const x = (t: number) => ((t - start) / (chartNow - start)) * WIDTH;
  const y = (v: number) => HEIGHT - (Math.min(100, Math.max(0, v)) / 100) * HEIGHT;

  const { weeklyPath, fiveHourPath } = useMemo(() => {
    const xPos = (t: number) => ((t - start) / (chartNow - start)) * WIDTH;
    const yPos = (v: number) => HEIGHT - (Math.min(100, Math.max(0, v)) / 100) * HEIGHT;
    return {
      weeklyPath: buildPath(
        visible.map((p) => ({ t: p.t, v: p.weekly })),
        xPos,
        yPos
      ),
      fiveHourPath: showFiveHour
        ? buildPath(
            visible.filter((p) => p.fiveHour !== null).map((p) => ({ t: p.t, v: p.fiveHour as number })),
            xPos,
            yPos
          )
        : '',
    };
  }, [visible, start, chartNow, showFiveHour]);

  const hovered = hoverIndex !== null ? visible[hoverIndex] : null;

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || visible.length === 0) return;
    const t = start + ((e.clientX - rect.left) / rect.width) * (chartNow - start);
    let best = 0;
    for (let i = 1; i < visible.length; i++) {
      if (Math.abs(visible[i].t - t) < Math.abs(visible[best].t - t)) best = i;
    }
    setHoverIndex(best);
  };

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3 text-[11px] text-[var(--cw-text-muted)]">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="h-[3px] w-3 rounded-full bg-[var(--cw-accent)]" />
            Weekly
          </span>
          {showFiveHour && (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="h-[3px] w-3 rounded-full bg-[var(--cw-text-faint)]" />
              5-hour
            </span>
          )}
          <span className="truncate font-mono tabular-nums text-[var(--cw-text-secondary)]">
            {hovered
              ? `${formatPointTime(hovered.t, range)} · weekly ${Math.round(hovered.weekly)}%${
                  showFiveHour && hovered.fiveHour !== null ? ` · 5h ${Math.round(hovered.fiveHour)}%` : ''
                }${hovered.live ? '' : ' (estimate)'}`
              : ''}
          </span>
        </div>
        <div
          className="flex shrink-0 items-center gap-0.5 bg-[var(--cw-well-bg)] p-0.5"
          style={{ borderRadius: 'var(--cw-radius-control)' }}
        >
          {(Object.keys(RANGES) as RangeId[]).map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setRange(id);
                setHoverIndex(null);
              }}
              style={{ borderRadius: 'calc(var(--cw-radius-control) - 2px)' }}
              className={`px-2 py-0.5 text-[11px] font-medium transition-colors ${
                range === id
                  ? 'bg-[var(--cw-active-bg)] text-[var(--cw-text)] shadow-sm'
                  : 'text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
              }`}
            >
              {RANGES[id].label}
            </button>
          ))}
        </div>
      </div>

      <div className="relative mt-2">
        {visible.length < 2 ? (
          <div
            className="flex h-[96px] items-center justify-center border border-dashed border-[var(--cw-border-subtle)] px-4 text-center text-[11.5px] text-[var(--cw-text-muted)]"
            style={{ borderRadius: 'var(--cw-radius-control)' }}
          >
            History builds up as the widget syncs. Readings are kept on this PC for 30 days.
          </div>
        ) : (
          <svg
            ref={svgRef}
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            preserveAspectRatio="none"
            className="block h-[96px] w-full"
            role="img"
            aria-label={`Usage history, last ${RANGES[range].label}`}
            onMouseMove={onMove}
            onMouseLeave={() => setHoverIndex(null)}
          >
            {[25, 50, 75, 100].map((v) => (
              <line
                key={v}
                x1={0}
                x2={WIDTH}
                y1={y(v)}
                y2={y(v)}
                stroke="var(--cw-border-subtle)"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
                strokeDasharray={v === 100 ? undefined : '3 4'}
              />
            ))}
            {fiveHourPath && (
              <path
                d={fiveHourPath}
                fill="none"
                stroke="var(--cw-text-faint)"
                strokeWidth={1.25}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
              />
            )}
            <path
              d={weeklyPath}
              fill="none"
              stroke="var(--cw-accent)"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
            {hovered && (
              <line
                x1={x(hovered.t)}
                x2={x(hovered.t)}
                y1={0}
                y2={HEIGHT}
                stroke="var(--cw-text-muted)"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
        )}
      </div>
    </div>
  );
}
