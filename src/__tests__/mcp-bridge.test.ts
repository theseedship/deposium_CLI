import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { runMcpBridge } from '../client/mcp-bridge';

type Handler = (
  body: { id: number | string; method: string },
  response: http.ServerResponse,
  request: http.IncomingMessage
) => void;

let server: http.Server;
let answer: Handler;
let received: { method: string; headers: http.IncomingHttpHeaders }[];
let input: PassThrough;
let output: PassThrough;
let done: Promise<void>;

const json = (response: http.ServerResponse, body: unknown, status = 200) =>
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));

beforeEach(async () => {
  received = [];
  answer = ({ id, method }, response) => json(response, { jsonrpc: '2.0', id, result: { method } });
  server = http.createServer((request, response) => {
    let text = '';
    request.setEncoding('utf8').on('data', (chunk) => (text += chunk));
    request.on('end', () => {
      const body = JSON.parse(text);
      received.push({ method: body.method, headers: request.headers });
      answer(body, response, request);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  input = new PassThrough();
  output = new PassThrough();
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  done = runMcpBridge({ url, apiKey: 'dep_test_fixture', userAgent: 'test' }, input, output);
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

const write = (...messages: object[]) =>
  messages.forEach((message) => input.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`));

/** Close the client side and read all that the relay wrote. */
async function finish(): Promise<any[]> {
  input.end();
  await done;
  output.end();
  let text = '';
  for await (const chunk of output) text += chunk;
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

/** Wait for one message while the relay keeps running. */
const next = () =>
  new Promise<any>((resolve) => output.once('data', (chunk) => resolve(JSON.parse(String(chunk)))));

test('relays requests and answers unchanged, with the key', async () => {
  answer = ({ id }, response) =>
    json(response, {
      jsonrpc: '2.0',
      id,
      result: { content: [{ type: 'text', text: 'a\nb\u2028c' }], structuredContent: { n: 1 } },
    });
  write({ id: 'x', method: 'tools/call', params: { name: 't', arguments: { q: 'l’eau\u2028' } } });
  expect(await finish()).toEqual([
    {
      jsonrpc: '2.0',
      id: 'x',
      result: { content: [{ type: 'text', text: 'a\nb\u2028c' }], structuredContent: { n: 1 } },
    },
  ]);
  expect(received[0].headers).toMatchObject({
    'x-api-key': 'dep_test_fixture',
    accept: 'application/json, text/event-stream',
  });
});

test('sends the version agreed in initialize with the next requests', async () => {
  answer = ({ id }, response) =>
    json(response, { jsonrpc: '2.0', id, result: { protocolVersion: '2025-03-26' } });
  write({ id: 1, method: 'initialize' });
  await next();
  write({ id: 2, method: 'tools/list' });
  await finish();
  expect(received.map(({ headers }) => headers['mcp-protocol-version'])).toEqual([
    undefined,
    '2025-03-26',
  ]);
});

test('answers ping itself and keeps notifications away from the server', async () => {
  write(
    { method: 'notifications/initialized' },
    { id: 7, result: {} },
    { id: 'p', method: 'ping' }
  );
  expect(await finish()).toEqual([{ jsonrpc: '2.0', id: 'p', result: {} }]);
  expect(received).toEqual([]);
});

test('gives the request ID back when the server leaves it out of an error', async () => {
  answer = (_, response) =>
    json(response, { jsonrpc: '2.0', id: null, error: { code: -32603, message: 'boom' } });
  write({ id: 3, method: 'tools/call' });
  expect(await finish()).toEqual([
    { jsonrpc: '2.0', id: 3, error: { code: -32603, message: 'boom' } },
  ]);
});

test('passes on the reason of a refused key', async () => {
  const error = { code: -32001, message: 'Invalid API key', data: { error_code: 'key_revoked' } };
  answer = ({ id }, response) => json(response, { jsonrpc: '2.0', id, error }, 401);
  write({ id: 4, method: 'tools/call' });
  expect(await finish()).toEqual([{ jsonrpc: '2.0', id: 4, error }]);
});

test.each([
  ['an HTML page', 'text/html', '<html>524</html>'],
  ['JSON that is not JSON-RPC', 'application/json', '{"error":"Too many requests"}'],
])('answers with an error when the server sends %s', async (_, type, body) => {
  answer = (_message, response) => response.writeHead(524, { 'content-type': type }).end(body);
  write({ id: 5, method: 'tools/call' });
  const [message] = await finish();
  expect(message).toMatchObject({ id: 5, error: { code: -32603 } });
  expect(message.error.message).toContain('HTTP 524');
});

test('an unreachable server is an answer, not a crash', async () => {
  answer = (_, response) => response.destroy();
  write({ id: 6, method: 'tools/call' });
  const [message] = await finish();
  expect(message).toMatchObject({ id: 6, error: { code: -32603 } });
  expect(message.error.message).toMatch(/^No answer from http:\/\/127\.0\.0\.1:\d+\/mcp: /);
});

test('does not follow a redirect with the key', async () => {
  answer = (_, response, request) =>
    response.writeHead(307, { location: `http://${request.headers.host}/elsewhere` }).end();
  write({ id: 8, method: 'tools/call' });
  const [message] = await finish();
  expect(message.error.message).toContain('redirects to');
  expect(received).toHaveLength(1);
});

test.each([
  ['LF', '\n'],
  ['CRLF', '\r\n'],
])('forwards the messages of an event stream with %s until the answer', async (_, eol) => {
  answer = ({ id }, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    const event = (...lines: string[]) => response.write([...lines, '', ''].join(eol));
    event('id: 1', 'data: ');
    event(': heartbeat');
    event(
      'event: message',
      'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":1}}'
    );
    event('event: message', `data: {"jsonrpc":"2.0","id":${id},"result":{"ok":true}}`);
    // Left open: the relay must not wait for the end of the stream.
  };
  write({ id: 9, method: 'tools/call' });
  expect(await finish()).toEqual([
    { jsonrpc: '2.0', method: 'notifications/progress', params: { progress: 1 } },
    { jsonrpc: '2.0', id: 9, result: { ok: true } },
  ]);
});

test('a cancelled request stops and gets no answer; the others go on', async () => {
  const stopped = new Promise<void>((resolve) => {
    answer = ({ id, method }, response) => {
      if (method !== 'slow') return json(response, { jsonrpc: '2.0', id, result: {} });
      response.on('close', resolve);
      write({ method: 'notifications/cancelled', params: { requestId: id } });
    };
  });
  write({ id: 10, method: 'slow' }, { id: 11, method: 'fast' });
  await stopped;
  expect(await finish()).toEqual([{ jsonrpc: '2.0', id: 11, result: {} }]);
});

test('reports bad input and accepts several messages in one array', async () => {
  input.write('not json\n42\n\n');
  input.write('[{"jsonrpc":"2.0","id":1,"method":"ping"},{"jsonrpc":"2.0","id":2,"method":"a"}]');
  expect(await finish()).toEqual([
    { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON.' } },
    { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Not a JSON-RPC message.' } },
    { jsonrpc: '2.0', id: 1, result: {} },
    { jsonrpc: '2.0', id: 2, result: { method: 'a' } },
  ]);
});

test('an HTTP error without JSON-RPC becomes a valid message, with its reason', async () => {
  answer = (_, response) => json(response, { error: { message: 'Rate limit exceeded' } }, 429);
  write({ id: 7, method: 'tools/list' });
  const [reply] = await finish();
  expect(reply).toMatchObject({ jsonrpc: '2.0', id: 7, error: { code: -32603 } });
  expect(reply.error.message).toContain('(HTTP 429): Rate limit exceeded');
});
