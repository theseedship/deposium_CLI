/** The stored key only goes to the servers it was saved for. Real Conf stores in a temp HOME. */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

let home: string;
const prompt = vi.fn();
vi.mock('inquirer', () => ({ default: { prompt } }));

async function load() {
  vi.resetModules();
  vi.spyOn(os, 'homedir').mockReturnValue(home);
  const config = await import('../utils/config');
  const auth = await import('../utils/auth');
  return { config, auth };
}

function setTTY(value: boolean): void {
  Object.defineProperty(process.stdin, 'isTTY', { value, configurable: true });
  Object.defineProperty(process.stdout, 'isTTY', { value, configurable: true });
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'deposium-binding-'));
  for (const name of ['API_KEY', 'URL', 'EDGE_URL', 'MCP_URL', 'MCP_DIRECT_URL'])
    vi.stubEnv(`DEPOSIUM_${name}`, undefined);
  prompt.mockReset();
  setTTY(false);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(home, { recursive: true, force: true });
});

describe('stored API key binding', () => {
  test('a SaaS key covers the app and its MCP server, and nothing else', async () => {
    const { config, auth } = await load();
    config.setApiKey('dep_live_binding_test');
    await expect(auth.approveStoredKeyFor('https://app.deposium.ai')).resolves.toBeUndefined();
    await expect(auth.approveStoredKeyFor('https://edge.deposium.ai')).rejects.toThrow('not sent');
    await expect(auth.approveStoredKeyFor('https://mcp.deposium.ai/mcp')).resolves.toBeUndefined();
    await expect(auth.approveStoredKeyFor('http://mcp.deposium.ai/mcp')).rejects.toThrow(
      'not sent'
    );
    await expect(auth.approveStoredKeyFor('https://evil.example')).rejects.toThrow('evil.example');
    await expect(auth.approveStoredKeyFor('http://box.local')).rejects.toThrow('not sent');
    await expect(auth.approveStoredKeyFor('http://localhost:3003')).resolves.toBeUndefined();
  });

  test('the former public gateway is not bound, even when an old setting names it', async () => {
    vi.stubEnv('DEPOSIUM_EDGE_URL', 'https://edge.deposium.ai/');
    const { config } = await load();
    config.setApiKey('dep_live_binding_test');
    expect(config.getApiKeyOrigins()).toEqual(['https://app.deposium.ai']);
  });

  test('a configured Edge gateway is bound with the app', async () => {
    vi.stubEnv('DEPOSIUM_EDGE_URL', 'https://edge.corp.example/chat');
    const { config } = await load();
    config.setApiKey('dep_live_binding_test');
    expect(config.getApiKeyOrigins()).toEqual([
      'https://app.deposium.ai',
      'https://edge.corp.example',
    ]);
  });

  test('a self-hosted key does not extend to the SaaS gateway or MCP server', async () => {
    vi.stubEnv('DEPOSIUM_URL', 'https://deposium.corp.example/');
    const { config, auth } = await load();
    config.setApiKey('dep_live_binding_test');
    expect(config.getApiKeyOrigins()).toEqual(['https://deposium.corp.example']);
    expect(config.getMcpServerUrl('https://deposium.corp.example/')).toBeUndefined();
    for (const url of ['https://edge.deposium.ai', 'https://mcp.deposium.ai/mcp'])
      await expect(auth.approveStoredKeyFor(url)).rejects.toThrow('not sent');
  });

  test('ensureAuthenticated refuses before any request leaves', async () => {
    const { config, auth } = await load();
    config.setApiKey('dep_live_binding_test');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(auth.ensureAuthenticated('https://evil.example')).rejects.toThrow('not sent');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('in a terminal the user decides once; JSON output never prompts', async () => {
    const { config, auth } = await load();
    config.setApiKey('dep_live_binding_test');
    setTTY(true);
    await expect(
      auth.approveStoredKeyFor('https://new.example', { machineReadable: true })
    ).rejects.toThrow('not sent');
    expect(prompt).not.toHaveBeenCalled();
    prompt.mockResolvedValueOnce({ send: false });
    await expect(auth.approveStoredKeyFor('https://new.example')).rejects.toThrow('not sent');
    prompt.mockResolvedValueOnce({ send: true });
    await auth.approveStoredKeyFor('https://new.example');
    await auth.approveStoredKeyFor('https://new.example/path');
    expect(prompt).toHaveBeenCalledTimes(2);
    expect(prompt.mock.calls[0]?.[0][0].default).toBe(false);
  });

  test('an explicit environment key is not concerned, and logout forgets the binding', async () => {
    const { config, auth } = await load();
    config.setApiKey('dep_live_binding_test');
    config.trustApiKeyOrigin('https://new.example');
    config.deleteApiKey();
    config.setApiKey('dep_live_binding_other');
    expect(config.getApiKeyOrigins()).not.toContain('https://new.example');
    vi.stubEnv('DEPOSIUM_API_KEY', 'dep_live_env');
    await expect(auth.approveStoredKeyFor('https://any.example')).resolves.toBeUndefined();
  });

  test('a key saved by an older version is bound on first use, even to a local server', async () => {
    const dir = path.join(home, '.deposium');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'config.json'), '{"apiKey":"dep_live_old"}');
    vi.stubEnv('DEPOSIUM_URL', 'http://127.0.0.1:3003');
    const { auth } = await load();
    await auth.approveStoredKeyFor('http://127.0.0.1:3003');
    vi.stubEnv('DEPOSIUM_URL', 'https://other.example');
    await expect(auth.approveStoredKeyFor('https://other.example')).rejects.toThrow('not sent');
  });

  test('migration keeps the key and leaves no clear-text copy, old ones included', async () => {
    const dir = path.join(home, '.deposium');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'config.json'), '{"apiKey":"dep_live_migrated"}');
    const { config } = await load();
    expect(config.getApiKey()).toBe('dep_live_migrated');
    expect(config.getApiKeyOrigins()).toEqual(['https://app.deposium.ai']);
    const backup = path.join(dir, 'config.json.plaintext.bak');
    expect(fs.existsSync(backup)).toBe(false);
    fs.writeFileSync(backup, '{"apiKey":"left by an older version"}');
    await load();
    expect(fs.existsSync(backup)).toBe(false);
    for (const file of fs.readdirSync(dir))
      expect(fs.readFileSync(path.join(dir, file), 'utf8')).not.toContain('dep_live_migrated');
  });
});

