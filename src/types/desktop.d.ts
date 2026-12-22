import type { ExtraUsage, ModelLimit, PlanId, StatusLevel, UsageSession } from './claude';

export interface LocalLogsResult {
  rootFound: boolean;
  filesScanned: number;
  sessions: UsageSession[];
}

export interface TrayUpdatePayload {
  percent: number;
  windowLabel: string;
  tokenLabel: string;
  planId: PlanId;
  planName: string;
  statusLevel: StatusLevel;
  widgetPosition: 'left' | 'right';
  iconDataUrl?: string;
  /** Claude Code spinner frames for the tray icon, shown while a sync runs. */
  spinnerFrames?: string[];
}

export interface ClaudeAccountUsageResult {
  ok: boolean;
  reason?: string;
  message?: string;
  retryAfterSec?: number;
  method?: 'claude-session' | 'claude-code-oauth';
  accountLabel?: string;
  detectedPlan?: PlanId | null;
  fiveHourPercent?: number | null;
  fiveHourResetAt?: number | null;
  weeklyPercent?: number | null;
  weeklyResetAt?: number | null;
  modelLimits?: ModelLimit[];
  extraUsage?: ExtraUsage | null;
  fetchedAt?: number;
  /** True when the main process answered from its 60s cache without a request. */
  cached?: boolean;
  /** True when the PC is offline, so nothing was sent. */
  offline?: boolean;
  /** True when the request failed because no account route has a working sign-in. */
  signedOut?: boolean;
}

export interface ClaudeAuthStatus {
  hasWebSession: boolean;
  hasClaudeCodeOAuth: boolean;
  rateLimitedUntilMs: number;
}

export interface DesktopCommand {
  command:
    | 'set-plan'
    | 'manual-sync'
    | 'set-widget-position'
    | 'account-connected'
    | 'open-about'
    | 'sync-state';
  payload?: unknown;
}

export interface ClaudeWidgetDesktopAPI {
  isElectron: boolean;
  updateTray: (payload: TrayUpdatePayload) => void;
  toggleFlyout: () => void;
  openLogger: () => void;
  openLicenses: () => void;
  /** Opens the Loadcurve Labs website in the default browser. */
  openWebsite?: () => void;
  hideFlyout: () => void;
  /** Asks the main process to size the flyout window to this height (CSS px). */
  setFlyoutHeight?: (height: number) => void;
  showWidgetContextMenu: () => void;
  windowAction: (action: 'minimize' | 'maximize' | 'close') => void;
  readLocalLogs: () => Promise<LocalLogsResult>;
  getAuthStatus: () => Promise<ClaudeAuthStatus>;
  connectClaudeAccount: () => Promise<ClaudeAccountUsageResult>;
  disconnectClaudeAccount: () => Promise<{ ok: boolean; message?: string }>;
  fetchAccountUsage: () => Promise<ClaudeAccountUsageResult>;
  /** Shows a Windows notification; clicking it opens the flyout. */
  showNotification?: (payload: { title: string; body: string }) => void;
  onCommand: (callback: (cmd: DesktopCommand) => void) => () => void;
}

declare global {
  const __APP_VERSION__: string;
  interface Window {
    claudeWidgetDesktop?: ClaudeWidgetDesktopAPI;
  }
}
