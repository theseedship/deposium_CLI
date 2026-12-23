/**
 * Tests for src/utils/auth.ts
 *
 * Tests API key validation and masking utilities.
 * Note: Interactive prompts are tested separately or mocked.
 */

import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';

// Mock the config module
vi.mock('../utils/config', () => ({
  getApiKey: vi.fn(() => undefined),
  isApiKeyOriginTrusted: () => true,
  getApiKeyOrigins: () => [],
  trustApiKeyOrigin: () => {},
  setApiKey: vi.fn(() => {}),
  hasApiKey: vi.fn(() => false),
}));

// Mock chalk
vi.mock('chalk', () => ({
  default: {
    yellow: (s: string) => s,
    red: (s: string) => s,
    green: (s: string) => s,
    gray: (s: string) => s,
    cyan: (s: string) => s,
  },
}));

// Mock inquirer
vi.mock('inquirer', () => ({
  default: {
    prompt: vi.fn(() => Promise.resolve({ apiKey: 'test-api-key-12345' })),
  },
}));

import {
  validateApiKeyWithServer,
  maskApiKey,
  ensureAuthenticated,
  promptApiKey,
  assertNotServiceKey,
  isNetworkDownError,
} from '../utils/auth';
import { getApiKey, setApiKey, hasApiKey } from '../utils/config';
import inquirer from 'inquirer';

