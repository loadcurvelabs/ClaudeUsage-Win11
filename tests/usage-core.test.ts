import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import core from '../electron/usage-core.cjs';

const {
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
  pickActiveOrg,
  parseRetryAfterSeconds,
  readJsonSafely,
} = core;

const NOW = Date.parse('2026-12-18T12:00:00Z');
const HOUR = 3_600_000;

function line(obj: unknown) {
  return JSON.stringify(obj);
}

function assistantTurn(id: string, ts: number, usage: Record<string, number>, model = 'claude-opus-5-5') {
  return line({ timestamp: new Date(ts).toISOString(), message: { id, model, usage } });
}

describe('mapModelName', () => {
  it('maps model ids to families', () => {
    expect(mapModelName('claude-opus-5-6')).toBe('opus');
    expect(mapModelName('claude-opus-5-5')).toBe('opus');
    expect(mapModelName('claude-sonnet-5-6')).toBe('sonnet');
    expect(mapModelName('claude-haiku-5-5')).toBe('haiku');
    expect(mapModelName('claude-fable-5-2')).toBe('fable');
    expect(mapModelName('claude-sonnet-5-5')).toBe('sonnet');
    expect(mapModelName(undefined)).toBe('sonnet');
  });
});

describe('parseModelVersion', () => {
  it.each([
    ['claude-opus-5-6', '5.6'],
    ['claude-opus-5-6[1m]', '5.6'],
    ['claude-sonnet-5-6', '5.6'],
    ['claude-fable-5', '5'],
    ['claude-opus-6-12', '6.12'],
    ['claude-haiku-4-5-20251001', '4.5'],
    ['claude-opus-4-20250514', '4'],
    ['claude-opus-4-5@20251101', '4.5'],
    ['us.anthropic.claude-opus-4-1-20250805-v1:0', '4.1'],
    ['claude-3-5-sonnet-20241022', '3.5'],
    ['opus', null],
    ['<synthetic>', null],
    [undefined, null],
  ])('reads %s as %s', (id, version) => {
    expect(parseModelVersion(id)).toBe(version);
  });
});

