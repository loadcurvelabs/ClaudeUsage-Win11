/**
 * Pure, Electron-free helpers used by the main process.
 *
 * Everything here is deterministic and side-effect free (apart from the small
 * filesystem readers that take explicit paths), so it can be unit tested with
 * Vitest without launching Electron.
 */
const fs = require('fs');
const path = require('path');

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

function mapModelName(raw) {
  const s = String(raw || '').toLowerCase();
  if (s.includes('fable') || s.includes('mythos')) return 'fable';
  if (s.includes('opus')) return 'opus';
  if (s.includes('haiku')) return 'haiku';
  return 'sonnet';
}

const FAMILY_THEN_VERSION = /(?:fable|mythos|opus|sonnet|haiku)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/;
const VERSION_THEN_FAMILY = /claude-(\d{1,2})(?:-(\d{1,2}))?-(?:opus|sonnet|haiku)/;

/**
 * Reads the version out of a model id: `claude-opus-5-6` -> "5.6",
 * `claude-opus-4-20250514` -> "4", `claude-3-5-sonnet-20241022` -> "3.5".
 * Returns null when the id carries no version.
 */
function parseModelVersion(raw) {
  const s = String(raw || '').toLowerCase();
  const match = s.match(FAMILY_THEN_VERSION) || s.match(VERSION_THEN_FAMILY);
  if (!match) return null;
  return match[2] === undefined ? match[1] : `${match[1]}.${match[2]}`;
}

function toTokenCount(val) {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function extractTurnsFromContent(filePath, content, mtimeMs, cutoffMs) {
  const projectFolder = path.basename(path.dirname(filePath)) || 'Claude Code';
  const sessionBase = path.basename(filePath, '.jsonl').slice(0, 8);
  const lines = String(content || '').split(/\r?\n/);
  const turns = [];
  let fallbackIndex = 0;

  for (const line of lines) {
    if (!line || line[0] !== '{') continue;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (!obj || typeof obj !== 'object') continue;

    const msg = obj.message && typeof obj.message === 'object' ? obj.message : obj;
    const usage = msg.usage || obj.usage;
    if (!usage || typeof usage !== 'object') continue;

    const inputTokens = toTokenCount(usage.input_tokens);
    const outputTokens = toTokenCount(usage.output_tokens);
    const cacheReadTokens = toTokenCount(usage.cache_read_input_tokens);
    const cacheWriteTokens = toTokenCount(usage.cache_creation_input_tokens);
    if (inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens <= 0) continue;

    const ts = obj.timestamp ? Date.parse(obj.timestamp) : NaN;
    const timestamp = Number.isFinite(ts) ? ts : mtimeMs;
    if (cutoffMs !== null && timestamp < cutoffMs) continue;

    const msgKey = msg.id || obj.requestId || `${filePath}-line-${fallbackIndex++}`;
    turns.push({
      msgKey,
      sessionBase,
      projectFolder,
      timestamp,
      model: mapModelName(msg.model || obj.model),
      modelVersion: parseModelVersion(msg.model || obj.model),
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
    });
  }

  return turns;
}

function buildSessionsFromTurns(turnLists, cutoffMs) {
  // Deduplicate streaming/forked assistant turns globally by message.id across all files
  const globalTurns = new Map();
  for (const turns of turnLists) {
    for (const turn of turns) {
      if (turn.timestamp < cutoffMs) continue;
      const existing = globalTurns.get(turn.msgKey);
      // Keep the latest / highest output_tokens snapshot for streaming chunks of the same message
      if (!existing || turn.outputTokens >= existing.outputTokens) {
        globalTurns.set(turn.msgKey, turn);
      }
    }
  }

  // Bucket deduplicated turns by (session file + model version + 1-hour window) so multi-day
  // resumed sessions split accurately across Daily, 5-Hour, and 7-Day Trend windows.
  const buckets = new Map();
  for (const turn of globalTurns.values()) {
    const hourBucket = Math.floor(turn.timestamp / HOUR_MS);
    const modelKey = turn.modelVersion ? `${turn.model}-${turn.modelVersion}` : turn.model;
    const bucketKey = `${turn.sessionBase}::${modelKey}::${hourBucket}`;
    const prev = buckets.get(bucketKey) || {
      id: `local-${turn.sessionBase}-${modelKey}-${hourBucket}`,
      projectFolder: turn.projectFolder,
      model: turn.model,
      modelVersion: turn.modelVersion,
      timestamp: turn.timestamp,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      turns: 0,
    };
    prev.timestamp = Math.max(prev.timestamp, turn.timestamp);
    prev.inputTokens += turn.inputTokens;
    prev.outputTokens += turn.outputTokens;
    prev.cacheReadTokens += turn.cacheReadTokens;
    prev.cacheWriteTokens += turn.cacheWriteTokens;
    prev.turns += 1;
    buckets.set(bucketKey, prev);
  }

  const sessions = Array.from(buckets.values()).map((agg) => ({
    id: agg.id,
    timestamp: agg.timestamp,
    model: agg.model,
    modelVersion: agg.modelVersion,
    surface: 'code',
    inputTokens: agg.inputTokens,
    outputTokens: agg.outputTokens,
    cacheReadTokens: agg.cacheReadTokens,
    cacheWriteTokens: agg.cacheWriteTokens,
    note: `${agg.projectFolder.replace(/^-+/, '').slice(0, 36)} (${agg.turns} ${agg.turns === 1 ? 'turn' : 'turns'})`,
  }));

  sessions.sort((a, b) => b.timestamp - a.timestamp);
  return sessions;
}

/**
 * Parses the contents of Claude Code `.jsonl` session logs into per-session,
 * per-model, per-hour usage buckets.
 *
 * @param {Array<{ filePath: string, content: string, mtimeMs: number }>} files
 * @param {{ nowMs?: number, windowMs?: number }} [opts]
 */
function parseClaudeCodeLogs(files, opts = {}) {
  const nowMs = opts.nowMs ?? Date.now();
  const cutoffMs = nowMs - (opts.windowMs ?? SEVEN_DAYS_MS);
  const turnLists = files.map((file) =>
    extractTurnsFromContent(file.filePath, file.content, file.mtimeMs, cutoffMs)
  );
  return buildSessionsFromTurns(turnLists, cutoffMs);
}

function dedupeResolvedPaths(candidatePaths) {
  const seen = new Set();
  const unique = [];
  for (const p of candidatePaths) {
    if (!p) continue;
    const resolved = path.resolve(p);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(resolved);
  }
  return unique;
}

function collectRecentJsonlFiles(dir, cutoffMs, results = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectRecentJsonlFiles(fullPath, cutoffMs, results);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      try {
        const stat = fs.statSync(fullPath);
        if (stat.mtimeMs >= cutoffMs) {
          results.push({ filePath: fullPath, mtimeMs: stat.mtimeMs, size: stat.size });
        }
      } catch {
        // Skip unreadable files
      }
    }
  }
  return results;
}

