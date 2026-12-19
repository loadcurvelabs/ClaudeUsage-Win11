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

/**
 * The exact glyphs Claude Code's "working" prompt cycles through, in order.
 * U+FE0E forces text (not emoji) presentation on Windows.
 */
export const CLAUDE_CODE_SPINNER_GLYPHS = ['·', '✢', '✳\uFE0E', '✶', '✻', '✽'];
/** Claude Code plays the glyphs forward, then back again. */
export const CLAUDE_CODE_SPINNER_SEQUENCE = [0, 1, 2, 3, 4, 5, 4, 3, 2, 1];
export const CLAUDE_CODE_SPINNER_STEP_MS = 120;
/** Font stack with good coverage of the Dingbats block on Windows, macOS and Linux. */
export const CLAUDE_CODE_GLYPH_FONT = '"Segoe UI Symbol", "Apple Symbols", "DejaVu Sans", "Noto Sans Symbols 2", sans-serif';

const LOOP_SEQUENCE = CLAUDE_CODE_SPINNER_SEQUENCE;
const PULSE_SEQUENCE = [0, 1, 2, 3, 4, 5, 4, 5];
const STEP_MS = CLAUDE_CODE_SPINNER_STEP_MS;

/**
 * The Claude Code "working" indicator: the same Unicode glyphs
 * (`· ✢ ✳ ✶ ✻ ✽ ✻ ✶ ✳ ✢`) at the same pace, drawn as centred SVG text
 * in a fixed box so swapping glyphs never shifts the layout.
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
    <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" className={className} aria-hidden="true">
      <text
        x="12"
        y="12.5"
        textAnchor="middle"
        dominantBaseline="central"
        fontSize="22"
        fontFamily={CLAUDE_CODE_GLYPH_FONT}
        fill="currentColor"
      >
        {CLAUDE_CODE_SPINNER_GLYPHS[frame] ?? CLAUDE_CODE_SPINNER_GLYPHS[5]}
      </text>
    </svg>
  );
}
