import type { PlanId, StatusLevel, UsageSession } from './claude';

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
  fetchedAt?: number;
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
    | 'account-disconnected'
    | 'open-about';
  payload?: unknown;
}

export interface ClaudeWidgetDesktopAPI {
  isElectron: boolean;
  updateTray: (payload: TrayUpdatePayload) => void;
  toggleFlyout: () => void;
  openLogger: () => void;
  hideFlyout: () => void;
  showWidgetContextMenu: () => void;
  windowAction: (action: 'minimize' | 'maximize' | 'close') => void;
  readLocalLogs: () => Promise<LocalLogsResult>;
  getAuthStatus: () => Promise<ClaudeAuthStatus>;
  connectClaudeAccount: () => Promise<ClaudeAccountUsageResult>;
  disconnectClaudeAccount: () => Promise<{ ok: boolean; message?: string }>;
  fetchAccountUsage: () => Promise<ClaudeAccountUsageResult>;
  onCommand: (callback: (cmd: DesktopCommand) => void) => () => void;
}

declare global {
  const __APP_VERSION__: string;
  interface Window {
    claudeWidgetDesktop?: ClaudeWidgetDesktopAPI;
  }
}