describe('auth.ts', () => {
  describe('maskApiKey', () => {
    test('should mask long API keys showing first 8 chars', () => {
      const key = 'sk_live_1234567890abcdef';
      const masked = maskApiKey(key);
      expect(masked).toBe('sk_live_...');
    });

    test('should fully mask short API keys', () => {
      const key = 'short';
      const masked = maskApiKey(key);
      expect(masked).toBe('********');
    });

    test('should handle exactly 8 character keys', () => {
      const key = '12345678';
      const masked = maskApiKey(key);
      expect(masked).toBe('********');
    });

    test('should handle 9 character keys', () => {
      const key = '123456789';
      const masked = maskApiKey(key);
      expect(masked).toBe('12345678...');
    });
  });

  describe('validateApiKeyWithServer', () => {
    // Save original fetch
    const originalFetch = globalThis.fetch;

    afterEach(() => {
      globalThis.fetch = originalFetch;
    });

    test('should return true for valid API key', async () => {
      globalThis.fetch = vi.fn(() =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ valid: true }),
        } as Response)
      );

      const result = await validateApiKeyWithServer('http://localhost:3000', 'valid-key');
      expect(result).toBe(true);
    });

    test('should return false for invalid API key (401)', async () => {
      globalThis.fetch = vi.fn(() =>
        Promise.resolve({
          ok: false,
          status: 401,
          json: () => Promise.resolve({ valid: false }),
        } as Response)
      );

      const result = await validateApiKeyWithServer('http://localhost:3000', 'invalid-key');
      expect(result).toBe(false);
    });

    test('should throw on server error (500)', async () => {
      globalThis.fetch = vi.fn(() =>
        Promise.resolve({
          ok: false,
          status: 500,
          statusText: 'Internal Server Error',
          json: () => Promise.resolve({}),
        } as Response)
      );

      await expect(validateApiKeyWithServer('http://localhost:3000', 'some-key')).rejects.toThrow(
        'Validation failed'
      );
    });

    test('should return false when valid field is not true', async () => {
      globalThis.fetch = vi.fn(() =>
        Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ valid: false }),
        } as Response)
      );

      const result = await validateApiKeyWithServer('http://localhost:3000', 'key');
      expect(result).toBe(false);
    });

    test('should throw descriptive error on connection refused', async () => {
      const connectionError = new Error('fetch failed');
      (connectionError as NodeJS.ErrnoException).cause = { code: 'ECONNREFUSED' };

      globalThis.fetch = vi.fn(() => Promise.reject(connectionError));

      await expect(validateApiKeyWithServer('http://localhost:3000', 'key')).rejects.toThrow(
        'Cannot connect to Deposium API'
      );
    });

    test('should send correct headers', async () => {
      let capturedHeaders: HeadersInit | undefined;

      globalThis.fetch = vi.fn((url: string, options?: RequestInit) => {
        capturedHeaders = options?.headers;
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ valid: true }),
        } as Response);
      });

      await validateApiKeyWithServer('http://localhost:3000', 'test-key');

      expect(capturedHeaders).toBeDefined();
      const headers = capturedHeaders as Record<string, string>;
      expect(headers['Content-Type']).toBe('application/json');
      expect(headers['X-API-Key']).toBe('test-key');
    });

    test('H3 regression: 5xx-class error is thrown (no silent stored-key fallback)', async () => {
      globalThis.fetch = vi.fn(() =>
        Promise.resolve({
          ok: false,
          status: 503,
          statusText: 'Service Unavailable',
          json: () => Promise.resolve({}),
        } as Response)
      );

      await expect(validateApiKeyWithServer('http://localhost:3000', 'key')).rejects.toThrow(
        /Validation failed/
      );
    });

    test('should call correct endpoint', async () => {
      let capturedUrl: string | undefined;

      globalThis.fetch = vi.fn((url: string) => {
        capturedUrl = url;
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ valid: true }),
        } as Response);
      });

      await validateApiKeyWithServer('https://api.example.com', 'key');

      expect(capturedUrl).toBe('https://api.example.com/api/auth/validate-key');
    });
  });

  // ============================================================================
  // isNetworkDownError — H3 regression: distinguish network-down (fall back)
  // from server-broken (re-prompt). String matching is forbidden — only
  // structural error codes count.
  // ============================================================================
  describe('isNetworkDownError', () => {
    test('ECONNREFUSED with cause is classified as network-down', () => {
      const err = new Error('fetch failed');
      (err as { cause: unknown }).cause = { code: 'ECONNREFUSED' };
      expect(isNetworkDownError(err)).toBe(true);
    });

    test('ENOTFOUND (DNS miss) is classified as network-down', () => {
      const err = new Error('getaddrinfo failed');
      (err as { cause: unknown }).cause = { code: 'ENOTFOUND' };
      expect(isNetworkDownError(err)).toBe(true);
    });

    test('ETIMEDOUT and ECONNRESET are classified as network-down', () => {
      const t = new Error('timeout');
      (t as { cause: unknown }).cause = { code: 'ETIMEDOUT' };
      expect(isNetworkDownError(t)).toBe(true);

      const r = new Error('reset');
      (r as { cause: unknown }).cause = { code: 'ECONNRESET' };
      expect(isNetworkDownError(r)).toBe(true);
    });

    test('5xx-class validation error is NOT classified as network-down', () => {
      // validateApiKeyWithServer throws `Validation failed: <status>` for
      // non-ok / non-401 responses. That's the server responding — the
      // fallback path should re-prompt, not silently trust the cache.
      const err = new Error('Validation failed: Service Unavailable');
      expect(isNetworkDownError(err)).toBe(false);
    });

    test('the friendly "Cannot connect..." error is recognized as network-down', () => {
      // `validateApiKeyWithServer` rewrites ECONNREFUSED into a friendly
      // message before the caller sees it. Round-tripping must still
      // route into the offline-friendly fall-back branch.
      const err = new Error('Cannot connect to Deposium API at http://localhost:3003');
      expect(isNetworkDownError(err)).toBe(true);
    });

    test('arbitrary errors are NOT classified as network-down', () => {
      expect(isNetworkDownError(new Error('boom'))).toBe(false);
      expect(isNetworkDownError(undefined)).toBe(false);
      expect(isNetworkDownError('string error')).toBe(false);
    });
  });

  // ============================================================================
  // promptApiKey — interactive prompt + validate function
  // ============================================================================
  describe('promptApiKey', () => {
    afterEach(() => {
      vi.clearAllMocks();
    });

    test('returns trimmed key from inquirer', async () => {
      vi.mocked(inquirer.prompt).mockResolvedValueOnce({ apiKey: '  some-valid-key  ' });
      const key = await promptApiKey();
      expect(key).toBe('some-valid-key');
    });

    test('uses password input with mask=*', async () => {
      let captured: unknown;
      vi.mocked(inquirer.prompt).mockImplementationOnce(async (questions: unknown) => {
        captured = questions;
        return { apiKey: 'valid-key-12345' };
      });
      await promptApiKey();
      const q = (captured as Array<Record<string, unknown>>)[0];
      expect(q.type).toBe('password');
      expect(q.mask).toBe('*');
    });

    test('validate fn rejects empty key', async () => {
      let validate: ((s: string) => string | boolean) | undefined;
      vi.mocked(inquirer.prompt).mockImplementationOnce(async (questions: unknown) => {
        const q = (questions as Array<Record<string, unknown>>)[0];
        validate = q.validate as typeof validate;
        return { apiKey: 'valid-key-12345' };
      });
      await promptApiKey();
      expect(validate?.('')).toBe('API key cannot be empty');
      expect(validate?.('   ')).toBe('API key cannot be empty');
    });

    test('validate fn rejects short keys', async () => {
      let validate: ((s: string) => string | boolean) | undefined;
      vi.mocked(inquirer.prompt).mockImplementationOnce(async (questions: unknown) => {
        const q = (questions as Array<Record<string, unknown>>)[0];
        validate = q.validate as typeof validate;
        return { apiKey: 'valid-key-12345' };
      });
      await promptApiKey();
      expect(validate?.('short')).toBe('API key seems too short');
    });

    test('validate fn accepts well-formed keys', async () => {
      let validate: ((s: string) => string | boolean) | undefined;
      vi.mocked(inquirer.prompt).mockImplementationOnce(async (questions: unknown) => {
        const q = (questions as Array<Record<string, unknown>>)[0];
        validate = q.validate as typeof validate;
        return { apiKey: 'valid-key-12345' };
      });
      await promptApiKey();
      expect(validate?.('dep_live_xxxxxxxxxxxx')).toBe(true);
    });

    test('validate fn rejects pasted dep_svc_* service-keys', async () => {
      let validate: ((s: string) => string | boolean) | undefined;
      vi.mocked(inquirer.prompt).mockImplementationOnce(async (questions: unknown) => {
        const q = (questions as Array<Record<string, unknown>>)[0];
        validate = q.validate as typeof validate;
        return { apiKey: 'dep_live_validKey12345' };
      });
      await promptApiKey();
      const result = validate?.('dep_svc_serverSideOnly12345');
      expect(typeof result).toBe('string');
      expect(result).toMatch(/Service-keys.*user-key/);
    });
  });

  // ============================================================================
  // assertNotServiceKey — pre-flight defense against service-key misuse
  // ============================================================================
  describe('assertNotServiceKey', () => {
    test('accepts dep_live_* user-keys', () => {
      expect(() => assertNotServiceKey('dep_live_validUserKey12345', 'env')).not.toThrow();
    });

    test('accepts dep_test_* user-keys', () => {
      expect(() => assertNotServiceKey('dep_test_validTestKey12345', 'stored')).not.toThrow();
    });

    test('rejects dep_svc_* with env-var source hint', () => {
      expect(() => assertNotServiceKey('dep_svc_serverOnly12345', 'env')).toThrow(
        /DEPOSIUM_API_KEY env var.*service-key/s
      );
    });

    test('rejects dep_svc_* with stored-source hint', () => {
      expect(() => assertNotServiceKey('dep_svc_serverOnly12345', 'stored')).toThrow(
        /~\/\.deposium\/credentials.*service-key/s
      );
    });

    test('error message points users to the Deposium UI for a user-key', () => {
      try {
        assertNotServiceKey('dep_svc_x', 'env');
      } catch (e) {
        expect((e as Error).message).toMatch(/Deposium UI/);
        expect((e as Error).message).toMatch(/dep_live_\* or dep_test_\*/);
      }
    });
  });

  // ============================================================================
  // ensureAuthenticated — orchestration of stored key + retry-prompt loop
  // ============================================================================
  describe('ensureAuthenticated', () => {
    const originalFetch = globalThis.fetch;

    let logSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      vi.clearAllMocks();
      logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    });

    afterEach(() => {
      globalThis.fetch = originalFetch;
      logSpy.mockRestore();
      vi.restoreAllMocks();
    });

    function mockFetchResponse(status: number, body: unknown = {}) {
      globalThis.fetch = vi.fn(() =>
        Promise.resolve({
          ok: status >= 200 && status < 300,
          status,
          statusText: status === 500 ? 'Internal Server Error' : 'OK',
          json: () => Promise.resolve(body),
        } as Response)
      );
    }

    test('stored key valid → returns it without prompting', async () => {
      vi.mocked(hasApiKey).mockReturnValue(true);
      vi.mocked(getApiKey).mockReturnValue('stored-valid-key');
      mockFetchResponse(200, { valid: true });

      const result = await ensureAuthenticated('http://localhost:3000');

      expect(result).toBe('stored-valid-key');
      expect(inquirer.prompt).not.toHaveBeenCalled();
      expect(setApiKey).not.toHaveBeenCalled();
    });

    test('DEPOSIUM_API_KEY env var → returns it without server validation or prompting', async () => {
      const previous = process.env.DEPOSIUM_API_KEY;
      process.env.DEPOSIUM_API_KEY = 'env-key-12345';
      // Even with no stored key and no fetch mock, env var should short-circuit.
      vi.mocked(hasApiKey).mockReturnValue(false);
      const fetchSpy = vi.fn();
      globalThis.fetch = fetchSpy as unknown as typeof globalThis.fetch;

      try {
        const result = await ensureAuthenticated('http://localhost:3000');
        expect(result).toBe('env-key-12345');
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(inquirer.prompt).not.toHaveBeenCalled();
        expect(setApiKey).not.toHaveBeenCalled();
      } finally {
        if (previous === undefined) delete process.env.DEPOSIUM_API_KEY;
        else process.env.DEPOSIUM_API_KEY = previous;
      }
    });

    test('DEPOSIUM_API_KEY env var trims whitespace', async () => {
      const previous = process.env.DEPOSIUM_API_KEY;
      process.env.DEPOSIUM_API_KEY = '  env-key-trimmed  ';
      vi.mocked(hasApiKey).mockReturnValue(false);
      globalThis.fetch = vi.fn() as unknown as typeof globalThis.fetch;

      try {
        const result = await ensureAuthenticated('http://localhost:3000');
        expect(result).toBe('env-key-trimmed');
      } finally {
        if (previous === undefined) delete process.env.DEPOSIUM_API_KEY;
        else process.env.DEPOSIUM_API_KEY = previous;
      }
    });

    test('DEPOSIUM_API_KEY env var takes priority over stored key', async () => {
      const previous = process.env.DEPOSIUM_API_KEY;
      process.env.DEPOSIUM_API_KEY = 'env-key-wins';
      vi.mocked(hasApiKey).mockReturnValue(true);
      vi.mocked(getApiKey).mockReturnValue('stored-loses');
      globalThis.fetch = vi.fn() as unknown as typeof globalThis.fetch;

      try {
        const result = await ensureAuthenticated('http://localhost:3000');
        expect(result).toBe('env-key-wins');
      } finally {
        if (previous === undefined) delete process.env.DEPOSIUM_API_KEY;
        else process.env.DEPOSIUM_API_KEY = previous;
      }
    });

    test('DEPOSIUM_API_KEY=dep_svc_* throws service-key rejection (pre-server-call)', async () => {
      const previous = process.env.DEPOSIUM_API_KEY;
      process.env.DEPOSIUM_API_KEY = 'dep_svc_AKMSecretValueServerOnly';
      const fetchSpy = vi.fn();
      globalThis.fetch = fetchSpy as unknown as typeof globalThis.fetch;

      try {
        await expect(ensureAuthenticated('http://localhost:3000')).rejects.toThrow(
          /service-key.*server-side agent traffic only/s
        );
        // Must reject before any HTTP call — failing fast is the whole point.
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        if (previous === undefined) delete process.env.DEPOSIUM_API_KEY;
        else process.env.DEPOSIUM_API_KEY = previous;
      }
    });

    test('stored dep_svc_* key throws with stored-source hint', async () => {
      const previous = process.env.DEPOSIUM_API_KEY;
      delete process.env.DEPOSIUM_API_KEY;
      vi.mocked(hasApiKey).mockReturnValue(true);
      vi.mocked(getApiKey).mockReturnValue('dep_svc_AKMSecretValueServerOnly');

      try {
        await expect(ensureAuthenticated('http://localhost:3000')).rejects.toThrow(
          /~\/\.deposium\/credentials.*service-key/s
        );
      } finally {
        if (previous !== undefined) process.env.DEPOSIUM_API_KEY = previous;
      }
    });

    test('empty DEPOSIUM_API_KEY env var falls through to stored-key flow', async () => {
      const previous = process.env.DEPOSIUM_API_KEY;
      process.env.DEPOSIUM_API_KEY = '   ';
      vi.mocked(hasApiKey).mockReturnValue(true);
      vi.mocked(getApiKey).mockReturnValue('stored-key');
      mockFetchResponse(200, { valid: true });

      try {
        const result = await ensureAuthenticated('http://localhost:3000');
        expect(result).toBe('stored-key');
      } finally {
        if (previous === undefined) delete process.env.DEPOSIUM_API_KEY;
        else process.env.DEPOSIUM_API_KEY = previous;
      }
    });

    test('stored key invalid → falls through to prompt loop and saves new key', async () => {
      vi.mocked(hasApiKey).mockReturnValue(true);
      vi.mocked(getApiKey).mockReturnValue('stale-key');
      // first call (stored validation) returns 200 with valid:false → invalid
      // second call (prompted key validation) returns 200 with valid:true
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ valid: false }),
        } as Response)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ valid: true }),
        } as Response);
      globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;

      vi.mocked(inquirer.prompt).mockResolvedValueOnce({ apiKey: 'fresh-key-12345' });

      const result = await ensureAuthenticated('http://localhost:3000');

      expect(result).toBe('fresh-key-12345');
      expect(setApiKey).toHaveBeenCalledWith('fresh-key-12345');
    });

    test('stored key + connection error → returns stored key with warning', async () => {
      vi.mocked(hasApiKey).mockReturnValue(true);
      vi.mocked(getApiKey).mockReturnValue('offline-key');
      const connErr = new Error('fetch failed');
      (connErr as NodeJS.ErrnoException).cause = { code: 'ECONNREFUSED' };
      globalThis.fetch = vi.fn(() => Promise.reject(connErr));

      const result = await ensureAuthenticated('http://localhost:3000');

      expect(result).toBe('offline-key');
      expect(inquirer.prompt).not.toHaveBeenCalled();
      // warned the user (offline-friendly path)
      const logs = logSpy.mock.calls.map((c) => String(c[0]));
      expect(logs.some((s) => /Could not reach Deposium API/i.test(s))).toBe(true);
    });

    test('H3 regression: stored key + 5xx server error → re-prompts (does NOT silently trust cache)', async () => {
      vi.mocked(hasApiKey).mockReturnValue(true);
      vi.mocked(getApiKey).mockReturnValue('stored-key');
      // 5xx → validateApiKeyWithServer throws "Validation failed: ..."
      globalThis.fetch = vi
        .fn()
        // first call: 5xx during stored-key validation
        .mockResolvedValueOnce({
          ok: false,
          status: 503,
          statusText: 'Service Unavailable',
          json: () => Promise.resolve({}),
        } as Response)
        // second call: the re-prompted key validates successfully
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ valid: true }),
        } as Response);
      vi.mocked(inquirer.prompt).mockResolvedValueOnce({ apiKey: 'fresh-key-12345' });

      const result = await ensureAuthenticated('http://localhost:3000');

      // The OLD behavior silently returned 'stored-key' on 5xx. The fix
      // re-prompts and saves the new key.
      expect(result).toBe('fresh-key-12345');
      expect(setApiKey).toHaveBeenCalledWith('fresh-key-12345');
    });

    test('no stored key → prompts, validates, saves', async () => {
      vi.mocked(hasApiKey).mockReturnValue(false);
      mockFetchResponse(200, { valid: true });
      vi.mocked(inquirer.prompt).mockResolvedValueOnce({ apiKey: 'new-key-12345' });

      const result = await ensureAuthenticated('http://localhost:3000');

      expect(result).toBe('new-key-12345');
      expect(setApiKey).toHaveBeenCalledWith('new-key-12345');
    });

    test('first attempt invalid, second succeeds (within retry loop)', async () => {
      vi.mocked(hasApiKey).mockReturnValue(false);
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 401,
          json: () => Promise.resolve({}),
        } as Response)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ valid: true }),
        } as Response);
      globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;

      vi.mocked(inquirer.prompt)
        .mockResolvedValueOnce({ apiKey: 'wrong-key-12345' })
        .mockResolvedValueOnce({ apiKey: 'right-key-12345' });

      const result = await ensureAuthenticated('http://localhost:3000');

      expect(result).toBe('right-key-12345');
      expect(setApiKey).toHaveBeenCalledWith('right-key-12345');
      expect(setApiKey).toHaveBeenCalledTimes(1);
      expect(inquirer.prompt).toHaveBeenCalledTimes(2);
    });

    test('all 3 attempts fail → process.exit(1)', async () => {
      vi.mocked(hasApiKey).mockReturnValue(false);
      // every fetch returns 401 (invalid key)
      globalThis.fetch = vi.fn(() =>
        Promise.resolve({
          ok: false,
          status: 401,
          json: () => Promise.resolve({}),
        } as Response)
      );

      vi.mocked(inquirer.prompt).mockResolvedValue({ apiKey: 'always-wrong-12345' });

      const exitError = new Error('__TEST_EXIT__');
      const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw exitError;
      });

      await expect(ensureAuthenticated('http://localhost:3000')).rejects.toBe(exitError);
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(inquirer.prompt).toHaveBeenCalledTimes(3);
      expect(setApiKey).not.toHaveBeenCalled();
    });

    test('all attempts throw on network errors → process.exit(1)', async () => {
      vi.mocked(hasApiKey).mockReturnValue(false);
      const connErr = new Error('fetch failed');
      (connErr as NodeJS.ErrnoException).cause = { code: 'ECONNREFUSED' };
      globalThis.fetch = vi.fn(() => Promise.reject(connErr));

      vi.mocked(inquirer.prompt).mockResolvedValue({ apiKey: 'doesnt-matter-12345' });

      const exitError = new Error('__TEST_EXIT__');
      vi.spyOn(process, 'exit').mockImplementation(() => {
        throw exitError;
      });

      await expect(ensureAuthenticated('http://localhost:3000')).rejects.toBe(exitError);
      expect(inquirer.prompt).toHaveBeenCalledTimes(3);
    });
  });
});