async function collectRecentJsonlFilesAsync(dir, cutoffMs, results = []) {
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await collectRecentJsonlFilesAsync(fullPath, cutoffMs, results);
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      try {
        const stat = await fs.promises.stat(fullPath);
        if (stat.mtimeMs >= cutoffMs) {
          results.push({ filePath: fullPath, mtimeMs: stat.mtimeMs, size: stat.size });
        }
      } catch {
        // Skip unreadable files
      }
    }
  }
  return results;
}

/**
 * Reads local Claude Code session logs under the given roots (e.g. %USERPROFILE%\.claude\projects).
 * Makes ZERO network requests.
 */
function readClaudeCodeLogsFromRoots(candidateRoots, nowMs = Date.now()) {
  const cutoffMs = nowMs - SEVEN_DAYS_MS;
  const existingRoots = dedupeResolvedPaths(candidateRoots).filter((dir) => {
    try {
      return fs.existsSync(dir) && fs.statSync(dir).isDirectory();
    } catch {
      return false;
    }
  });

  if (existingRoots.length === 0) {
    return { rootFound: false, filesScanned: 0, sessions: [] };
  }

  const recentFiles = [];
  for (const root of existingRoots) {
    collectRecentJsonlFiles(root, cutoffMs, recentFiles);
  }

  const files = [];
  for (const info of recentFiles) {
    try {
      files.push({
        filePath: info.filePath,
        content: fs.readFileSync(info.filePath, 'utf8'),
        mtimeMs: info.mtimeMs,
      });
    } catch {
      // Skip unreadable files
    }
  }

  return {
    rootFound: true,
    filesScanned: recentFiles.length,
    sessions: parseClaudeCodeLogs(files, { nowMs }),
  };
}

