import React, { useEffect, useRef, useState } from 'react';

interface ClaudeMarkProps {
  className?: string;
}

/**
 * Resting Claude starburst glyph (matches frame 5 of the Claude Code CLI indicator).
 */
export const ClaudeMark: React.FC<ClaudeMarkProps> = ({ className = 'w-5 h-5' }) => {
  return <ClaudeGlyphFrame frame={5} className={className} />;
};

interface ClaudeCodeSpinnerProps {
  active?: boolean;
  pulseKey?: number;
  className?: string;
}

const LOOP_SEQUENCE = [0, 1, 2, 3, 4, 5, 4, 3, 2, 1];
const PULSE_SEQUENCE = [0, 1, 2, 3, 4, 5, 4, 5];
const STEP_MS = 85;

/**
 * Replicates the stepped Claude Code CLI command-prompt indicator
 * (`· ✢ ✳ ✶ ✻ ✽ ✻ ✶ ✳ ✢`) using crisp vector glyphs so it renders
 * identically across all platforms without font-fallback jitter.
 */
export const ClaudeCodeSpinner: React.FC<ClaudeCodeSpinnerProps> = ({
  active = false,
  pulseKey = 0,
  className = 'w-5 h-5',
}) => {
  const [frame, setFrame] = useState<number>(5);
  const lastPulseRef = useRef<number>(pulseKey);

  // Continuous Claude Code CLI cycle while actively syncing
  useEffect(() => {
    if (!active) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      setFrame(5);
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
      setFrame(5);
    };
  }, [active]);

  // Single Claude Code CLI bloom sequence on data update / refresh completion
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
      setFrame(5);
      return;
    }

    let idx = 0;
    setFrame(PULSE_SEQUENCE[0]);
    const id = window.setInterval(() => {
      idx += 1;
      if (idx >= PULSE_SEQUENCE.length) {
        setFrame(5);
        window.clearInterval(id);
      } else {
        setFrame(PULSE_SEQUENCE[idx]);
      }
    }, STEP_MS);

    return () => {
      window.clearInterval(id);
      setFrame(5);
    };
  }, [active, pulseKey]);

  return <ClaudeGlyphFrame frame={frame} className={className} />;
};

function ClaudeGlyphFrame({ frame, className }: { frame: number; className: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Frame 0: · (compact center dot) */}
      {frame === 0 && <circle cx="12" cy="12" r="2.3" fill="currentColor" />}

      {/* Frame 1: ✢ (delicate 4-point teardrop cross) */}
      {frame === 1 && (
        <g stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
          <line x1="12" y1="6.2" x2="12" y2="17.8" />
          <line x1="6.2" y1="12" x2="17.8" y2="12" />
          <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
        </g>
      )}

      {/* Frame 2: ✳ (crisp 8-spoked asterisk) */}
      {frame === 2 && (
        <g stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
          <line x1="12" y1="4.4" x2="12" y2="19.6" />
          <line x1="4.4" y1="12" x2="19.6" y2="12" />
          <line x1="6.6" y1="6.6" x2="17.4" y2="17.4" />
          <line x1="17.4" y1="6.6" x2="6.6" y2="17.4" />
        </g>
      )}

      {/* Frame 3: ✶ (sharp 6-point star) */}
      {frame === 3 && (
        <g stroke="currentColor" strokeWidth="2.0" strokeLinecap="round">
          <line x1="12" y1="3.4" x2="12" y2="20.6" />
          <line x1="4.5" y1="7.7" x2="19.5" y2="16.3" />
          <line x1="19.5" y1="7.7" x2="4.5" y2="16.3" />
          <circle cx="12" cy="12" r="2.0" fill="currentColor" stroke="none" />
        </g>
      )}

      {/* Frame 4: ✻ (bold 6-petal asterisk bloom) */}
      {frame === 4 && (
        <g stroke="currentColor" strokeWidth="2.45" strokeLinecap="round">
          <line x1="12" y1="3.2" x2="12" y2="20.8" />
          <line x1="4.4" y1="7.6" x2="19.6" y2="16.4" />
          <line x1="19.6" y1="7.6" x2="4.4" y2="16.4" />
          <circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none" />
        </g>
      )}

      {/* Frame 5: ✽ (full 8-petal Claude Code starburst mark) */}
      {frame === 5 && (
        <g>
          <g stroke="currentColor" strokeWidth="2.15" strokeLinecap="round">
            <line x1="12" y1="2.6" x2="12" y2="8.2" />
            <line x1="12" y1="15.8" x2="12" y2="21.4" />
            <line x1="2.6" y1="12" x2="8.2" y2="12" />
            <line x1="15.8" y1="12" x2="21.4" y2="12" />
            <line x1="5.3" y1="5.3" x2="9.3" y2="9.3" />
            <line x1="14.7" y1="14.7" x2="18.7" y2="18.7" />
            <line x1="18.7" y1="5.3" x2="14.7" y2="9.3" />
            <line x1="9.3" y1="14.7" x2="5.3" y2="18.7" />
          </g>
          <circle cx="12" cy="12" r="2.3" fill="currentColor" />
        </g>
      )}
    </svg>
  );
}
