/**
 * Relay between an MCP client on standard input/output and the Deposium MCP server.
 *
 * Requests and answers pass through unchanged, so the assistant gets the tools,
 * instructions, resources and prompts of the server. The server keeps no state between
 * two HTTP requests: there is no session to hold and notifications have no use there.
 *
 * @module client/mcp-bridge
 */
import type { Readable, Writable } from 'node:stream';
import { getErrorMessage } from '../utils/errors';
import { parseSSEEvent } from './internals';
import { fetchWithoutRedirect } from './redirects';

type RequestId = string | number;

interface JsonRpcMessage {
  jsonrpc: '2.0';
  id?: RequestId | null;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

type JsonRpcRequest = JsonRpcMessage & { id: RequestId; method: string };

export interface McpServerConnection {
  url: string;
  apiKey: string;
  userAgent: string;
  /** Version agreed in `initialize`, sent with the requests that follow. */
  protocolVersion?: string;
}

/** Same limit as the other tool calls of the CLI. */
const TIMEOUT_MS = 300_000;
const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const INTERNAL_ERROR = -32603;

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isRpcMessage = (value: unknown): value is JsonRpcMessage =>
  isObject(value) && ('method' in value || 'result' in value || isObject(value.error));

const failure = (id: RequestId | null, code: number, message: string): JsonRpcMessage => ({
  jsonrpc: '2.0',
  id,
  error: { code, message },
});

/** `readline` also cuts at U+2028, which JSON strings may contain as is. */
async function* splitText(
  source: AsyncIterable<string>,
  separator: string
): AsyncGenerator<string> {
  let rest = '';
  for await (const chunk of source) {
    const parts = (rest + chunk).split(separator);
    rest = parts.pop() ?? '';
    yield* parts;
  }
  yield rest;
}

/** An event ends at an empty line, and its lines may end with CRLF. */
async function* splitEvents(source: AsyncIterable<string>): AsyncGenerator<string> {
  let event = '';
  for await (const line of splitText(source, '\n')) {
    const text = line.replace(/\r$/, '');
    if (text) {
      event += `${text}\n`;
      continue;
    }
    yield event;
    event = '';
  }
  yield event;
}

/** The messages of an HTTP answer: one JSON document, or a stream of events. */
async function* readReplies(response: Response): AsyncGenerator<unknown> {
  if (!response.headers.get('content-type')?.includes('text/event-stream') || !response.body) {
    yield await response.json().catch(() => undefined);
    return;
  }
  for await (const event of splitEvents(response.body.pipeThrough(new TextDecoderStream()))) {
    const { dataStr } = parseSSEEvent(event);
    if (dataStr) yield JSON.parse(dataStr);
  }
}

/**
 * Send one request and give every message that answers it. Problems before the server
 * (network, proxy, refused redirect) become a JSON-RPC error, so the caller always gets
 * an answer that carries its request ID.
 */
export async function* askMcpServer(
  server: McpServerConnection,
  request: JsonRpcRequest,
  cancelled?: AbortSignal
): AsyncGenerator<JsonRpcMessage> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const response = await fetchWithoutRedirect(server.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'User-Agent': server.userAgent,
        'X-API-Key': server.apiKey,
        ...(server.protocolVersion && { 'MCP-Protocol-Version': server.protocolVersion }),
      },
      body: JSON.stringify(request),
      signal: cancelled ? AbortSignal.any([cancelled, timeout]) : timeout,
    });
    for await (const reply of readReplies(response)) {
      if (!isRpcMessage(reply)) continue;
      if (reply.method !== undefined) {
        yield reply;
        continue;
      }
      // The server leaves the ID out of some errors: the client would wait forever.
      yield { ...reply, id: request.id };
      return;
    }
    yield failure(
      request.id,
      INTERNAL_ERROR,
      `The Deposium MCP server gave no usable answer (HTTP ${response.status}).`
    );
  } catch (error) {
    // `fetch failed` says nothing: the reason is in its cause.
    const reason = error instanceof Error && error.cause instanceof Error ? error.cause : error;
    yield failure(
      request.id,
      INTERNAL_ERROR,
      `No answer from ${server.url}: ${getErrorMessage(reason)}`
    );
  }
}

/** Relay until the client closes its side, then finish the requests in progress. */
export async function runMcpBridge(
  target: McpServerConnection,
  input: Readable,
  output: Writable
): Promise<void> {
  const server = { ...target };
  const running = new Map<RequestId, AbortController>();
  const tasks = new Set<Promise<void>>();
  const send = (message: JsonRpcMessage): void => {
    output.write(`${JSON.stringify(message)}\n`);
  };

  async function relay(request: JsonRpcRequest): Promise<void> {
    const controller = new AbortController();
    running.set(request.id, controller);
    for await (const reply of askMcpServer(server, request, controller.signal)) {
      if (controller.signal.aborted) break; // A cancelled request gets no answer.
      const version = request.method === 'initialize' && reply.result?.protocolVersion;
      if (typeof version === 'string') server.protocolVersion = version;
      send(reply);
    }
    running.delete(request.id);
  }

  function receive(message: unknown): void {
    if (!isRpcMessage(message)) {
      send(failure(null, INVALID_REQUEST, 'Not a JSON-RPC message.'));
    } else if (message.method === 'notifications/cancelled') {
      running.get(message.params?.requestId as RequestId)?.abort();
    } else if (message.method === undefined || message.id === undefined || message.id === null) {
      // A notification or an answer: nothing to tell a server without state.
    } else if (message.method === 'ping') {
      // Asks whether this process is alive. The server does not know this method.
      send({ jsonrpc: '2.0', id: message.id, result: {} });
    } else {
      const task = relay(message as JsonRpcRequest).finally(() => tasks.delete(task));
      tasks.add(task);
    }
  }

  input.setEncoding('utf8');
  for await (const line of splitText(input, '\n')) {
    if (!line.trim()) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      send(failure(null, PARSE_ERROR, 'Invalid JSON.'));
      continue;
    }
    // Version 2025-03-26 allows several messages in one array.
    for (const message of Array.isArray(parsed) ? parsed : [parsed]) receive(message);
  }
  await Promise.all(tasks);
}