/**
 * Async, non-blocking reader for local Claude Code session logs with an optional
 * per-file cache keyed by `(filePath, mtimeMs, size)` so unchanged `.jsonl` files
 * are not re-read or re-parsed on every sync.
 *
 * @param {Array<string | null | undefined>} candidateRoots
 * @param {number} [nowMs]
 * @param {Map<string, { mtimeMs: number, size: number, turns: Array<Record<string, unknown>> }> | null} [fileCache]
 */
async function readClaudeCodeLogsFromRootsAsync(
  candidateRoots,
  nowMs = Date.now(),
  fileCache = null
) {
  const cutoffMs = nowMs - SEVEN_DAYS_MS;
  const uniqueRoots = dedupeResolvedPaths(candidateRoots);
  const existingRoots = [];
  for (const dir of uniqueRoots) {
    try {
      const stat = await fs.promises.stat(dir);
      if (stat.isDirectory()) existingRoots.push(dir);
    } catch {
      // Root does not exist or is unreadable
    }
  }

  if (existingRoots.length === 0) {
    if (fileCache) fileCache.clear();
    return { rootFound: false, filesScanned: 0, sessions: [] };
  }

  const recentFiles = [];
  for (const root of existingRoots) {
    await collectRecentJsonlFilesAsync(root, cutoffMs, recentFiles);
  }

  const activePaths = new Set();
  const turnLists = [];

  for (const info of recentFiles) {
    activePaths.add(info.filePath);
    const cached = fileCache ? fileCache.get(info.filePath) : null;
    if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
      turnLists.push(cached.turns);
      continue;
    }
    try {
      const content = await fs.promises.readFile(info.filePath, 'utf8');
      // Parse without cutoff so cached turns stay accurate if nowMs advances slightly;
      // buildSessionsFromTurns applies the exact cutoffMs window.
      const turns = extractTurnsFromContent(info.filePath, content, info.mtimeMs, null);
      if (fileCache) {
        fileCache.set(info.filePath, { mtimeMs: info.mtimeMs, size: info.size, turns });
      }
      turnLists.push(turns);
    } catch {
      // Skip unreadable files
    }
  }

  if (fileCache) {
    for (const key of fileCache.keys()) {
      if (!activePaths.has(key)) fileCache.delete(key);
    }
  }

  return {
    rootFound: true,
    filesScanned: recentFiles.length,
    sessions: buildSessionsFromTurns(turnLists, cutoffMs),
  };
}

function detectPlanFromMeta(rawText) {
  const s = String(rawText || '').toLowerCase();
  if (!s.trim()) return null;
  if (/(?:^|[^a-z0-9])(20x|ultra|max[_-]?20x?)(?:$|[^a-z0-9])/.test(s)) return 'max_20x';
  if (/(?:^|[^a-z0-9])(5x|max[_-]?5x?)(?:$|[^a-z0-9])/.test(s)) return 'max_5x';
  // Match standalone "max" / "claude_max" without tripping on unrelated keys like "max_tokens"
  const withoutMaxFields = s.replace(
    /(?:^|[^a-z0-9])max[_-]?(?:tokens|output|input|context|length|retries|size|rate|limit)(?:$|[^a-z0-9])/g,
    ' '
  );
  if (/(?:^|[^a-z0-9])(?:claude[_-]?)?max(?:$|[^a-z0-9])/.test(withoutMaxFields)) return 'max_5x';
  if (/(?:^|[^a-z0-9])(?:claude[_-]?)?pro(?:$|[^a-z0-9])/.test(s)) return 'pro';
  return null;
}

/**
 * Reads Claude Code CLI OAuth credentials from the first readable candidate file.
 * Returns `{ accessToken, detectedPlan }`, `{ expired: true }` when a token exists
 * but has expired, or `null` when nothing usable is found.
 */
function readOAuthCredentialsFromFiles(candidates, nowMs = Date.now()) {
  let sawExpired = false;
  for (const filePath of candidates) {
    if (!filePath) continue;
    try {
      if (!fs.existsSync(filePath)) continue;
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const oauth = (raw && raw.claudeAiOauth) || raw;
      const accessToken = oauth && (oauth.accessToken || oauth.access);
      if (!accessToken || typeof accessToken !== 'string') continue;

      const expiresAt = Number(oauth.expiresAt || 0);
      if (expiresAt > 0 && nowMs > expiresAt - 60_000) {
        sawExpired = true;
        continue;
      }

      const detectedPlan = detectPlanFromMeta(
        `${oauth.rateLimitTier || ''} ${oauth.subscriptionType || ''}`
      );
      return { accessToken, detectedPlan };
    } catch {
      // Skip unreadable credentials files
    }
  }
  return sawExpired ? { expired: true } : null;
}

