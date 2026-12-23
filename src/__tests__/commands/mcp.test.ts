/** `deposium mcp` as an assistant starts it: a separate process that speaks on its pipes. */
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { useCompiledCli } from '../helpers/compiled-cli';

const compiledModule = useCompiledCli();
let home: string;
let server: http.Server;
let origin: string;
let keys: unknown[];

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), 'deposium-mcp-'));
  keys = [];
  server = http.createServer((request, response) => {
    let text = '';
    request.setEncoding('utf8').on('data', (chunk) => (text += chunk));
    request.on('end', () => {
      keys.push(request.headers['x-api-key']);
      const { id, method } = JSON.parse(text);
      if (method === 'slow') return;
      response.end(JSON.stringify({ jsonrpc: '2.0', id, result: { method } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  rmSync(home, { recursive: true, force: true });
});

function start(args: string[], extra: NodeJS.ProcessEnv = {}) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('DEPOSIUM_'))
  );
  const child = spawn(process.execPath, [compiledModule('cli.js'), 'mcp', ...args], {
    env: { ...env, HOME: home, DEPOSIUM_URL: origin, ...extra },
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => (stdout += chunk));
  child.stderr.on('data', (chunk) => (stderr += chunk));
  const closed = new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) =>
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  );
  return { child, closed };
}
const key = { DEPOSIUM_API_KEY: 'dep_test_fixture_only' };

test('answers on stdout, ends with its input, and exits 0', async () => {
  const { child, closed } = start(['--url', `${origin}/mcp`], key);
  child.stdin.end('{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n');
  expect(await closed).toEqual({
    code: 0,
    stdout: '{"jsonrpc":"2.0","id":1,"result":{"method":"tools/list"}}\n',
    stderr: '',
  });
  expect(keys).toEqual(['dep_test_fixture_only']);
});

test('stopping it with a request in progress leaves stdout to the protocol', async () => {
  const { child, closed } = start(['--url', `${origin}/mcp`], key);
  child.stdin.write('{"jsonrpc":"2.0","id":1,"method":"slow"}\n');
  await expect.poll(() => keys.length, { timeout: 8000 }).toBe(1);
  child.kill('SIGTERM');
  const { stdout, stderr } = await closed;
  expect(stdout).toBe('');
  expect(stderr).toContain('SIGTERM');
});

test.each([
  ['no saved key', ['--url', 'http://127.0.0.1:9/mcp'], {}, 'deposium auth login'],
  ['an app whose MCP server is unknown', [], key, '--url <address>'],
  ['a clear-text address', ['--url', 'http://mcp.example.test/mcp'], key, 'HTTPS'],
])('%s is an error on stderr, before any request', async (_, args, env, message) => {
  const { child, closed } = start(args, env);
  child.stdin.end('{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n');
  const { code, stdout, stderr } = await closed;
  expect({ code, stdout }).toEqual({ code: 1, stdout: '' });
  expect(stderr).toContain(message);
  expect(keys).toEqual([]);
});
