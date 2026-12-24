import os from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { afterEach, expect, test, vi } from 'vitest';
import { MCPClient } from '../client/mcp-client';
import { aboutDuration, timeAgo } from '../utils/dates';
import { initializeLanguage } from '../utils/i18n';
import { keysLike, keyState, rightsLabel } from '../utils/key-rights';
import { cleanPath } from '../utils/pick-folder';
import { progressBar, timeLeft } from '../utils/progress-bar';
import { formatAdvice, printReport } from '../utils/upload-report';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  initializeLanguage(undefined, undefined, {});
});

test('says the rights as the server applies them', () => {
  expect(rightsLabel(['read'])).toBe('read only');
  expect(rightsLabel(['read', 'write'])).toBe('read, send and delete');
  expect(rightsLabel(['read', 'delete'])).toBe('read and delete');
  expect(rightsLabel(['read', 'admin'])).toBe('full access');
  expect(rightsLabel(['export'])).toBe('export');
});

test('finds the key in use only among the active ones, and keeps a doubt', () => {
  const key = (id: string, extra = {}) =>
    ({ id, name: id, key_prefix: 'dep_live_a', created_at: '', ...extra }) as never;
  const past = { expires_at: '2020-01-01T00:00:00Z' };
  expect(keyState(key('old', past))).toBe('expired');
  const alike = keysLike('dep_live_abc', [
    key('1'),
    key('2', { is_active: false }),
    key('3', past),
  ]);
  expect(alike).toHaveLength(1);
  expect(keysLike('dep_live_abc', [key('1'), key('4')])).toHaveLength(2);
});

test('reads a path as a terminal pastes it', () => {
  expect(cleanPath("'/a/My files' ")).toBe('/a/My files');
  expect(cleanPath('~/docs')).toBe(path.join(os.homedir(), 'docs'));
  if (process.platform !== 'win32') expect(cleanPath('/a/My\\ files')).toBe('/a/My files');
});

test('the bar and the time follow what is done', () => {
  const bar = stripVTControlCharacters(progressBar(1, 4, 8));
  expect(bar).toBe('██──────  25 %');
  expect(stripVTControlCharacters(progressBar(0, 0, 4))).toContain('0 %');
  // Two files in one minute: four more need two minutes.
  expect(timeLeft(2, 6, 60_000)).toBe('about 2 min left');
  expect(timeLeft(0, 10, 5_000, 60)).toBe('about 10 min left');
  expect(timeLeft(0, 10, 5_000)).toBeUndefined();
  expect(timeLeft(6, 6, 60_000)).toBeUndefined();
  expect([aboutDuration(5_400), aboutDuration(7_190)]).toEqual(['about 1 h 30', 'about 2 h']);
  expect(timeAgo('2026-01-01T00:00:00Z', Date.parse('2026-01-04T00:00:00Z'))).toBe('3 days ago');
});

test('the report says what will not pass and what to do about it', () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  printReport({
    destination: 'Contracts',
    toSend: [{ path: 'a.pdf', name: 'a.pdf', size: 2048, mimeType: '', key: 'k', pages: 3 }],
    alreadySent: 0,
    skipped: [
      { path: 'old.doc', reason: 'format' },
      { path: 'secret.pdf', reason: 'protected' },
    ],
    estimate: { pages: 3, cost_cents: 36, balance_cents: 100 } as never,
    pace: 60,
  });
  const shown = stripVTControlCharacters(log.mock.calls.flat().join('\n'));
  for (const text of ['Contracts', '3 page(s)', '€0.36', '€0.64 left after', 'about 1 min'])
    expect(shown).toContain(text);
  expect(shown).toMatch(/\.doc {2}1 +save it as \.docx/);
  expect(shown).toMatch(/protected by a password[^]*secret\.pdf/);
  expect(formatAdvice('.jpg')).toContain('PDF');
  expect(formatAdvice('.exe')).toContain('not a document');
});

test('explains the minute when the server restarts', async () => {
  const client = new MCPClient('https://app.example.test', 'dep_test_key', { maxRetries: 0 });
  const response = { status: 500, data: { message: 'fetch failed' }, headers: {} };
  const error = Object.assign(new Error('500'), { isAxiosError: true, response });
  vi.spyOn(client['client'], 'post').mockRejectedValue(error);
  await expect(client.callTool('any', {}, { spinner: false })).rejects.toThrow('restarting');
});