// ---------------------------------------------------------------------------
// Usage payload normalisation
//
// Both usage sources (claude.ai/api/organizations/{org}/usage and
// api.anthropic.com/api/oauth/usage) are undocumented, so the parser accepts a
// range of plausible shapes and reports `schema-changed` (with the keys it saw)
// instead of silently showing 0% when Anthropic changes the format.
// ---------------------------------------------------------------------------

const FIVE_HOUR_KEYS = ['five_hour', 'fiveHour', '5h', 'session'];
const SEVEN_DAY_KEYS = ['seven_day', 'sevenDay', 'weekly', 'week', '7d'];
const PERCENT_KEYS = ['utilization', 'used_percentage', 'usedPercentage', 'percent', 'percentage'];
const RESET_KEYS = ['resets_at', 'resetsAt', 'reset_at', 'resetAt'];

function parsePercentValue(val) {
  let n = val;
  if (typeof n === 'string' && n.trim() !== '') {
    n = Number(n.trim().replace(/%$/, ''));
  }
  if (typeof n === 'number' && Number.isFinite(n)) {
    return Math.min(100, Math.max(0, n));
  }
  return null;
}

function parseTimestamp(val) {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    // Heuristic: values below 1e12 are epoch seconds, otherwise epoch milliseconds.
    return val < 1e12 ? Math.round(val * 1000) : Math.round(val);
  }
  if (typeof val === 'string' && val) {
    if (/^\d+(\.\d+)?$/.test(val.trim())) return parseTimestamp(Number(val));
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function pickFirst(obj, keys) {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) return obj[key];
  }
  return undefined;
}

function findWindow(data, keys) {
  const direct = pickFirst(data, keys);
  if (direct && typeof direct === 'object') return direct;
  // Some payloads nest windows under a container such as `limits` or `usage`.
  for (const container of ['limits', 'usage', 'rate_limits', 'windows']) {
    const nested = pickFirst(data[container], keys);
    if (nested && typeof nested === 'object') return nested;
  }
  return null;
}

function readWindow(windowObj) {
  if (!windowObj) return { percent: null, resetAt: null };
  return {
    percent: parsePercentValue(pickFirst(windowObj, PERCENT_KEYS)),
    resetAt: parseTimestamp(pickFirst(windowObj, RESET_KEYS)),
  };
}

// Per-model weekly windows. Known keys get a friendly label; any other
// `seven_day_<name>` window is shown under its own name. Windows that are not a
// per-model cap are skipped.
const MODEL_WINDOW_LABELS = {
  seven_day_opus: 'Opus',
  seven_day_sonnet: 'Sonnet',
  seven_day_fable: 'Fable',
  seven_day_haiku: 'Haiku',
};
const NON_MODEL_WEEKLY_KEYS = new Set([
  'seven_day',
  'seven_day_oauth_apps',
  'seven_day_overage_included',
  'seven_day_cowork',
]);

function titleCase(raw) {
  return String(raw)
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ');
}

function hasUsefulWindow(win) {
  return win.percent !== null && (win.percent > 0 || win.resetAt !== null);
}

/**
 * Reads per-model weekly caps (e.g. Opus, Sonnet) from either a `limits` array
 * of `weekly_scoped` entries or top-level `seven_day_<model>` windows.
 * Returns `[{ key, label, percent, resetAt }]`, empty when the plan has none.
 */
function readModelLimits(data) {
  const out = [];
  const seen = new Set();

  const limits = Array.isArray(data.limits) ? data.limits : [];
  for (const entry of limits) {
    if (!entry || typeof entry !== 'object' || entry.kind !== 'weekly_scoped') continue;
    const model = entry.scope && typeof entry.scope === 'object' ? entry.scope.model : null;
    const name =
      (model && (model.display_name || model.displayName || model.name)) || entry.label || null;
    if (!name) continue;
    const win = {
      percent: parsePercentValue(pickFirst(entry, PERCENT_KEYS)),
      resetAt: parseTimestamp(pickFirst(entry, RESET_KEYS)),
    };
    if (!hasUsefulWindow(win)) continue;
    const key = `model:${String(name).toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, label: String(name), ...win });
  }
  if (out.length > 0) return out;

  for (const [rawKey, value] of Object.entries(data)) {
    if (!rawKey.startsWith('seven_day_') || NON_MODEL_WEEKLY_KEYS.has(rawKey)) continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const win = readWindow(value);
    if (!hasUsefulWindow(win)) continue;
    const label = MODEL_WINDOW_LABELS[rawKey] || titleCase(rawKey.slice('seven_day_'.length));
    const key = `model:${label.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, label, ...win });
  }
  return out;
}

