import React from 'react';
import {
  BatteryCharging,
  Folder,
  Search,
  Terminal,
  Volume2,
  Wifi,
} from 'lucide-react';
import { DerivedUsageMetrics, PlanId } from '../types/claude';
import { ClaudeMark } from './ClaudeMark';
import { TaskbarWidget } from './TaskbarWidget';

interface WindowsTaskbarProps {
  metrics: DerivedUsageMetrics;
  now: number;
  widgetPosition: 'left' | 'right';
  isFlyoutOpen: boolean;
  isLoggerOpen: boolean;
  isStartOpen: boolean;
  isSyncing: boolean;
  refreshPulseKey: number;
  onToggleFlyout: () => void;
  onToggleLogger: () => void;
  onToggleStart: () => void;
  onQuickLogCode: () => void;
  onOpenFilesHint: () => void;
  onSelectPlan: (planId: PlanId) => void;
}

export const WindowsTaskbar: React.FC<WindowsTaskbarProps> = ({
  metrics,
  now,
  widgetPosition,
  isFlyoutOpen,
  isLoggerOpen,
  isStartOpen,
  isSyncing,
  refreshPulseKey,
  onToggleFlyout,
  onToggleLogger,
  onToggleStart,
  onQuickLogCode,
  onOpenFilesHint,
}) => {
  const dateObj = new Date(now);
  const timeStr = dateObj.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
  const dateStr = dateObj.toLocaleDateString(undefined, {
    month: 'numeric',
    day: 'numeric',
    year: 'numeric',
  });

  const widgetEl = (
    <TaskbarWidget
      metrics={metrics}
      isOpen={isFlyoutOpen}
      isSyncing={isSyncing}
      refreshPulseKey={refreshPulseKey}
      onToggle={onToggleFlyout}
    />
  );

  return (
    <footer
      aria-label="Windows 11 Taskbar"
      className="win11-taskbar fixed inset-x-0 bottom-0 z-50 flex h-[48px] items-center justify-between border-t border-[var(--cw-border)] px-3 text-[var(--cw-text)] select-none"
    >
      {/* Left Taskbar Zone: Windows 11 Widget Slot (default) */}
      <div className="flex min-w-[200px] items-center justify-start">
        {widgetPosition === 'left' ? widgetEl : null}
      </div>

      {/* Center Taskbar Zone: Windows 11 Centered App Dock */}
      <nav aria-label="Pinned taskbar apps" className="flex items-center gap-1">
        {/* Windows 11 Start Button */}
        <button
          type="button"
          onClick={onToggleStart}
          aria-expanded={isStartOpen}
          aria-label="Start"
          title="Start — Plan & theme shortcuts"
          style={{ borderRadius: 'var(--cw-radius-control)' }}
          className={`flex h-10 w-10 items-center justify-center transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cw-accent)] ${
            isStartOpen
              ? 'bg-[var(--cw-active-bg)]'
              : 'hover:bg-[var(--cw-hover-bg)] active:bg-[var(--cw-hover-strong)]'
          }`}
        >
          <svg
            viewBox="0 0 20 20"
            className="h-[19px] w-[19px]"
            aria-hidden="true"
          >
            <rect x="1.5" y="1.5" width="7.8" height="7.8" rx="1" fill="#60CDFF" />
            <rect x="10.7" y="1.5" width="7.8" height="7.8" rx="1" fill="#4CC2FF" />
            <rect x="1.5" y="10.7" width="7.8" height="7.8" rx="1" fill="#4CC2FF" />
            <rect x="10.7" y="10.7" width="7.8" height="7.8" rx="1" fill="#28A8EA" />
          </svg>
        </button>

        {/* Search shortcut -> opens Logger */}
        <button
          type="button"
          onClick={onToggleLogger}
          aria-label="Search usage logs"
          title="Open Usage Logger & Search"
          style={{ borderRadius: 'var(--cw-radius-control)' }}
          className="hidden sm:flex h-10 w-10 items-center justify-center text-[var(--cw-text-secondary)] transition-colors duration-150 hover:bg-[var(--cw-hover-bg)] hover:text-[var(--cw-text)] active:bg-[var(--cw-hover-strong)]"
        >
          <Search className="h-[17px] w-[17px]" />
        </button>

        {/* Pinned Claude Usage Logger App */}
        <button
          type="button"
          onClick={onToggleLogger}
          aria-pressed={isLoggerOpen}
          aria-label="Claude Usage Logger"
          title="Claude Usage Logger"
          style={{
            borderRadius: 'var(--cw-radius-control)',
            color: isLoggerOpen ? 'var(--cw-accent-soft)' : 'var(--cw-accent)',
          }}
          className={`relative flex h-10 w-10 items-center justify-center transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cw-accent)] ${
            isLoggerOpen ? 'bg-[var(--cw-active-bg)]' : 'hover:bg-[var(--cw-hover-bg)]'
          }`}
        >
          <ClaudeMark className="h-5 w-5" />
          <span
            aria-hidden="true"
            className={`absolute bottom-[2px] left-1/2 h-[2.5px] -translate-x-1/2 rounded-full transition-all duration-150 ${
              isLoggerOpen ? 'w-4 bg-[var(--cw-accent)]' : 'w-1.5 bg-[var(--cw-text-faint)]'
            }`}
          />
        </button>

        {/* Terminal -> Quick log a Claude Code session */}
        <button
          type="button"
          onClick={onQuickLogCode}
          aria-label="Quick log Claude Code session"
          title="Quick log a Claude Code session"
          style={{ borderRadius: 'var(--cw-radius-control)' }}
          className="hidden md:flex h-10 w-10 items-center justify-center text-[var(--cw-text-secondary)] transition-colors duration-150 hover:bg-[var(--cw-hover-bg)] hover:text-[var(--cw-text)] active:bg-[var(--cw-hover-strong)]"
        >
          <Terminal className="h-[18px] w-[18px]" />
        </button>

        {/* Explorer -> Focus Usage Logger */}
        <button
          type="button"
          onClick={onOpenFilesHint}
          aria-label="Browse session history"
          title="Open Session History"
          style={{ borderRadius: 'var(--cw-radius-control)' }}
          className="hidden md:flex h-10 w-10 items-center justify-center text-amber-500 transition-colors duration-150 hover:bg-[var(--cw-hover-bg)] active:bg-[var(--cw-hover-strong)]"
        >
          <Folder className="h-[18px] w-[18px]" />
        </button>
      </nav>

      {/* Right Taskbar Zone: Optional Right Widget Slot + System Tray + Live Clock */}
      <div className="flex min-w-[200px] items-center justify-end gap-1.5">
        {widgetPosition === 'right' ? widgetEl : null}

        <button
          type="button"
          onClick={onToggleFlyout}
          title="System tray · Toggle Claude Usage tile"
          style={{ borderRadius: 'var(--cw-radius-control)' }}
          className="hidden sm:flex h-10 items-center gap-2 px-2 text-[var(--cw-text-secondary)] transition-colors hover:bg-[var(--cw-hover-bg)] hover:text-[var(--cw-text)]"
        >
          <Wifi className="h-3.5 w-3.5" />
          <Volume2 className="h-3.5 w-3.5" />
          <BatteryCharging className="h-4 w-4" />
        </button>

        <div
          style={{ borderRadius: 'var(--cw-radius-control)' }}
          className="flex h-10 flex-col items-end justify-center px-2 text-right leading-[1.2] text-[var(--cw-text)]"
        >
          <span className="font-mono text-[11.5px] font-medium tabular-nums">{timeStr}</span>
          <span className="font-mono text-[10.5px] text-[var(--cw-text-muted)] tabular-nums">
            {dateStr}
          </span>
        </div>
      </div>
    </footer>
  );
};