describe('parseClaudeCodeLogs', () => {
  const filePath = path.join('projects', '-home-me-app', 'abcdef1234.jsonl');

  it('deduplicates streaming chunks by message id, keeping the largest output', () => {
    const content = [
      assistantTurn('msg_1', NOW - HOUR, { input_tokens: 10, output_tokens: 5 }),
      assistantTurn('msg_1', NOW - HOUR, { input_tokens: 10, output_tokens: 50 }),
      assistantTurn('msg_1', NOW - HOUR, { input_tokens: 10, output_tokens: 20 }),
    ].join('\n');
    const sessions = parseClaudeCodeLogs([{ filePath, content, mtimeMs: NOW }], { nowMs: NOW });
    expect(sessions).toHaveLength(1);
    expect(sessions[0].inputTokens).toBe(10);
    expect(sessions[0].outputTokens).toBe(50);
    expect(sessions[0].note).toContain('(1 turn)');
  });

  it('deduplicates the same message across files', () => {
    const content = assistantTurn('msg_x', NOW - HOUR, { input_tokens: 100, output_tokens: 1 });
    const sessions = parseClaudeCodeLogs(
      [
        { filePath, content, mtimeMs: NOW },
        { filePath: filePath.replace('abcdef', 'zzzzzz'), content, mtimeMs: NOW },
      ],
      { nowMs: NOW }
    );
    const total = sessions.reduce((sum: number, s: { inputTokens: number }) => sum + s.inputTokens, 0);
    expect(total).toBe(100);
  });

  it('counts turns without ids separately when file names share a prefix', () => {
    const turn = (tokens: number) =>
      line({
        timestamp: new Date(NOW - HOUR).toISOString(),
        message: { model: 'claude-opus-5-5', usage: { input_tokens: tokens, output_tokens: 1 } },
      });
    const dir = path.join('projects', '-home-me-app');
    const sessions = parseClaudeCodeLogs(
      [
        { filePath: path.join(dir, 'agent-a1xxxx.jsonl'), content: turn(100), mtimeMs: NOW },
        { filePath: path.join(dir, 'agent-a1yyyy.jsonl'), content: turn(200), mtimeMs: NOW },
      ],
      { nowMs: NOW }
    );
    const total = sessions.reduce((sum: number, s: { inputTokens: number }) => sum + s.inputTokens, 0);
    expect(total).toBe(300);
  });

  it('buckets turns by model and hour, newest first', () => {
    const content = [
      assistantTurn('a', NOW - 3 * HOUR, { input_tokens: 1, output_tokens: 1 }),
      assistantTurn('b', NOW - 3 * HOUR + 60_000, { input_tokens: 2, output_tokens: 2 }),
      assistantTurn('c', NOW - HOUR, { input_tokens: 4, output_tokens: 4 }),
      assistantTurn('d', NOW - HOUR, { input_tokens: 8, output_tokens: 8 }, 'claude-haiku-5-5'),
    ].join('\n');
    const sessions = parseClaudeCodeLogs([{ filePath, content, mtimeMs: NOW }], { nowMs: NOW });
    expect(sessions).toHaveLength(3);
    expect(sessions[0].timestamp).toBeGreaterThanOrEqual(sessions[1].timestamp);
    const older = sessions.find((s: { inputTokens: number }) => s.inputTokens === 3);
    expect(older?.note).toContain('(2 turns)');
  });

  it('keeps versions of the same model apart within one session and hour', () => {
    const content = [
      assistantTurn('a', NOW - HOUR, { input_tokens: 1, output_tokens: 1 }, 'claude-opus-5-5'),
      assistantTurn('b', NOW - HOUR, { input_tokens: 2, output_tokens: 1 }, 'claude-opus-5-6'),
    ].join('\n');
    const sessions = parseClaudeCodeLogs([{ filePath, content, mtimeMs: NOW }], { nowMs: NOW });
    const byVersion = Object.fromEntries(
      sessions.map((s: { modelVersion: string; inputTokens: number }) => [s.modelVersion, s.inputTokens])
    );
    expect(byVersion).toEqual({ '5.5': 1, '5.6': 2 });
    expect(new Set(sessions.map((s: { id: string }) => s.id)).size).toBe(2);
  });

  it('skips old turns, malformed lines and zero-usage records', () => {
    const content = [
      'not json',
      '{ broken',
      line({ type: 'user', message: { content: 'hi' } }),
      assistantTurn('zero', NOW - HOUR, { input_tokens: 0, output_tokens: 0 }),
      assistantTurn('old', NOW - 8 * 24 * HOUR, { input_tokens: 5, output_tokens: 5 }),
      assistantTurn('ok', NOW - HOUR, { input_tokens: 7, output_tokens: 3, cache_read_input_tokens: 90, cache_creation_input_tokens: 11 }),
    ].join('\r\n');
    const sessions = parseClaudeCodeLogs([{ filePath, content, mtimeMs: NOW }], { nowMs: NOW });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ inputTokens: 7, outputTokens: 3, cacheReadTokens: 90, cacheWriteTokens: 11, surface: 'code' });
  });

  it('falls back to file mtime when a line has no timestamp', () => {
    const content = line({ message: { id: 'm', usage: { input_tokens: 1, output_tokens: 1 } } });
    const sessions = parseClaudeCodeLogs([{ filePath, content, mtimeMs: NOW - 2 * HOUR }], { nowMs: NOW });
    expect(sessions[0].timestamp).toBe(NOW - 2 * HOUR);
  });

  it('ignores negative or non-numeric token counts', () => {
    const content = assistantTurn('neg', NOW - HOUR, { input_tokens: -5, output_tokens: 4 });
    const sessions = parseClaudeCodeLogs([{ filePath, content, mtimeMs: NOW }], { nowMs: NOW });
    expect(sessions[0].inputTokens).toBe(0);
    expect(sessions[0].outputTokens).toBe(4);
  });
});