function toFiniteNumber(val) {
  const n = typeof val === 'string' && val.trim() !== '' ? Number(val) : val;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

/**
 * Reads paid Extra Usage (overage credits) when the response includes it.
 * Credit amounts are in minor units (cents), as Claude reports them.
 * Returns null when Extra Usage is missing or turned off.
 */
function readExtraUsage(data) {
  const raw = data.extra_usage || data.extraUsage || data.overage || null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const enabled = raw.is_enabled ?? raw.isEnabled ?? raw.enabled;
  if (enabled === false) return null;

  const usedCredits = toFiniteNumber(raw.used_credits ?? raw.usedCredits);
  const monthlyLimit = toFiniteNumber(raw.monthly_limit ?? raw.monthlyLimit);
  if (usedCredits === null && monthlyLimit === null) return null;

  let percent = null;
  if (usedCredits !== null && monthlyLimit !== null && monthlyLimit > 0) {
    percent = Math.min(100, Math.max(0, (usedCredits / monthlyLimit) * 100));
  }
  const currency =
    typeof raw.currency === 'string' && /^[A-Za-z]{3}$/.test(raw.currency)
      ? raw.currency.toUpperCase()
      : 'USD';

  return {
    usedCredits: usedCredits ?? 0,
    monthlyLimit: monthlyLimit !== null && monthlyLimit > 0 ? monthlyLimit : null,
    currency,
    percent,
    outOfCredits: raw.out_of_credits === true || raw.outOfCredits === true,
  };
}

function normalizeUsageResponse(data, method, accountLabel, detectedPlan, nowMs = Date.now()) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, reason: 'invalid-payload' };
  }

  const fiveHourObj = findWindow(data, FIVE_HOUR_KEYS);
  const sevenDayObj = findWindow(data, SEVEN_DAY_KEYS);
  const fiveHour = readWindow(fiveHourObj);
  const weekly = readWindow(sevenDayObj);

  if (fiveHour.percent === null && weekly.percent === null) {
    // A window object with an explicit null utilisation means "no usage yet" (known shape).
    const knownButEmpty =
      (fiveHourObj && 'utilization' in fiveHourObj) || (sevenDayObj && 'utilization' in sevenDayObj);
    if (knownButEmpty) {
      return { ok: false, reason: 'empty-usage' };
    }
    return {
      ok: false,
      reason: 'schema-changed',
      message: `Unrecognised usage response (keys: ${Object.keys(data).slice(0, 12).join(', ') || 'none'})`,
    };
  }

  return {
    ok: true,
    method,
    accountLabel: accountLabel || 'Claude Account',
    detectedPlan: detectedPlan || null,
    fiveHourPercent: fiveHour.percent,
    fiveHourResetAt: fiveHour.resetAt,
    weeklyPercent: weekly.percent,
    weeklyResetAt: weekly.resetAt,
    modelLimits: readModelLimits(data),
    extraUsage: readExtraUsage(data),
    fetchedAt: nowMs,
  };
}

/**
 * Picks the organisation to read usage from. Prefers a chat-capable org.
 */
function pickActiveOrg(orgs) {
  if (!Array.isArray(orgs) || orgs.length === 0) return null;
  const valid = orgs.filter((o) => o && typeof o === 'object' && o.uuid);
  if (valid.length === 0) return null;
  return (
    valid.find((o) => Array.isArray(o.capabilities) && o.capabilities.includes('chat')) || valid[0]
  );
}

/**
 * Converts a Retry-After header value (seconds or HTTP date) into seconds, clamped to [1, 3600].
 * Falls back to 600s when the header is missing or unparseable.
 */
function parseRetryAfterSeconds(headerValue, nowMs = Date.now()) {
  if (headerValue) {
    const trimmed = String(headerValue).trim();
    if (/^\d+$/.test(trimmed)) {
      const sec = Number.parseInt(trimmed, 10);
      if (sec > 0) return Math.min(sec, 3600);
    } else {
      const dateMs = Date.parse(trimmed);
      if (Number.isFinite(dateMs)) {
        const sec = Math.ceil((dateMs - nowMs) / 1000);
        if (sec > 0) return Math.min(sec, 3600);
      }
    }
  }
  return 600;
}


