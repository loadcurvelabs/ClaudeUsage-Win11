import { StatusLevel } from '../types/claude';
import { USAGE_MARK_FRAMES } from '../components/UsageMark';

/**
 * Renders a crisp 32x32 HiDPI PNG badge for the Windows 11 System Tray icon
 * displaying the live usage percentage with a semantic progress ring.
 */
export function renderTrayIconDataUrl(
  percent: number,
  statusLevel: StatusLevel,
  spinnerFrame: number | null = null
): string | undefined {
  const isSyncing = spinnerFrame !== null;
  if (typeof document === 'undefined') return undefined;

  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return undefined;

  const clamped = Math.min(100, Math.max(0, Math.round(percent)));
  const accent =
    statusLevel === 'critical'
      ? '#EF4444'
      : statusLevel === 'warning'
        ? '#F59E0B'
        : '#E08B68';

  // Dark rounded square backdrop for legibility on both light & dark Win11 taskbars
  const r = 7;
  ctx.fillStyle = '#14171D';
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.lineTo(size - r, 0);
  ctx.quadraticCurveTo(size, 0, size, r);
  ctx.lineTo(size, size - r);
  ctx.quadraticCurveTo(size, size, size - r, size);
  ctx.lineTo(r, size);
  ctx.quadraticCurveTo(0, size, 0, size - r);
  ctx.lineTo(0, r);
  ctx.quadraticCurveTo(0, 0, r, 0);
  ctx.closePath();
  ctx.fill();

  // Subtle top progress bar strip along the bottom edge
  const barPad = 4;
  const barWidth = size - barPad * 2;
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(barPad, size - 6, barWidth, 3);
  ctx.fillStyle = accent;
  ctx.fillRect(barPad, size - 6, Math.max(2, Math.round((barWidth * clamped) / 100)), 3);

  // Percentage number, or the two usage bars while syncing
  ctx.fillStyle = isSyncing ? accent : '#F9FAFB';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (isSyncing) {
    const [upper, lower] = USAGE_MARK_FRAMES[spinnerFrame] ?? USAGE_MARK_FRAMES[0];
    [upper, lower].forEach((fill, row) => {
      const y = 6 + row * 9;
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(barPad, y, barWidth, 5);
      ctx.fillStyle = accent;
      ctx.fillRect(barPad, y, Math.round(barWidth * fill), 5);
    });
  } else {
    const text = clamped >= 100 ? '99+' : String(clamped);
    ctx.font =
      text.length >= 3
        ? '700 11px "Segoe UI", Consolas, monospace'
        : '700 15px "Segoe UI", Consolas, monospace';
    ctx.fillText(text, size / 2, 13);
  }

  return canvas.toDataURL('image/png');
}

/** The frames of the syncing animation as tray icons, in order. */
export function renderTraySpinnerFrames(percent: number, statusLevel: StatusLevel): string[] {
  const frames: string[] = [];
  for (let i = 0; i < USAGE_MARK_FRAMES.length; i++) {
    const url = renderTrayIconDataUrl(percent, statusLevel, i);
    if (url) frames.push(url);
  }
  return frames;
}
