/**
 * Tests for src/client/mcp-client.ts
 *
 * Tests MCP client functionality including retry logic,
 * error handling, and API communication.
 */

import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';
import axios, { AxiosError, AxiosHeaders } from 'axios';
import { MCPClient } from '../client/mcp-client';
import type { ChatStreamOptions } from '../client/types';

// Mock ora
vi.mock('ora', () => ({
  default: () => ({
    start: () => ({
      succeed: () => {},
      fail: () => {},
      text: '',
    }),
  }),
}));

// Mock chalk
vi.mock('chalk', () => ({
  default: {
    cyan: (s: string) => s,
    green: (s: string) => s,
    red: (s: string) => s,
  },
}));

describe('MCPClient', () => {
  describe('constructor', () => {
    test('should remove trailing slash from baseUrl', () => {
      const client = new MCPClient('http://localhost:3000/', 'api-key');
      // Access private field via any for testing
      expect((client as unknown as { baseUrl: string }).baseUrl).toBe('http://localhost:3000');
    });

    test('should use default options', () => {
      const client = new MCPClient('http://localhost:3000', 'api-key');
      expect((client as unknown as { maxRetries: number }).maxRetries).toBe(3);
      expect((client as unknown as { retryBaseDelay: number }).retryBaseDelay).toBe(1000);
    });

    test('should accept custom options', () => {
      const client = new MCPClient('http://localhost:3000', 'api-key', {
        maxRetries: 5,
        retryBaseDelay: 500,
        timeout: 60000,
      });
      expect((client as unknown as { maxRetries: number }).maxRetries).toBe(5);
      expect((client as unknown as { retryBaseDelay: number }).retryBaseDelay).toBe(500);
    });

    /**
     * Every CLI request carries `X-Client-Type: cli` so the server can
     * target this client tag for telemetry partitioning and selective
     * canaries. Both header-injection sites (axios constructor +
     * postStream's native fetch) are covered.
     */
    test('axios client config includes X-Client-Type: cli header', () => {
      const axiosCreateSpy = vi.spyOn(axios, 'create').mockReturnValue({
        post: vi.fn(),
        get: vi.fn(),
        defaults: { headers: { common: {} } },
      } as unknown as ReturnType<typeof axios.create>);

      new MCPClient('http://localhost:3000', 'api-key');

      expect(axiosCreateSpy).toHaveBeenCalledTimes(1);
      const config = axiosCreateSpy.mock.calls[0][0] as { headers: Record<string, string> };
      expect(config.headers['X-Client-Type']).toBe('cli');
      // X-API-Key remains, side-by-side, when supplied.
      expect(config.headers['X-API-Key']).toBe('api-key');

      axiosCreateSpy.mockRestore();
    });

    test('X-Client-Type still set even when no apiKey is supplied', () => {
      const axiosCreateSpy = vi.spyOn(axios, 'create').mockReturnValue({
        post: vi.fn(),
        get: vi.fn(),
        defaults: { headers: { common: {} } },
      } as unknown as ReturnType<typeof axios.create>);

      new MCPClient('http://localhost:3000');

      const config = axiosCreateSpy.mock.calls[0][0] as { headers: Record<string, string> };
      expect(config.headers['X-Client-Type']).toBe('cli');
      expect(config.headers['X-API-Key']).toBeUndefined();

      axiosCreateSpy.mockRestore();
    });
  });

  describe('callTool', () => {
    let axiosPostSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      axiosPostSpy = vi.spyOn(axios, 'create').mockReturnValue({
        post: vi.fn(() =>
          Promise.resolve({
            data: { result: { success: true }, isError: false },
          })
        ),
        get: vi.fn(() => Promise.resolve({ data: { status: 'ok' } })),
        defaults: { headers: { common: {} } },
      } as unknown as ReturnType<typeof axios.create>);
    });

    afterEach(() => {
      axiosPostSpy.mockRestore();
    });

    test('should return successful result', async () => {
      const client = new MCPClient('http://localhost:3000', 'api-key');
      const result = await client.callTool('test_tool', { arg: 'value' });

      expect(result.isError).toBe(false);
      expect(result.content).toEqual({ success: true });
    });

    test('should handle API error response', async () => {
      axiosPostSpy.mockReturnValue({
        post: vi.fn(() =>
          Promise.resolve({
            data: { result: 'Error message', isError: true },
          })
        ),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      } as unknown as ReturnType<typeof axios.create>);

      const client = new MCPClient('http://localhost:3000', 'api-key');
      const result = await client.callTool('test_tool', {});

      expect(result.isError).toBe(true);
      expect(result.content).toBe('Error message');
    });

    test.each([
      [
        { code: 'FEATURE_LOCKED', error: 'Search is locked' },
        {},
        /Feature unavailable \(403\).*Search is locked/s,
        'FEATURE_LOCKED',
      ],
      [
        '<html>challenge</html>',
        { 'cf-mitigated': 'challenge' },
        /Cloudflare browser challenge/,
        undefined,
      ],
      [
        { code: 'scope_missing', message: 'Missing search scope' },
        {},
        /Access denied \(403\).*Missing search scope/s,
        'scope_missing',
      ],
    ])(
      'classifies tool-call 403 while preserving result status and server code',
      async (data, headers, message, code) => {
        const error = new AxiosError('Request failed with status code 403');
        error.response = {
          status: 403,
          statusText: 'Forbidden',
          data,
          headers: new AxiosHeaders(headers),
          config: { headers: new AxiosHeaders() },
        };
        const post = vi.fn().mockRejectedValue(error);
        axiosPostSpy.mockReturnValue({
          post,
          get: vi.fn(),
          defaults: { headers: { common: {} } },
        } as unknown as ReturnType<typeof axios.create>);

        const client = new MCPClient('https://app.deposium.ai', 'api-key');
        const result = await client.callTool('search_hub', {});

        expect(post).toHaveBeenCalledOnce();
        expect(result.isError).toBe(true);
        expect(result.content).toMatchObject({
          status: 403,
          message: expect.stringMatching(message),
        });
        expect((result.content as { code?: string }).code).toBe(code);
      }
    );
  });

  describe('retry logic', () => {
    test('should not retry on successful response', async () => {
      let callCount = 0;

      const mockAxios = {
        post: vi.fn(() => {
          callCount++;
          return Promise.resolve({
            data: { result: 'success', isError: false },
          });
        }),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };

      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key');
      await client.callTool('test', {});

      expect(callCount).toBe(1);
    });

    test('should retry on 503 error', async () => {
      let callCount = 0;

      const mockAxios = {
        post: vi.fn(() => {
          callCount++;
          if (callCount < 3) {
            const error = new AxiosError('Service Unavailable');
            error.response = {
              status: 503,
              statusText: 'Service Unavailable',
              data: {},
              headers: {},
              config: { headers: new AxiosHeaders() },
            };
            return Promise.reject(error);
          }
          return Promise.resolve({
            data: { result: 'success', isError: false },
          });
        }),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };

      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key', {
        retryBaseDelay: 10, // Speed up test
      });

      const result = await client.callTool('deposium_search', {}, { spinner: false });

      expect(callCount).toBe(3);
      expect(result.isError).toBe(false);
    });

    test('should not retry on 401 error', async () => {
      let callCount = 0;

      const mockAxios = {
        post: vi.fn(() => {
          callCount++;
          const error = new AxiosError('Unauthorized');
          error.response = {
            status: 401,
            statusText: 'Unauthorized',
            data: { message: 'Invalid API key' },
            headers: {},
            config: { headers: new AxiosHeaders() },
          };
          return Promise.reject(error);
        }),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };

      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key');

      await expect(client.callTool('test', {})).rejects.toThrow('Authentication failed');
      expect(callCount).toBe(1); // No retries
    });

    test('should not retry on 404 error', async () => {
      let callCount = 0;

      const mockAxios = {
        post: vi.fn(() => {
          callCount++;
          const error = new AxiosError('Not Found');
          error.response = {
            status: 404,
            statusText: 'Not Found',
            data: { message: 'Tool not found' },
            headers: {},
            config: { headers: new AxiosHeaders() },
          };
          return Promise.reject(error);
        }),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };

      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key');
      const result = await client.callTool('test', {});

      expect(callCount).toBe(1); // No retries
      expect(result.isError).toBe(true);
    });

    test('should respect maxRetries setting', async () => {
      let callCount = 0;

      const mockAxios = {
        post: vi.fn(() => {
          callCount++;
          const error = new AxiosError('Service Unavailable');
          error.response = {
            status: 503,
            statusText: 'Service Unavailable',
            data: {},
            headers: {},
            config: { headers: new AxiosHeaders() },
          };
          return Promise.reject(error);
        }),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };

      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key', {
        maxRetries: 2,
        retryBaseDelay: 10,
      });

      const result = await client.callTool('deposium_search', {}, { spinner: false });

      // 1 initial + 2 retries = 3 total
      expect(callCount).toBe(3);
      expect(result.isError).toBe(true);
    });
  });

  describe('error handling', () => {
    test('should throw on ECONNREFUSED', async () => {
      const mockAxios = {
        post: vi.fn(() => {
          const error = new AxiosError('Connection refused');
          error.code = 'ECONNREFUSED';
          return Promise.reject(error);
        }),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };

      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key');

      await expect(client.callTool('test', {})).rejects.toThrow('Cannot connect to Deposium API');
    });

    test('should not expose stack traces in error response', async () => {
      const mockAxios = {
        post: vi.fn(() => {
          const error = new AxiosError('Server Error');
          error.response = {
            status: 500,
            statusText: 'Internal Server Error',
            data: {
              message: 'Something went wrong',
              stack: 'Error: at Function.xyz\n    at Object.<anonymous>',
              error: {
                message: 'Inner error',
                stack: 'Inner stack trace',
                code: 'ERR_INTERNAL',
              },
            },
            headers: {},
            config: { headers: new AxiosHeaders() },
          };
          return Promise.reject(error);
        }),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };

      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key');
      const result = await client.callTool('test', {});

      expect(result.isError).toBe(true);
      expect(result.content.message).toBe('Something went wrong');
      expect(result.content.stack).toBeUndefined(); // Stack should be removed
      expect(result.content.error?.stack).toBeUndefined(); // Nested stack should be removed
      expect(result.content.error?.code).toBe('ERR_INTERNAL'); // Safe fields preserved
    });

    test('should include requestId in error response', async () => {
      const mockAxios = {
        post: vi.fn(() => {
          const error = new AxiosError('Server Error');
          error.response = {
            status: 500,
            statusText: 'Internal Server Error',
            data: { message: 'Error' },
            headers: {},
            config: { headers: new AxiosHeaders() },
          };
          return Promise.reject(error);
        }),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };

      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key');
      const result = await client.callTool('test', {});

      expect(result.content.requestId).toBeDefined();
      expect(result.content.requestId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
      );
    });
  });

  describe('listTools', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    test('should return tools array on success', async () => {
      const mockTools = [{ name: 'tool1' }, { name: 'tool2' }];

      const mockAxios = {
        post: vi.fn(() =>
          Promise.resolve({
            data: { result: { tools: mockTools }, isError: false },
          })
        ),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };

      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key');
      const tools = await client.listTools();

      expect(tools).toEqual(mockTools);
    });

    test('reuses one UUID request ID across retries', async () => {
      const requestIds: string[] = [];
      let attempt = 0;
      const mockAxios = {
        post: vi.fn(
          (_path: string, _body: unknown, options?: { headers?: Record<string, string> }) => {
            requestIds.push(options?.headers?.['X-Request-ID'] ?? '');
            attempt += 1;
            if (attempt === 1) {
              const error = new AxiosError('Service Unavailable');
              error.response = {
                status: 503,
                statusText: 'Service Unavailable',
                data: {},
                headers: {},
                config: { headers: new AxiosHeaders() },
              };
              return Promise.reject(error);
            }
            return Promise.resolve({
              data: { result: { tools: [{ name: 'tool1' }] }, isError: false },
            });
          }
        ),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };
      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );
      const client = new MCPClient('http://localhost:3000', 'api-key', {
        maxRetries: 1,
        retryBaseDelay: 1,
      });

      await expect(client.listTools()).resolves.toEqual([{ name: 'tool1' }]);

      expect(requestIds).toHaveLength(2);
      expect(new Set(requestIds).size).toBe(1);
      expect(requestIds[0]).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
      );
    });

    test('rejects a failed catalogue rather than reporting an empty one', async () => {
      const mockAxios = {
        post: vi.fn(() =>
          Promise.resolve({
            data: { result: 'Error', isError: true },
          })
        ),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };

      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key');
      await expect(client.listTools()).rejects.toThrow('Error');
      consoleSpy.mockRestore();
    });
  });

  describe('health', () => {
    test('should return health data on success', async () => {
      const healthData = { status: 'healthy', services: { mcp: 'up' } };

      const mockAxios = {
        post: vi.fn(() => Promise.resolve({ data: {} })),
        get: vi.fn(() => Promise.resolve({ data: healthData })),
        defaults: { headers: { common: {} } },
      };

      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key');
      const result = await client.health();

      expect(result).toEqual(healthData);
    });

    test('should throw on connection refused', async () => {
      const mockAxios = {
        post: vi.fn(() => Promise.resolve({ data: {} })),
        get: vi.fn(() => {
          const error = new AxiosError('Connection refused');
          error.code = 'ECONNREFUSED';
          return Promise.reject(error);
        }),
        defaults: { headers: { common: {} } },
      };

      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key');

      await expect(client.health()).rejects.toThrow('Cannot connect to Deposium API');
    });
  });

  describe('chatStream', () => {
    let fetchSpy: ReturnType<typeof vi.spyOn>;

    afterEach(() => {
      fetchSpy?.mockRestore();
    });

    function makeSSE(events: Array<{ event: string; data: unknown }>): string {
      return events.map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`).join('');
    }

    function mockFetchSSE(sseBody: string, status = 200, headers: Record<string, string> = {}) {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(sseBody));
          controller.close();
        },
      });

      fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        statusText: status === 200 ? 'OK' : 'Error',
        headers: new Headers(headers),
        body: stream,
        text: () => Promise.resolve(''),
      } as Response);
    }

    test('should use /chat-stream path for Edge Runtime (default)', async () => {
      const sse = makeSSE([
        { event: 'token', data: { token: 'Hello' } },
        { event: 'done', data: { total_duration_ms: 100, tools_called: [] } },
      ]);
      mockFetchSSE(sse);

      const mockAxios = {
        post: vi.fn(() => Promise.resolve({ data: {} })),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };
      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key');
      const tokens: string[] = [];

      await client.chatStream('http://localhost:9000', 'test message', {
        onToken: (t) => tokens.push(t),
      });

      expect(fetchSpy).toHaveBeenCalledWith(
        'http://localhost:9000/chat-stream',
        expect.objectContaining({ method: 'POST' })
      );
      expect(tokens).toEqual(['Hello']);
    });

    test('should use /api/chat-stream path with directMcp=true', async () => {
      const sse = makeSSE([
        { event: 'token', data: { token: 'Direct' } },
        { event: 'done', data: { total_duration_ms: 50, tools_called: [] } },
      ]);
      mockFetchSSE(sse);

      const mockAxios = {
        post: vi.fn(() => Promise.resolve({ data: {} })),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };
      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key');
      const tokens: string[] = [];

      await client.chatStream('http://localhost:4001', 'test', {
        directMcp: true,
        onToken: (t) => tokens.push(t),
      });

      expect(fetchSpy).toHaveBeenCalledWith(
        'http://localhost:4001/api/chat-stream',
        expect.objectContaining({ method: 'POST' })
      );
      expect(tokens).toEqual(['Direct']);
    });

    test('should include X-API-Key header in request', async () => {
      mockFetchSSE(makeSSE([{ event: 'done', data: { total_duration_ms: 0, tools_called: [] } }]));

      const mockAxios = {
        post: vi.fn(() => Promise.resolve({ data: {} })),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };
      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'my-secret-key');
      await client.chatStream('http://localhost:9000', 'hi', { onToken: () => {} });

      const fetchCall = fetchSpy!.mock.calls[0];
      const reqInit = fetchCall[1] as RequestInit;
      expect((reqInit.headers as Record<string, string>)['X-API-Key']).toBe('my-secret-key');
    });

    /**
     * The postStream path (native fetch) must send
     * `Accept: application/json, text/event-stream` — `/mcp` hard-requires
     * both content types via its `acceptHeaderGuard` and 406s any bare
     * fetch call (which defaults to the wildcard). Regression guard for the
     * `deposium validate` 406 that shipped in v1.4.3.
     */
    test('postStream path includes Accept: application/json, text/event-stream', async () => {
      mockFetchSSE(makeSSE([{ event: 'done', data: { total_duration_ms: 0, tools_called: [] } }]));

      const mockAxios = {
        post: vi.fn(() => Promise.resolve({ data: {} })),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };
      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'k');
      await client.chatStream('http://localhost:9000', 'hi', { onToken: () => {} });

      const fetchCall = fetchSpy!.mock.calls[0];
      const reqInit = fetchCall[1] as RequestInit;
      expect((reqInit.headers as Record<string, string>)['Accept']).toBe(
        'application/json, text/event-stream'
      );
    });

    /**
     * The postStream path (native fetch) must also carry
     * `X-Client-Type: cli`. This is a second injection site distinct
     * from the axios constructor.
     */
    test('postStream path includes X-Client-Type: cli header', async () => {
      mockFetchSSE(makeSSE([{ event: 'done', data: { total_duration_ms: 0, tools_called: [] } }]));

      const mockAxios = {
        post: vi.fn(() => Promise.resolve({ data: {} })),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };
      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'k');
      await client.chatStream('http://localhost:9000', 'hi', { onToken: () => {} });

      const fetchCall = fetchSpy!.mock.calls[0];
      const reqInit = fetchCall[1] as RequestInit;
      expect((reqInit.headers as Record<string, string>)['X-Client-Type']).toBe('cli');
    });

    test('should throw on 401 authentication error', async () => {
      fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        headers: new Headers(),
        text: () => Promise.resolve(''),
      } as Response);

      const mockAxios = {
        post: vi.fn(() => Promise.resolve({ data: {} })),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };
      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'bad-key');

      await expect(
        client.chatStream('http://localhost:9000', 'hi', { onToken: () => {} })
      ).rejects.toThrow('Authentication failed (401)');
    });

    test('should throw on 429 with Retry-After header', async () => {
      fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        status: 429,
        statusText: 'Too Many Requests',
        headers: new Headers({ 'Retry-After': '30' }),
        text: () => Promise.resolve(''),
      } as Response);

      const mockAxios = {
        post: vi.fn(() => Promise.resolve({ data: {} })),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };
      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key');

      await expect(
        client.chatStream('http://localhost:9000', 'hi', { onToken: () => {} })
      ).rejects.toThrow(/Rate limit exceeded.*429/);

      // Verify the error message includes the Retry-After value
      try {
        await client.chatStream('http://localhost:9000', 'hi', { onToken: () => {} });
      } catch (error) {
        expect((error as Error).message).toContain('30 seconds');
        expect((error as Error).message).toContain('rate-limit tier');
      }
    });

    test('should use the CLI route of the app with viaApp=true', async () => {
      mockFetchSSE(makeSSE([{ event: 'done', data: { total_duration_ms: 50, tools_called: [] } }]));
      await new MCPClient('http://localhost:3000', 'api-key').chatStream(
        'https://app.example.test/',
        'hi',
        { viaApp: true, onToken: () => {} }
      );
      expect(fetchSpy.mock.calls[0][0]).toBe('https://app.example.test/api/cli/chat-stream');
    });

    test.each([
      {
        name: 'missing credits',
        status: 402,
        body: { error: 'Insufficient credits', code: 'INSUFFICIENT_CREDITS' },
        shown: 'Not enough credits (402)',
        hidden: 'Insufficient credits',
      },
      {
        name: 'too many chats at once',
        status: 429,
        body: {
          code: 'CHAT_CAPACITY_EXCEEDED',
          message: 'Too many concurrent chats (2). Your plan allows 2 simultaneous chats.',
        },
        shown: 'Your plan allows 2 simultaneous chats.',
        hidden: 'Retry after',
      },
    ])('should explain a refusal for $name', async ({ status, body, shown, hidden }) => {
      fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(new Response(JSON.stringify(body), { status }));
      const failure = await new MCPClient('http://localhost:3000', 'api-key')
        .chatStream('https://app.example.test', 'hi', { viaApp: true, onToken: () => {} })
        .catch((error: Error) => error.message);
      expect(failure).toContain(shown);
      expect(failure).not.toContain(hidden);
    });

    test('should default Retry-After to 60 seconds when header missing', async () => {
      fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        status: 429,
        statusText: 'Too Many Requests',
        headers: new Headers(),
        text: () => Promise.resolve(''),
      } as Response);

      const mockAxios = {
        post: vi.fn(() => Promise.resolve({ data: {} })),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };
      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key');

      try {
        await client.chatStream('http://localhost:9000', 'hi', { onToken: () => {} });
      } catch (error) {
        expect((error as Error).message).toContain('60 seconds');
      }
    });

    test('should dispatch citation events', async () => {
      const citation = {
        document_id: 'doc-1',
        document_name: 'Guide.pdf',
        page: 5,
        snippet: 'relevant text',
        score: 0.95,
      };
      const sse = makeSSE([
        { event: 'token', data: { token: 'See: ' } },
        { event: 'citation', data: citation },
        { event: 'done', data: { total_duration_ms: 200, tools_called: [] } },
      ]);
      mockFetchSSE(sse);

      const mockAxios = {
        post: vi.fn(() => Promise.resolve({ data: {} })),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };
      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key');
      const citations: unknown[] = [];

      await client.chatStream('http://localhost:9000', 'question', {
        onToken: () => {},
        onCitation: (c) => citations.push(c),
      });

      expect(citations).toHaveLength(1);
      expect(citations[0]).toMatchObject({
        document_id: 'doc-1',
        document_name: 'Guide.pdf',
        page: 5,
      });
    });

    test('should strip trailing slash from streamBaseUrl', async () => {
      mockFetchSSE(makeSSE([{ event: 'done', data: { total_duration_ms: 0, tools_called: [] } }]));

      const mockAxios = {
        post: vi.fn(() => Promise.resolve({ data: {} })),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };
      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key');
      await client.chatStream('http://localhost:9000/', 'hi', { onToken: () => {} });

      expect(fetchSpy).toHaveBeenCalledWith(
        'http://localhost:9000/chat-stream', // No double slash
        expect.any(Object)
      );
    });

    test('should throw on generic HTTP errors with status and body', async () => {
      fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        status: 502,
        statusText: 'Bad Gateway',
        headers: new Headers(),
        text: () => Promise.resolve('upstream error'),
      } as Response);

      const mockAxios = {
        post: vi.fn(() => Promise.resolve({ data: {} })),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      };
      vi.spyOn(axios, 'create').mockReturnValue(
        mockAxios as unknown as ReturnType<typeof axios.create>
      );

      const client = new MCPClient('http://localhost:3000', 'api-key');

      await expect(
        client.chatStream('http://localhost:9000', 'hi', { onToken: () => {} })
      ).rejects.toThrow(/Chat stream error.*502.*upstream error/);
    });

    test('ECONNREFUSED is normalized to the same message every other method emits', async () => {
      // Native fetch wraps the underlying socket error in `cause`. Verify
      // postStream catches it and produces the friendly "Cannot connect to
      // Deposium API at..." message instead of leaking "fetch failed".
      const connErr = new TypeError('fetch failed');
      (connErr as unknown as { cause: { code: string } }).cause = { code: 'ECONNREFUSED' };
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(connErr);

      vi.spyOn(axios, 'create').mockReturnValue({
        post: vi.fn(() => Promise.resolve({ data: {} })),
        get: vi.fn(() => Promise.resolve({ data: {} })),
        defaults: { headers: { common: {} } },
      } as unknown as ReturnType<typeof axios.create>);

      const client = new MCPClient('http://localhost:3000', 'api-key');
      await expect(
        client.chatStream('http://localhost:9000', 'hi', { onToken: () => {} })
      ).rejects.toThrow(/Cannot connect to Deposium API at http:\/\/localhost:3000/);
    });
  });
});

describe('MCPAuthError (structured 401 from /api/cli/mcp)', () => {
  test('errorCode defaults to "unknown" when missing in body', async () => {
    const { MCPAuthError } = await import('../client/mcp-client');
    const err = new MCPAuthError({ message: 'Whatever' });
    expect(err.errorCode).toBe('unknown');
    expect(err.message).toContain('Whatever');
  });

  test('formats hint + docs into the message', async () => {
    const { MCPAuthError } = await import('../client/mcp-client');
    const err = new MCPAuthError({
      message: 'Invalid API key format',
      error_code: 'format_invalid',
      hint: 'Key must match `dep_(live|test)_<43 base64url chars>`.',
      docs: 'https://docs.deposium.io/api-authentication',
    });
    expect(err.errorCode).toBe('format_invalid');
    expect(err.hint).toContain('dep_(live|test)');
    expect(err.docsUrl).toBe('https://docs.deposium.io/api-authentication');
    expect(err.message).toContain('💡');
    expect(err.message).toContain('📖');
    expect(err.name).toBe('MCPAuthError');
  });

  test('SSE 401 with structured body throws MCPAuthError', async () => {
    const { MCPClient, MCPAuthError } = await import('../client/mcp-client');

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      headers: new Headers(),
      json: () =>
        Promise.resolve({
          error: 'MCP Auth Error',
          message: 'Key revoked',
          error_code: 'key_invalid',
          hint: 'Generate a new key via `deposium api-keys create`.',
        }),
    } as Response);

    const mockAxios = {
      post: vi.fn(() => Promise.resolve({ data: {} })),
      get: vi.fn(() => Promise.resolve({ data: {} })),
      defaults: { headers: { common: {} } },
    };
    vi.spyOn(axios, 'create').mockReturnValue(
      mockAxios as unknown as ReturnType<typeof axios.create>
    );

    const client = new MCPClient('http://localhost:3000', 'revoked-key');

    let caught: unknown;
    try {
      await client.chatStream('http://localhost:9000', 'hi', { onToken: () => {} });
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(MCPAuthError);
    const err = caught as InstanceType<typeof MCPAuthError>;
    expect(err.errorCode).toBe('key_invalid');
    expect(err.hint).toContain('api-keys create');

    fetchSpy.mockRestore();
  });

  test('SSE 401 with non-structured body falls back to plain Error', async () => {
    const { MCPClient, MCPAuthError } = await import('../client/mcp-client');

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      headers: new Headers(),
      json: () => Promise.resolve({ message: 'token expired' }),
    } as Response);

    const mockAxios = {
      post: vi.fn(() => Promise.resolve({ data: {} })),
      get: vi.fn(() => Promise.resolve({ data: {} })),
      defaults: { headers: { common: {} } },
    };
    vi.spyOn(axios, 'create').mockReturnValue(
      mockAxios as unknown as ReturnType<typeof axios.create>
    );

    const client = new MCPClient('http://localhost:3000', 'expired-key');

    let caught: unknown;
    try {
      await client.chatStream('http://localhost:9000', 'hi', { onToken: () => {} });
    } catch (e) {
      caught = e;
    }

    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(MCPAuthError);
    expect((caught as Error).message).toContain('token expired');

    fetchSpy.mockRestore();
  });
});

// ============================================================================
// Wire format guard — pins HTTP method + path + body shape for every public
// MCPClient method. Refactors of authenticatedRequest / file splits MUST keep
// these contracts intact (server-side endpoints depend on them).
// ============================================================================
describe('MCPClient — wire format guard', () => {
  type AxiosLike = ReturnType<typeof axios.create>;

  function makeWireSpy() {
    const get = vi.fn().mockResolvedValue({ data: {} });
    const post = vi.fn().mockResolvedValue({ data: {} });
    const del = vi.fn().mockResolvedValue({ data: {} });
    vi.spyOn(axios, 'create').mockReturnValue({
      get,
      post,
      delete: del,
      defaults: { headers: { common: {} } },
    } as unknown as AxiosLike);
    return { get, post, delete: del };
  }

  let spy: ReturnType<typeof makeWireSpy>;
  let client: MCPClient;

  beforeEach(() => {
    spy = makeWireSpy();
    client = new MCPClient('http://localhost:3000', 'api-key');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('callTool → POST /api/cli/mcp { tool, params }', async () => {
    spy.post.mockResolvedValueOnce({ data: { result: {}, isError: false } });
    await client.callTool('search_hub', { q: 'test' });
    expect(spy.post).toHaveBeenCalledWith(
      '/api/cli/mcp',
      { tool: 'search_hub', params: { q: 'test' } },
      expect.objectContaining({
        headers: expect.objectContaining({ 'X-Request-ID': expect.any(String) }),
      })
    );
  });

  test('listSpaces → GET /api/spaces', async () => {
    spy.get.mockResolvedValueOnce({ data: { data: [], count: 0 } });
    await client.listSpaces();
    expect(spy.get).toHaveBeenCalledWith(
      '/api/spaces',
      expect.objectContaining({
        headers: expect.objectContaining({ 'X-Request-ID': expect.any(String) }),
      })
    );
  });

  test('listDocuments() → GET /api/v1/documents/ (no query string)', async () => {
    spy.get.mockResolvedValueOnce({ data: { ok: true, data: { items: [] } } });
    await client.listDocuments();
    expect(spy.get).toHaveBeenCalledWith('/api/v1/documents/', expect.anything());
  });

  test('REST 403 keeps the Axios response and server code with actionable wording', async () => {
    const error = new AxiosError('Request failed with status code 403', 'ERR_BAD_REQUEST');
    error.response = {
      status: 403,
      statusText: 'Forbidden',
      data: { code: 'FEATURE_LOCKED', error: 'Document access is locked' },
      headers: new AxiosHeaders(),
      config: { headers: new AxiosHeaders() },
    };
    spy.get.mockRejectedValueOnce(error);

    await expect(client.listDocuments()).rejects.toBe(error);
    expect(error.message).toMatch(/Feature unavailable \(403\).*Document access is locked/s);
    expect(error.code).toBe('ERR_BAD_REQUEST');
    expect(error.response?.status).toBe(403);
    expect((error.response?.data as { code: string }).code).toBe('FEATURE_LOCKED');
  });

  test('listDocuments({spaceId, limit, offset}) builds query string in order', async () => {
    spy.get.mockResolvedValueOnce({ data: { ok: true, data: { items: [] } } });
    await client.listDocuments({ spaceId: 'sp1', limit: 10, offset: 20 });
    expect(spy.get).toHaveBeenCalledWith(
      '/api/v1/documents/?space_id=sp1&limit=10&offset=20',
      expect.anything()
    );
  });

  test('listDocuments({offset: 0}) keeps offset (treats 0 as a valid value)', async () => {
    spy.get.mockResolvedValueOnce({ data: { ok: true, data: { items: [] } } });
    await client.listDocuments({ offset: 0 });
    expect(spy.get).toHaveBeenCalledWith('/api/v1/documents/?offset=0', expect.anything());
  });

  test('getDocument(id) → GET /api/v1/documents/:id', async () => {
    spy.get.mockResolvedValueOnce({ data: { ok: true, data: { id: 42 } } });
    await client.getDocument(42);
    expect(spy.get).toHaveBeenCalledWith('/api/v1/documents/42', expect.anything());
  });

  test('deleteDocument(id) → DELETE /api/v1/documents/:id', async () => {
    spy.delete.mockResolvedValueOnce({ data: { ok: true } });
    await client.deleteDocument(42);
    expect(spy.delete).toHaveBeenCalledWith('/api/v1/documents/42', expect.anything());
  });

  test('listApiKeys → GET /api/api-keys', async () => {
    spy.get.mockResolvedValueOnce({ data: { data: [] } });
    await client.listApiKeys();
    expect(spy.get).toHaveBeenCalledWith('/api/api-keys', expect.anything());
  });

  test('createApiKey(input) → POST /api/api-keys with input as body', async () => {
    spy.post.mockResolvedValueOnce({
      data: { id: 'k1', secret: 's', name: 'my-key', scopes: ['read'] },
    });
    await client.createApiKey({ name: 'my-key', scopes: ['read'] });
    expect(spy.post).toHaveBeenCalledWith(
      '/api/api-keys',
      { name: 'my-key', scopes: ['read'] },
      expect.anything()
    );
  });

  test('deleteApiKey(id) → DELETE /api/api-keys/:id', async () => {
    spy.delete.mockResolvedValueOnce({ data: { ok: true } });
    await client.deleteApiKey('k1');
    expect(spy.delete).toHaveBeenCalledWith('/api/api-keys/k1', expect.anything());
  });

  test('rotateApiKey(id) → POST /api/api-keys/:id/rotate (no body)', async () => {
    spy.post.mockResolvedValueOnce({ data: { id: 'k1', secret: 's2' } });
    await client.rotateApiKey('k1');
    expect(spy.post).toHaveBeenCalledWith('/api/api-keys/k1/rotate', undefined, expect.anything());
  });

  test('created and rotated keys expose the secret of the { data } answer', async () => {
    const answer = { data: { data: { id: 'k1', key: 'dep_live_full', key_prefix: 'dep_live' } } };
    const flat = {
      id: 'k1',
      key: 'dep_live_full',
      secret: 'dep_live_full',
      key_prefix: 'dep_live',
    };
    spy.post.mockResolvedValueOnce(answer).mockResolvedValueOnce(answer);
    await expect(client.createApiKey({ name: 'n' })).resolves.toEqual(flat);
    await expect(client.rotateApiKey('k1')).resolves.toEqual(flat);
  });

  test('getApiKeyUsage(id) → GET /api/api-keys/:id/usage', async () => {
    spy.get.mockResolvedValueOnce({ data: { count: 0 } });
    await client.getApiKeyUsage('k1');
    expect(spy.get).toHaveBeenCalledWith('/api/api-keys/k1/usage', expect.anything());
  });

  // Defense-in-depth: a CLI arg containing path separators, query
  // markers, or other reserved URL chars must NOT smuggle traversal or
  // extra params into the request path. Server should also reject, but
  // sending a malformed URL is policy-breaking at the client layer.
  test('getDocument(id) URL-encodes path-traversal attempts', async () => {
    spy.get.mockResolvedValueOnce({ data: { ok: true, data: {} } });
    await client.getDocument('../api-keys');
    expect(spy.get).toHaveBeenCalledWith('/api/v1/documents/..%2Fapi-keys', expect.anything());
  });

  test('deleteApiKey(id) URL-encodes query-param smuggling attempts', async () => {
    spy.delete.mockResolvedValueOnce({ data: { ok: true } });
    await client.deleteApiKey('k1?admin=true');
    expect(spy.delete).toHaveBeenCalledWith('/api/api-keys/k1%3Fadmin%3Dtrue', expect.anything());
  });

  test('rotateApiKey(id) URL-encodes whitespace and slashes', async () => {
    spy.post.mockResolvedValueOnce({ data: { id: 'x', secret: 's' } });
    await client.rotateApiKey('k1/../etc');
    expect(spy.post).toHaveBeenCalledWith(
      '/api/api-keys/k1%2F..%2Fetc/rotate',
      undefined,
      expect.anything()
    );
  });
});

/**
 * `handleSSEChunk` lives in client/sse-stream.ts and is the single
 * dispatcher for chat-mode SSE events. Its catch-scope contract is
 * load-bearing: malformed JSON gets silently skipped, but errors from
 * user-supplied event callbacks (onToken / onChatPrompt / …) MUST
 * propagate — swallowing them masks consumer bugs and makes the
 * stream look like it's silently stalling.
 */
describe('handleSSEChunk catch scope (client/sse-stream)', () => {
  // `as unknown as ChatStreamOptions` keeps the nominal type visible so
  // a future ChatStreamOptions change (new required field, signature
  // drift on onToken / onMetadata) surfaces here at compile time.
  // `as never` would silence those errors too aggressively.
  test('skips malformed JSON without throwing', async () => {
    const { handleSSEChunk } = await import('../client/sse-stream');
    const onToken = vi.fn();
    expect(() =>
      handleSSEChunk('event: token\ndata: {not valid json', {
        onToken,
      } as unknown as ChatStreamOptions)
    ).not.toThrow();
    expect(onToken).not.toHaveBeenCalled();
  });

  test('propagates errors thrown by consumer onToken callback', async () => {
    const { handleSSEChunk } = await import('../client/sse-stream');
    const onToken = vi.fn(() => {
      throw new Error('consumer bug');
    });
    expect(() =>
      handleSSEChunk('event: token\ndata: {"token":"hi"}', {
        onToken,
      } as unknown as ChatStreamOptions)
    ).toThrow('consumer bug');
    expect(onToken).toHaveBeenCalledWith('hi');
  });

  test('propagates errors thrown by consumer onMetadata callback', async () => {
    const { handleSSEChunk } = await import('../client/sse-stream');
    const onToken = vi.fn();
    const onMetadata = vi.fn(() => {
      throw new Error('zod assertion failed');
    });
    expect(() =>
      handleSSEChunk('event: metadata\ndata: {"foo":"bar"}', {
        onToken,
        onMetadata,
      } as unknown as ChatStreamOptions)
    ).toThrow('zod assertion failed');
  });

  // v1.5.0 — these four events used to be silently dropped by the
  // switch statement (no default, no case). Consumers displayed the
  // uncleaned draft and stored it as history, missing the trust signal
  // entirely.
  test('routes answer_replace to onAnswerReplace with parsed payload', async () => {
    const { handleSSEChunk } = await import('../client/sse-stream');
    const onToken = vi.fn();
    const onAnswerReplace = vi.fn();
    handleSSEChunk(
      'event: answer_replace\ndata: {"id":"a1","final_answer":"clean","reason":"guardian-swap"}',
      { onToken, onAnswerReplace } as unknown as ChatStreamOptions
    );
    expect(onAnswerReplace).toHaveBeenCalledWith({
      id: 'a1',
      final_answer: 'clean',
      reason: 'guardian-swap',
    });
  });

  test('routes answer_verified to onAnswerVerified', async () => {
    const { handleSSEChunk } = await import('../client/sse-stream');
    const onAnswerVerified = vi.fn();
    handleSSEChunk('event: answer_verified\ndata: {"id":"a1","final_hash":"deadbeef"}', {
      onToken: vi.fn(),
      onAnswerVerified,
    } as unknown as ChatStreamOptions);
    expect(onAnswerVerified).toHaveBeenCalledWith({ id: 'a1', final_hash: 'deadbeef' });
  });

  test('routes verification to onVerification', async () => {
    const { handleSSEChunk } = await import('../client/sse-stream');
    const onVerification = vi.fn();
    handleSSEChunk(
      'event: verification\ndata: {"validated":true,"passed":false,"action":"blocked","issues":[{"severity":"error","message":"unsupported claim"}]}',
      { onToken: vi.fn(), onVerification } as unknown as ChatStreamOptions
    );
    expect(onVerification).toHaveBeenCalledWith({
      validated: true,
      passed: false,
      action: 'blocked',
      issues: [{ severity: 'error', message: 'unsupported claim' }],
    });
  });

  test('routes answer_blocked to onAnswerBlocked', async () => {
    const { handleSSEChunk } = await import('../client/sse-stream');
    const onAnswerBlocked = vi.fn();
    handleSSEChunk(
      'event: answer_blocked\ndata: {"id":"a1","reason":"guardian","fallback_answer":"Safe answer"}',
      { onToken: vi.fn(), onAnswerBlocked } as unknown as ChatStreamOptions
    );
    expect(onAnswerBlocked).toHaveBeenCalledWith({
      id: 'a1',
      reason: 'guardian',
      fallback_answer: 'Safe answer',
    });
  });

  test('missing callback for verification/answer_replace is a silent no-op (SDK opt-in)', async () => {
    const { handleSSEChunk } = await import('../client/sse-stream');
    // No handler → nothing crashes, nothing surfaces (contrast with
    // chat_prompt which warns because dropping it stalls the stream).
    expect(() =>
      handleSSEChunk('event: answer_replace\ndata: {"id":"a1","final_answer":"x","reason":"r"}', {
        onToken: vi.fn(),
      } as unknown as ChatStreamOptions)
    ).not.toThrow();
  });
});

describe('truthful MCP outcomes', () => {
  afterEach(() => vi.restoreAllMocks());
  function response(data: unknown) {
    const post = vi.fn().mockResolvedValue({ data });
    vi.spyOn(axios, 'create').mockReturnValue({
      post,
      defaults: { headers: { common: {} } },
    } as unknown as ReturnType<typeof axios.create>);
    return new MCPClient('http://localhost:3000', 'test-key', { maxRetries: 0 });
  }
  test('a failed nested tool cannot show transport success', async () => {
    const client = response({
      result: [
        {
          type: 'text',
          text: JSON.stringify({ isError: true, content: [{ type: 'text', text: 'failed' }] }),
        },
      ],
    });
    const result = await client.callTool('corpus_stats', {});
    expect(result.isError).toBe(true);
  });
  test('missing result is an invalid response, not success with undefined', async () => {
    expect((await response({}).callTool('corpus_stats', {})).isError).toBe(true);
  });
  test('an empty catalogue is valid but malformed or missing catalogues are failures', async () => {
    await expect(response({ result: { tools: [] } }).listTools()).resolves.toEqual([]);
    await expect(response({ result: { tools: 'invalid' } }).listTools()).rejects.toThrow(
      'Invalid MCP'
    );
    await expect(response({}).listTools()).rejects.toThrow('Invalid MCP');
  });
});
