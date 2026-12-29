import os from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { afterEach, expect, test, vi } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { MCPClient } from '../client/mcp-client';
import { printConnectedKey } from '../commands/auth';
import { readHome } from '../utils/home';
import { collectFiles } from '../utils/upload-files';
import { aboutDuration, timeAgo } from '../utils/dates';
import { initializeLanguage } from '../utils/i18n';
import { keysLike, keyState, rightsExplained, rightsLabel } from '../utils/key-rights';
import { cleanPath } from '../utils/pick-folder';
import { progressBar, timeLeft } from '../utils/progress-bar';
import { formatAdvice, printReport } from '../utils/upload-report';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  initializeLanguage(undefined, undefined, {});
});

test('says the rights as the server applies them', () => {
  expect(rightsLabel(['read'])).toBe('read only');
  expect(rightsLabel(['read', 'write'])).toBe('read and send');
  expect(rightsLabel(['read', 'write', 'delete'])).toBe('read, send and delete');
  expect(rightsExplained(['read', 'write'])).toContain('not delete');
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

test('the home never sends a server key', async () => {
  const request = vi.fn().mockRejectedValue(new Error('no network in this test'));
  vi.stubGlobal('fetch', request);
  const list = vi.spyOn(MCPClient.prototype, 'listApiKeys').mockRejectedValue(new Error('no'));
  vi.stubEnv('DEPOSIUM_URL', 'https://app.example.test');
  vi.stubEnv('DEPOSIUM_API_KEY', 'dep_svc_secret_of_the_server');
  const home = await readHome('1.0.0');
  expect(home.connected).toBe(false);
  expect(home.lines.join(' ')).toContain('server key');
  expect(home.lines.join(' ')).not.toContain('secret');
  expect([request.mock.calls.length, list.mock.calls.length]).toEqual([0, 0]);

  // With a user key it does ask, and a server that is down does not stop the menu.
  vi.stubEnv('DEPOSIUM_API_KEY', 'dep_test_user_key');
  expect((await readHome('1.0.0')).lines.join(' ')).toContain('does not answer');
  expect(request).toHaveBeenCalledOnce();
});

test('a refused key is not described as a working one', () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  printConnectedKey({ valid: false, scopes: [], source: 'environment' });
  const shown = log.mock.calls.flat().join(' ');
  expect(shown).toContain('invalid');
  expect(shown).not.toMatch(/is valid|can search/);
});

test('imports a folder whose name looks like a pattern', async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'cli-home-'));
  try {
    const folder = path.join(base, 'reports [2026] {a,b}');
    await mkdir(folder);
    await writeFile(path.join(folder, 'note (1).md'), 'text');
    expect((await collectFiles([folder])).files.map(({ name }) => name)).toEqual(['note (1).md']);
    const file = path.join(folder, 'note (1).md');
    expect((await collectFiles([file])).files).toHaveLength(1);
  } finally {
    await rm(base, { recursive: true });
  }
});