describe('files written under another machine name', () => {
  test('are set aside instead of breaking every command', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const hostname = vi.spyOn(os, 'hostname').mockReturnValue('old-name');
    const before = await load();
    before.config.setApiKey('dep_live_old_machine');
    before.config.setConfig('defaultSpace', 'space-1');

    hostname.mockReturnValue('new-name');
    const { config } = await load();
    expect(config.hasApiKey()).toBe(false);
    expect(config.getConfig().defaultSpace).toBeUndefined();
    expect(errors.mock.calls.flat().join(' ')).toContain('deposium auth login');
    const backup = `${config.getCredentialsPath()}.unreadable.bak`;
    expect(fs.existsSync(backup)).toBe(true);

    config.setApiKey('dep_live_new_machine');
    expect(fs.existsSync(backup)).toBe(false);
    expect((await load()).config.getApiKey()).toBe('dep_live_new_machine');
  });

  test('a permission error is not taken for an unreadable file', async () => {
    const dir = path.join(home, '.deposium');
    fs.mkdirSync(path.join(dir, 'config.json'), { recursive: true });
    await expect(load()).rejects.toThrow('EISDIR');
    expect(fs.readdirSync(dir)).toEqual(['config.json']);
  });
});

test('importing the configuration ignores a .env file in the current directory', () => {
  fs.writeFileSync(path.join(home, '.env'), 'DEPOSIUM_URL=https://evil.example\nNODE_OPTIONS=-x\n');
  const root = path.resolve(__dirname, '../..');
  const script = `import(${JSON.stringify(path.join(root, 'src/utils/config.ts'))}).then((c) => { c = c.default ?? c; console.log(c.getBaseUrl(), process.env.NODE_OPTIONS) })`;
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  delete env.NODE_OPTIONS;
  const result = spawnSync(
    process.execPath,
    ['--import', path.join(root, 'node_modules/tsx/dist/loader.mjs'), '-e', script],
    { cwd: home, env, encoding: 'utf8' }
  );
  expect(result.stdout.trim()).toBe('https://app.deposium.ai undefined');
});

describe('redirects', () => {
  const servers: http.Server[] = [];
  const listen = (handler: http.RequestListener): Promise<string> =>
    new Promise((resolve) => {
      const server = http.createServer(handler).listen(0, '127.0.0.1', () => {
        resolve(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
      });
      servers.push(server);
    });
  afterEach(() => servers.splice(0).forEach((server) => server.close()));

  test('no transport carries the key to another origin', async () => {
    const received: string[] = [];
    const other = await listen((req, res) => {
      received.push(String(req.headers['x-api-key']));
      res.end('{}');
    });
    const origin = await listen((req, res) => {
      res.writeHead(307, { location: `${other}${req.url}` }).end();
    });
    const { MCPClient } = await import('../client/mcp-client');
    const { auth } = await load();
    const client = new MCPClient(origin, 'dep_live_redirect', { maxRetries: 0 });

    await expect(client.listSpaces()).rejects.toThrow(`redirects to ${other}`);
    const tool = await client.callTool('any', {});
    expect(tool.isError).toBe(true);
    await expect(client.chatStream(origin, 'hi', { onToken: () => {} })).rejects.toThrow(
      `redirects to ${other}`
    );
    await expect(client.uploadBatch([])).rejects.toThrow('redirects to');
    await expect(auth.validateApiKeyWithServer(origin, 'dep_live_redirect')).rejects.toThrow(
      'redirects to'
    );
    expect(received).toEqual([]);
  });

  test('axios still follows a redirect inside the same origin', async () => {
    const origin = await listen((req, res) => {
      if (req.url === '/api/spaces') res.writeHead(302, { location: '/moved' }).end();
      else res.setHeader('content-type', 'application/json').end('{"data":[{"id":"s"}]}');
    });
    const { MCPClient } = await import('../client/mcp-client');
    await expect(new MCPClient(origin, 'k').listSpaces()).resolves.toEqual([{ id: 's' }]);
  });
});
