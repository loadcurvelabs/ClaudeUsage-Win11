import React, { useEffect, useRef, useState } from 'react';

interface UsageMarkProps {
  className?: string;
}

/** The app's mark: the two usage bars of assets/icon.svg. */
export const UsageMark: React.FC<UsageMarkProps> = ({ className = 'w-5 h-5' }) => {
  return <UsageBarsFrame frame={USAGE_MARK_REST_FRAME} className={className} />;
};

interface UsageSpinnerProps {
  active?: boolean;
  pulseKey?: number;
  className?: string;
}

/** How full the two bars are in each frame, as [upper, lower]; the last frame is the resting mark. */
export const USAGE_MARK_FRAMES: ReadonlyArray<readonly [number, number]> = [
  [0.25, 0.25],
  [0.34, 0.28],
  [0.43, 0.3],
  [0.52, 0.33],
  [0.61, 0.35],
  [0.7, 0.38],
];
export const USAGE_MARK_REST_FRAME = USAGE_MARK_FRAMES.length - 1;
/** The bars fill, then empty again. */
export const USAGE_MARK_SEQUENCE = [0, 1, 2, 3, 4, 5, 4, 3, 2, 1];
export const USAGE_MARK_STEP_MS = 120;

const LOOP_SEQUENCE = USAGE_MARK_SEQUENCE;
const PULSE_SEQUENCE = [0, 1, 2, 3, 4, 5, 4, 5];
const STEP_MS = USAGE_MARK_STEP_MS;

/** The mark while syncing: its bars fill and empty in a fixed box, so the layout never shifts. */
export const UsageSpinner: React.FC<UsageSpinnerProps> = ({
  active = false,
  pulseKey = 0,
  className = 'w-5 h-5',
}) => {
  const [frame, setFrame] = useState<number>(USAGE_MARK_REST_FRAME);
  const lastPulseRef = useRef<number>(pulseKey);

  // Continuous cycle while actively syncing
  useEffect(() => {
    if (!active) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      setFrame(USAGE_MARK_REST_FRAME);
      return;
    }

    let step = 0;
    setFrame(LOOP_SEQUENCE[0]);
    const id = window.setInterval(() => {
      step = (step + 1) % LOOP_SEQUENCE.length;
      setFrame(LOOP_SEQUENCE[step]);
    }, STEP_MS);

    return () => {
      window.clearInterval(id);
      setFrame(USAGE_MARK_REST_FRAME);
    };
  }, [active]);

  // Single fill on data update / refresh completion
  useEffect(() => {
    if (active) {
      lastPulseRef.current = pulseKey;
      return;
    }
    if (pulseKey === 0 || pulseKey === lastPulseRef.current) return;
    lastPulseRef.current = pulseKey;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      setFrame(USAGE_MARK_REST_FRAME);
      return;
    }

    let idx = 0;
    setFrame(PULSE_SEQUENCE[0]);
    const id = window.setInterval(() => {
      idx += 1;
      if (idx >= PULSE_SEQUENCE.length) {
        setFrame(USAGE_MARK_REST_FRAME);
        window.clearInterval(id);
      } else {
        setFrame(PULSE_SEQUENCE[idx]);
      }
    }, STEP_MS);

    return () => {
      window.clearInterval(id);
      setFrame(USAGE_MARK_REST_FRAME);
    };
  }, [active, pulseKey]);

  return <UsageBarsFrame frame={frame} className={className} />;
};

function UsageBarsFrame({ frame, className }: { frame: number; className: string }) {
  const [upper, lower] = USAGE_MARK_FRAMES[frame] ?? USAGE_MARK_FRAMES[USAGE_MARK_REST_FRAME];
  return (
    <svg
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      fill="currentColor"
      aria-hidden="true"
    >
      <rect x="1" y="4.5" width="22" height="5.5" rx="2.75" opacity="0.28" />
      <rect x="1" y="4.5" width={22 * upper} height="5.5" rx="2.75" />
      <rect x="1" y="14" width="22" height="5.5" rx="2.75" opacity="0.28" />
      <rect x="1" y="14" width={22 * lower} height="5.5" rx="2.75" opacity="0.7" />
    </svg>
  );
}