describe('filesystem readers', () => {
  let tmp: string | null = null;
  afterEach(() => {
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    tmp = null;
  });

  it('reports rootFound=false when no log roots exist', () => {
    expect(readClaudeCodeLogsFromRoots([path.join(os.tmpdir(), 'does-not-exist-cuw')])).toEqual({
      rootFound: false,
      filesScanned: 0,
      sessions: [],
    });
  });

  it('reads nested jsonl files from disk', () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cuw-'));
    const dir = path.join(tmp, 'projects', '-proj');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 's1.jsonl'), assistantTurn('m1', Date.now() - HOUR, { input_tokens: 3, output_tokens: 2 }));
    fs.writeFileSync(path.join(dir, 'ignore.txt'), 'x');
    const res = readClaudeCodeLogsFromRoots([path.join(tmp, 'projects')]);
    expect(res.rootFound).toBe(true);
    expect(res.filesScanned).toBe(1);
    expect(res.sessions).toHaveLength(1);
  });

  it('deduplicates repeated roots and caches unchanged files asynchronously', async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cuw-'));
    const projectsRoot = path.join(tmp, 'projects');
    const dir = path.join(projectsRoot, '-proj');
    fs.mkdirSync(dir, { recursive: true });
    const logFile = path.join(dir, 's1.jsonl');
    fs.writeFileSync(logFile, assistantTurn('m1', Date.now() - HOUR, { input_tokens: 3, output_tokens: 2 }));

    expect(dedupeResolvedPaths([projectsRoot, path.join(projectsRoot, '.'), null])).toHaveLength(1);

    const cache = new Map();
    const first = await readClaudeCodeLogsFromRootsAsync([projectsRoot, projectsRoot], Date.now(), cache);
    expect(first.rootFound).toBe(true);
    expect(first.filesScanned).toBe(1);
    expect(first.sessions).toHaveLength(1);
    expect(cache.size).toBe(1);

    // Second pass hits cache for the unchanged file
    const second = await readClaudeCodeLogsFromRootsAsync([projectsRoot], Date.now(), cache);
    expect(second.filesScanned).toBe(1);
    expect(second.sessions[0].inputTokens).toBe(3);

    // Updating the file refreshes the cache entry
    fs.writeFileSync(
      logFile,
      [
        assistantTurn('m1', Date.now() - HOUR, { input_tokens: 3, output_tokens: 2 }),
        assistantTurn('m2', Date.now() - HOUR, { input_tokens: 10, output_tokens: 5 }),
      ].join('\n')
    );
    const third = await readClaudeCodeLogsFromRootsAsync([projectsRoot], Date.now(), cache);
    expect(third.sessions[0].inputTokens).toBe(13);

    // Deleting the file evicts its cache entry
    fs.rmSync(logFile);
    const fourth = await readClaudeCodeLogsFromRootsAsync([projectsRoot], Date.now(), cache);
    expect(fourth.filesScanned).toBe(0);
    expect(cache.size).toBe(0);
  });

  it('reads OAuth credentials and flags expired tokens', () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cuw-'));
    const expired = path.join(tmp, 'expired.json');
    const valid = path.join(tmp, 'valid.json');
    fs.writeFileSync(expired, JSON.stringify({ claudeAiOauth: { accessToken: 'old', expiresAt: NOW - 1000 } }));
    fs.writeFileSync(
      valid,
      JSON.stringify({ claudeAiOauth: { accessToken: 'tok', expiresAt: NOW + HOUR, rateLimitTier: 'default_claude_max_20x' } })
    );
    expect(readOAuthCredentialsFromFiles([expired], NOW)).toEqual({ expired: true });
    expect(readOAuthCredentialsFromFiles([expired, valid], NOW)).toEqual({ accessToken: 'tok', detectedPlan: 'max_20x' });
    expect(readOAuthCredentialsFromFiles([path.join(tmp, 'missing.json')], NOW)).toBeNull();
  });
});

describe('detectPlanFromMeta', () => {
  it('detects plans from tier strings without matching unrelated substrings', () => {
    expect(detectPlanFromMeta('default_claude_max_20x')).toBe('max_20x');
    expect(detectPlanFromMeta('default_claude_max_5x')).toBe('max_5x');
    expect(detectPlanFromMeta('claude_max')).toBe('max_5x');
    expect(detectPlanFromMeta('claude_pro')).toBe('pro');
    expect(detectPlanFromMeta('claude_pro max_tokens')).toBe('pro');
    expect(detectPlanFromMeta('max_tokens')).toBeNull();
    expect(detectPlanFromMeta('maximize_context')).toBeNull();
    expect(detectPlanFromMeta('profile_chat')).toBeNull();
    expect(detectPlanFromMeta('free')).toBeNull();
    expect(detectPlanFromMeta('  ')).toBeNull();
  });
});

