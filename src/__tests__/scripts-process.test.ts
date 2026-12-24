/** What a script sees of the CLI: requests sent, stdout, exit code. Real processes, local server. */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { useCompiledCli } from './helpers/compiled-cli';

const compiledModule = useCompiledCli();
const SPACE = '11111111-1111-4111-8111-111111111111';
const HTML = '<!doctype html><title>Welcome</title>';

let home: string;
let server: http.Server;
let requests: string[];
let answer: (path: string, response: http.ServerResponse) => void;

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'deposium-scripts-'));
  requests = [];
  server = http.createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    request.resume().on('end', () => answer(request.url ?? '', response));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  rmSync(home, { recursive: true, force: true });
});

function start(args: string[], env: NodeJS.ProcessEnv = {}) {
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('DEPOSIUM_'))
  );
  const child: ChildProcess = spawn(process.execPath, [compiledModule('cli.js'), ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...inherited,
      HOME: home,
      LANG: 'en_US.UTF-8',
      LC_ALL: '',
      LC_MESSAGES: '',
      DEPOSIUM_NO_UPDATE: '1',
      DEPOSIUM_API_KEY: 'dep_test_fixture_only',
      DEPOSIUM_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      ...env,
    },
  });
  let stdout = '';
  let stderr = '';
  child.stdout?.setEncoding('utf8').on('data', (text) => (stdout += text));
  child.stderr?.setEncoding('utf8').on('data', (text) => (stderr += text));
  const closed = new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) =>
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  );
  return { child, closed };
}
const fail = (status: number) => (_: string, response: http.ServerResponse) =>
  void response.writeHead(status, { 'content-type': 'application/json' }).end('{}');
const page = (_: string, response: http.ServerResponse) =>
  void response.writeHead(200, { 'content-type': 'text/html' }).end(HTML);
const events = (response: http.ServerResponse, ...list: [string, object][]) =>
  response
    .writeHead(200, { 'content-type': 'text/event-stream' })
    .end(list.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join(''));

test.each([
  ['api-keys', 'create', '--name', 'ci'],
  ['call', 'some_tool', '--args', '{}'],
  ['space', 'create', 'Team'],
])('%s %s is sent once when its answer is lost, and says it may be done', async (...args) => {
  answer = fail(502);
  const { code, stderr } = await start(args).closed;
  expect(requests.filter((request) => request.startsWith('POST'))).toHaveLength(1);
  expect(stderr).toContain('did not confirm this action (HTTP 502)');
  expect(code).toBe(1);
});

test.each([
  ['SIGINT', 130],
  ['SIGTERM', 143],
] as const)('%s ends once, with its own exit code and nothing on stdout', async (signal, code) => {
  answer = () => {};
  const { child, closed } = start(['call', 'slow_tool']);
  await expect.poll(() => requests.length, { timeout: 8000 }).toBe(1);
  child.kill(signal);
  const result = await closed;
  expect(result).toMatchObject({ code, stdout: '' });
  expect(result.stderr.match(new RegExp(signal, 'g'))).toHaveLength(1);
});

test('a redirected answer holds the final text only, without the draft it replaces', async () => {
  answer = (_, response) =>
    void events(
      response,
      ['token', { token: 'Draft one\nDraft two' }],
      ['answer_replace', { final_answer: 'Final answer.' }],
      ['done', {}]
    );
  const { code, stdout } = await start(['ask', 'Why?', '--space', SPACE]).closed;
  expect(stdout.trim()).toBe('AI: Final answer.');
  expect(code).toBe(0);
});

test('another web site is not a healthy Deposium server', async () => {
  answer = page;
  const { code, stderr } = await start(['health', '--format', 'json']).closed;
  expect(stderr).toContain('not a Deposium server');
  expect(code).toBe(1);
});

test('auth status exits 1 unless the server accepts the key', async () => {
  answer = (_, response) =>
    void response.writeHead(200, { 'content-type': 'application/json' }).end('{"valid":false}');
  const refused = start(['auth', 'status']).closed;
  const missing = start(['auth', 'status'], { DEPOSIUM_API_KEY: '' }).closed;
  expect((await refused).code).toBe(1);
  expect((await missing).code).toBe(1);
  answer = (_, response) =>
    void response
      .writeHead(200, { 'content-type': 'application/json' })
      .end('{"valid":true,"scopes":["read"],"data":[]}');
  expect((await start(['auth', 'status']).closed).code).toBe(0);
});

test('config delete refuses a key that does not exist', async () => {
  const { code, stdout, stderr } = await start(['config', 'delete', 'defualt-space']).closed;
  expect({ code, stdout }).toEqual({ code: 1, stdout: '' });
  expect(stderr).toContain('default-space');
});