/**
 * Wraps the account-usage fetch so the whole app makes at most one request at a
 * time and at most one per `minIntervalMs`, no matter how many windows ask:
 *  - concurrent callers share the in-flight request;
 *  - callers inside the interval get the last result (marked `cached: true`);
 *  - while the PC is offline nothing is sent, so that does not start the interval.
 */
function createUsageFetchGate(fetchFn, opts = {}) {
  const minIntervalMs = opts.minIntervalMs ?? 60_000;
  const now = opts.now ?? Date.now;
  const isOnline = opts.isOnline ?? (() => true);
  const onStart = opts.onStart ?? (() => {});
  const onEnd = opts.onEnd ?? (() => {});
  let inFlight = null;
  let last = null;

  function get() {
    if (inFlight) return inFlight;
    if (last && now() - last.at < minIntervalMs) {
      return Promise.resolve({ ...last.result, cached: true });
    }
    if (!isOnline()) {
      return Promise.resolve({ ok: false, reason: 'network-error', offline: true });
    }
    inFlight = (async () => {
      onStart();
      try {
        const result = await fetchFn();
        last = { at: now(), result };
        return result;
      } catch (err) {
        const result = {
          ok: false,
          reason: 'network-error',
          message: err instanceof Error ? err.message : 'Request failed',
        };
        last = { at: now(), result };
        return result;
      } finally {
        inFlight = null;
        onEnd();
      }
    })();
    return inFlight;
  }

  function seed(result) {
    last = { at: now(), result };
  }

  function reset() {
    last = null;
  }

  return { get, seed, reset };
}

/**
 * Failure reasons that mean a route has no working sign-in (as opposed to a
 * temporary problem such as a network error or an unexpected HTTP status).
 */
const SIGNED_OUT_REASONS = new Set(['not-signed-in', 'no-local-oauth', 'auth-expired', 'oauth-expired']);

function isSignedOutReason(reason) {
  return SIGNED_OUT_REASONS.has(reason);
}

/**
 * Picks the failure to report when both account routes (claude.ai session and
 * Claude Code OAuth) failed. The result carries `signedOut: true` only when
 * neither route has a working sign-in, so the UI can drop the last live reading.
 * Any other failure (network, HTTP error, changed format) keeps `signedOut` false.
 */
function pickAccountFailure(webResult, oauthResult) {
  const web = webResult || { ok: false, reason: 'not-signed-in' };
  const oauth = oauthResult || { ok: false, reason: 'no-local-oauth' };

  if (isSignedOutReason(web.reason) && isSignedOutReason(oauth.reason)) {
    // Prefer an expired sign-in over "never signed in": it tells the user to reconnect.
    for (const reason of ['auth-expired', 'oauth-expired']) {
      if (web.reason === reason) return { ...web, signedOut: true };
      if (oauth.reason === reason) return { ...oauth, signedOut: true };
    }
    return { ok: false, reason: 'not-signed-in', signedOut: true };
  }

  const priority = ['schema-changed', 'invalid-payload', 'network-error'];
  for (const reason of priority) {
    if (web.reason === reason) return { ...web, signedOut: false };
    if (oauth.reason === reason) return { ...oauth, signedOut: false };
  }
  const other = isSignedOutReason(web.reason) ? oauth : web;
  return { ...other, ok: false, signedOut: false };
}

/** Parses a JSON body. Returns undefined for invalid JSON; timeouts and network errors are rethrown. */
async function readJsonSafely(response) {
  try {
    return await response.json();
  } catch (err) {
    if (err && err.name === 'SyntaxError') return undefined;
    throw err;
  }
}

module.exports = {
  readJsonSafely,
  SEVEN_DAYS_MS,
  mapModelName,
  parseModelVersion,
  parseClaudeCodeLogs,
  dedupeResolvedPaths,
  readClaudeCodeLogsFromRoots,
  readClaudeCodeLogsFromRootsAsync,
  detectPlanFromMeta,
  readOAuthCredentialsFromFiles,
  parsePercentValue,
  parseTimestamp,
  normalizeUsageResponse,
  readModelLimits,
  readExtraUsage,
  pickActiveOrg,
  parseRetryAfterSeconds,
  createUsageFetchGate,
  isSignedOutReason,
  pickAccountFailure,
};