describe('parsers', () => {
  it('parsePercentValue clamps and accepts numeric strings', () => {
    expect(parsePercentValue(42.5)).toBe(42.5);
    expect(parsePercentValue(140)).toBe(100);
    expect(parsePercentValue(-3)).toBe(0);
    expect(parsePercentValue('37%')).toBe(37);
    expect(parsePercentValue('abc')).toBeNull();
    expect(parsePercentValue(null)).toBeNull();
  });

  it('parseTimestamp handles ISO, epoch seconds and epoch ms', () => {
    const iso = '2026-12-18T15:00:00Z';
    const ms = Date.parse(iso);
    expect(parseTimestamp(iso)).toBe(ms);
    expect(parseTimestamp(ms / 1000)).toBe(ms);
    expect(parseTimestamp(ms)).toBe(ms);
    expect(parseTimestamp(String(ms / 1000))).toBe(ms);
    expect(parseTimestamp('nope')).toBeNull();
    expect(parseTimestamp(undefined)).toBeNull();
  });

  it('parseRetryAfterSeconds handles seconds, dates and fallbacks', () => {
    expect(parseRetryAfterSeconds('120', NOW)).toBe(120);
    expect(parseRetryAfterSeconds('99999', NOW)).toBe(3600);
    expect(parseRetryAfterSeconds(new Date(NOW + 30_000).toUTCString(), NOW)).toBe(30);
    expect(parseRetryAfterSeconds(null, NOW)).toBe(600);
    expect(parseRetryAfterSeconds('garbage', NOW)).toBe(600);
  });
});

describe('normalizeUsageResponse', () => {
  it('parses the current claude.ai / oauth usage shape', () => {
    const res = normalizeUsageResponse(
      {
        five_hour: { utilization: 23, resets_at: '2026-12-18T15:00:00Z' },
        seven_day: { utilization: 61, resets_at: '2026-12-24T14:00:00Z' },
        seven_day_opus: null,
      },
      'claude-session',
      'My Org',
      'max_5x',
      NOW
    );
    expect(res).toEqual({
      ok: true,
      method: 'claude-session',
      accountLabel: 'My Org',
      detectedPlan: 'max_5x',
      fiveHourPercent: 23,
      fiveHourResetAt: Date.parse('2026-12-18T15:00:00Z'),
      weeklyPercent: 61,
      weeklyResetAt: Date.parse('2026-12-24T14:00:00Z'),
      modelLimits: [],
      extraUsage: null,
      fetchedAt: NOW,
    });
  });

  it('tolerates camelCase keys, nested containers and epoch resets', () => {
    const reset = Math.floor(NOW / 1000) + 3600;
    const res = normalizeUsageResponse(
      { limits: { fiveHour: { usedPercentage: '12', resetsAt: reset } } },
      'claude-code-oauth',
      '',
      null,
      NOW
    );
    expect(res).toMatchObject({ ok: true, fiveHourPercent: 12, fiveHourResetAt: reset * 1000, weeklyPercent: null, accountLabel: 'Claude Account' });
  });

  it('returns empty-usage for a known shape with no utilisation yet', () => {
    expect(normalizeUsageResponse({ five_hour: { utilization: null }, seven_day: { utilization: null } }, 'x', '', null)).toEqual({
      ok: false,
      reason: 'empty-usage',
    });
  });

  it('returns schema-changed with the keys seen for an unknown shape', () => {
    const res = normalizeUsageResponse({ quota: { used: 5 }, plan: 'max' }, 'x', '', null);
    expect(res.ok).toBe(false);
    expect(res.reason).toBe('schema-changed');
    expect(res.message).toContain('quota');
  });

  it('rejects non-object payloads', () => {
    expect(normalizeUsageResponse(undefined, 'x', '', null).reason).toBe('invalid-payload');
    expect(normalizeUsageResponse([], 'x', '', null).reason).toBe('invalid-payload');
    expect(normalizeUsageResponse('nope', 'x', '', null).reason).toBe('invalid-payload');
  });
});

describe('pickActiveOrg', () => {
  it('prefers a chat-capable org with a uuid', () => {
    const orgs = [{ uuid: 'api', capabilities: ['api'] }, { name: 'no uuid', capabilities: ['chat'] }, { uuid: 'chat', capabilities: ['chat'] }];
    expect(pickActiveOrg(orgs)?.uuid).toBe('chat');
    expect(pickActiveOrg([{ uuid: 'only' }])?.uuid).toBe('only');
    expect(pickActiveOrg([])).toBeNull();
    expect(pickActiveOrg({})).toBeNull();
    expect(pickActiveOrg([{ name: 'x' }])).toBeNull();
  });
});

describe('readJsonSafely', () => {
  it('returns undefined for a body that is not JSON', async () => {
    expect(await readJsonSafely(new Response('<html>'))).toBeUndefined();
  });

  it('rethrows a timeout while the body is still loading', async () => {
    const stalled = new Response(
      new ReadableStream({
        start: (controller) => controller.error(new DOMException('Timed out', 'TimeoutError')),
      })
    );
    await expect(readJsonSafely(stalled)).rejects.toMatchObject({ name: 'TimeoutError' });
  });
});
