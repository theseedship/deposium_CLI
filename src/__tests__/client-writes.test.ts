import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { MCPClient } from '../client/mcp-client';

let server: http.Server;
let client: MCPClient;
let requests: number;
/** Answers to give in turn; the last one is repeated. */
let answers: Array<{ status: number; body?: string }>;

beforeEach(async () => {
  requests = 0;
  server = http.createServer((request, response) => {
    const { status, body = '{}' } = answers[Math.min(requests++, answers.length - 1)];
    request.resume().on('end', () => response.writeHead(status).end(body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  client = new MCPClient(url, 'dep_test_fixture', { retryBaseDelay: 1 });
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const writes: Array<[string, () => Promise<unknown>]> = [
  ['createApiKey', () => client.createApiKey({ name: 'ci' })],
  ['rotateApiKey', () => client.rotateApiKey('1')],
  ['deleteApiKey', () => client.deleteApiKey('1')],
  ['deleteDocument', () => client.deleteDocument(1)],
];

test.each(writes)('%s is sent once when its answer is lost', async (_, write) => {
  for (const status of [502, 503, 504]) {
    requests = 0;
    answers = [{ status }];
    await expect(write()).rejects.toThrow(`did not confirm this action (HTTP ${status})`);
    expect(requests).toBe(1);
  }
});

test('a write refused before it runs is sent again', async () => {
  answers = [{ status: 429 }, { status: 200, body: '{"data":{"id":"1","key":"dep_test_new"}}' }];
  expect(await client.createApiKey({ name: 'ci' })).toMatchObject({ secret: 'dep_test_new' });
  expect(requests).toBe(2);
});

test('a write refused for good keeps the message of the server', async () => {
  answers = [{ status: 404, body: '{"error":"No such key"}' }];
  await expect(client.deleteApiKey('1')).rejects.toThrow('No such key');
});

test('an unknown tool is sent once, a reading tool and a declared one are repeated', async () => {
  answers = [{ status: 502, body: '{"error":"fetch failed"}' }];
  expect(await client.callTool('deposium_admin', {})).toMatchObject({
    isError: true,
    content: { message: expect.stringContaining('may be done'), status: 502 },
  });
  expect(requests).toBe(1);

  const done = { status: 200, body: '{"result":"ok"}' };
  for (const call of [
    () => client.callTool('deposium_search', {}),
    () => client.callTool('my_report', {}, { readOnly: true }),
  ]) {
    requests = 0;
    answers = [{ status: 502 }, { status: 503 }, done];
    expect(await call()).toEqual({ content: 'ok', isError: false });
    expect(requests).toBe(3);
  }
});

test.each<[string, () => Promise<unknown>]>([
  ['health', () => client.health()],
  ['listTools', () => client.listTools()],
  ['listSpaces', () => client.listSpaces()],
  ['listDocuments', () => client.listDocuments()],
  ['getDocument', () => client.getDocument(1)],
  ['listApiKeys', () => client.listApiKeys()],
  ['createApiKey', () => client.createApiKey({ name: 'ci' })],
  ['deleteDocument', () => client.deleteDocument(1)],
])('%s does not take the page of a web site for an answer', async (_, request) => {
  for (const body of ['<!doctype html>', 'null', '[]']) {
    if (_ === 'deleteDocument' && body === 'null') continue;
    answers = [{ status: 200, body }];
    await expect(request()).rejects.toThrow('not a Deposium server');
  }
});

test('a deletion may answer without a body', async () => {
  answers = [{ status: 204, body: '' }];
  await expect(client.deleteApiKey('1')).resolves.toBeFalsy();
});
