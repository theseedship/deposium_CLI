/**
 * Tests for src/utils/config.ts
 *
 * Tests configuration management, environment variable handling,
 * and URL security validation.
 */

import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest';

// Mock chalk
vi.mock('chalk', () => ({
  default: {
    yellow: (s: string) => s,
    white: (s: string) => s,
    gray: (s: string) => s,
    cyan: (s: string) => s,
  },
}));

// Mock node:fs to prevent migration and chmod side effects during tests
vi.mock('node:fs', () => ({
  default: {
    existsSync: () => false,
    readFileSync: () => '',
    renameSync: () => {},
    chmodSync: () => {},
    rmSync: () => {},
  },
}));

// Use vi.hoisted to ensure stores are initialized before vi.mock factories
// (avoids TDZ errors when migration code calls config.set() at module load).
// Two named stores so credentials and legacy-config don't share state —
// production runs them as separate Conf instances and the legacy-slot
// fallback in getApiKey relies on that.
const { confStores } = vi.hoisted(() => {
  const confStores: Record<'config' | 'credentials', Record<string, unknown>> = {
    config: {},
    credentials: {},
  };
  return { confStores };
});

vi.mock('conf', () => ({
  default: class MockConf {
    private store: Record<string, unknown>;
    constructor(opts: { configName?: string }) {
      // Route reads/writes to the named store. Defaults to 'config' for
      // any unexpected configName so legacy callers don't TypeError.
      const name = (opts?.configName ?? 'config') as 'config' | 'credentials';
      this.store = confStores[name] ?? confStores.config;
    }
    get(key: string, defaultValue?: unknown) {
      return this.store[key] !== undefined ? this.store[key] : defaultValue;
    }
    set(key: string, value: unknown) {
      this.store[key] = value;
    }
    delete(key: string) {
      delete this.store[key];
    }
    clear() {
      Object.keys(this.store).forEach((key) => delete this.store[key]);
    }
    path = '/mock/path/config.json';
  },
}));

// Now import the module under test
import {
  enforceUrlSecurity,
  isInsecureMode,
  deriveEncryptionKey,
  migrateIfPlaintext,
  getConfig,
  getSavedPreferences,
  getBaseUrl,
  getChatServer,
  setConfig,
  getConfigPath,
  getApiKey,
  setApiKey,
  deleteApiKey,
  hasApiKey,
  getCredentialsPath,
} from '../utils/config';

describe('config.ts', () => {
  // Store original env vars
  const originalEnv = { ...process.env };

  beforeEach(() => {
    // Clear the mock store
    Object.keys(confStores.config).forEach((key) => delete confStores.config[key]);
    Object.keys(confStores.credentials).forEach((key) => delete confStores.credentials[key]);
  });

  afterEach(() => {
    // Restore env vars
    process.env = { ...originalEnv };
  });

  test('saved presentation preferences are separate from credentials and environment space overrides', () => {
    setConfig('language', 'fr');
    setConfig('defaultSpace', 'saved');
    setApiKey('fixture-only-private');
    process.env.DEPOSIUM_SPACE = 'environment';
    expect(getSavedPreferences()).toEqual({ language: 'fr', defaultSpace: 'saved' });
    expect(getConfig()).toMatchObject({ language: 'fr', defaultSpace: 'environment' });
    expect(getApiKey()).toBe('fixture-only-private');
  });

  describe('enforceUrlSecurity', () => {
    test('should allow localhost HTTP URLs without throwing or warning', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      expect(() => enforceUrlSecurity('http://localhost:3000')).not.toThrow();
      expect(() => enforceUrlSecurity('http://127.0.0.1:3000')).not.toThrow();
      expect(() => enforceUrlSecurity('http://0.0.0.0:3000')).not.toThrow();
      expect(() => enforceUrlSecurity('http://[::1]:3000')).not.toThrow();
      expect(() => enforceUrlSecurity('http://dev.localhost:3000')).not.toThrow();

      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    test('should throw for non-localhost HTTP URLs', () => {
      // Another machine of the local network, whatever its name suggests.
      expect(() => enforceUrlSecurity('http://myapp.local:3000')).toThrow('refused');
      expect(() => enforceUrlSecurity('http://api.example.com')).toThrow(
        'Insecure HTTP connection refused'
      );
    });

    test('should allow HTTPS URLs without throwing or warning', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      expect(() => enforceUrlSecurity('https://api.example.com')).not.toThrow();

      expect(warnSpy).not.toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    test('should warn but not throw when insecure flag is set', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      expect(() => enforceUrlSecurity('http://api.example.com', { insecure: true })).not.toThrow();

      expect(warnSpy).toHaveBeenCalled();
      const warning = warnSpy.mock.calls[0]?.[0] as string;
      expect(warning).toContain('Security Warning');
      warnSpy.mockRestore();
    });

    test('should read DEPOSIUM_INSECURE env var as fallback', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const originalEnv = process.env.DEPOSIUM_INSECURE;

      process.env.DEPOSIUM_INSECURE = 'true';

      expect(() => enforceUrlSecurity('http://api.example.com')).not.toThrow();
      expect(warnSpy).toHaveBeenCalled();

      process.env.DEPOSIUM_INSECURE = originalEnv;
      warnSpy.mockRestore();
    });

    test('should handle invalid URLs gracefully', () => {
      expect(() => enforceUrlSecurity('not-a-valid-url')).not.toThrow();
      expect(() => enforceUrlSecurity('')).not.toThrow();
    });

    test('should include actionable message in error', () => {
      try {
        enforceUrlSecurity('http://api.example.com');
        expect.fail('Should have thrown');
      } catch (error) {
        const msg = (error as Error).message;
        expect(msg).toContain('--insecure');
        expect(msg).toContain('DEPOSIUM_INSECURE=true');
        expect(msg).toContain('https://');
      }
    });
  });

  describe('isInsecureMode', () => {
    test('should return false by default', () => {
      const original = process.env.DEPOSIUM_INSECURE;
      delete process.env.DEPOSIUM_INSECURE;
      expect(isInsecureMode()).toBe(false);
      process.env.DEPOSIUM_INSECURE = original;
    });

    test('should return true when DEPOSIUM_INSECURE=true', () => {
      const original = process.env.DEPOSIUM_INSECURE;
      process.env.DEPOSIUM_INSECURE = 'true';
      expect(isInsecureMode()).toBe(true);
      process.env.DEPOSIUM_INSECURE = original;
    });
  });

  describe('getConfig', () => {
    test('should return undefined values when nothing is configured', () => {
      // Clear env vars
      delete process.env.DEPOSIUM_URL;
      delete process.env.DEPOSIUM_MCP_URL;
      delete process.env.DEPOSIUM_API_KEY;
      delete process.env.DEPOSIUM_TENANT;
      delete process.env.DEPOSIUM_SPACE;

      const config = getConfig();

      expect(config.deposiumUrl).toBeUndefined();
      expect(config.apiKey).toBeUndefined();
    });

    test('should prioritize environment variables over config file', () => {
      process.env.DEPOSIUM_URL = 'https://env-url.example.com';
      process.env.DEPOSIUM_API_KEY = 'env-api-key';
      process.env.DEPOSIUM_TENANT = 'env-tenant';
      process.env.DEPOSIUM_SPACE = 'env-space';

      // Set config file values
      confStores.config['deposiumUrl'] = 'https://config-url.example.com';
      confStores.config['apiKey'] = 'config-api-key';

      const config = getConfig();

      expect(config.deposiumUrl).toBe('https://env-url.example.com');
      expect(config.apiKey).toBe('env-api-key');
      expect(config.defaultTenant).toBe('env-tenant');
      expect(config.defaultSpace).toBe('env-space');
    });

    test('should fall back to config file when env vars not set', () => {
      delete process.env.DEPOSIUM_URL;
      delete process.env.DEPOSIUM_API_KEY;

      // Set config file values
      confStores.config['deposiumUrl'] = 'https://config-url.example.com';
      confStores.config['apiKey'] = 'config-api-key';

      const config = getConfig();

      expect(config.deposiumUrl).toBe('https://config-url.example.com');
      expect(config.apiKey).toBe('config-api-key');
    });
  });

  describe('getBaseUrl', () => {
    beforeEach(() => {
      delete process.env.DEPOSIUM_URL;
      delete process.env.DEPOSIUM_MCP_URL;
    });

    test('should use the public SaaS URL when nothing is configured', () => {
      const url = getBaseUrl(undefined, { validateSecurity: false });
      expect(url).toBe('https://app.deposium.ai');
    });

    test('should prioritize deposiumUrl over mcpUrl', () => {
      const config = {
        deposiumUrl: 'https://new.example.com',
        mcpUrl: 'https://old.example.com',
      };

      const url = getBaseUrl(config, { validateSecurity: false });
      expect(url).toBe('https://new.example.com');
    });

    test('should fall back to mcpUrl when deposiumUrl not set', () => {
      const config = {
        mcpUrl: 'https://old.example.com',
      };

      const url = getBaseUrl(config, { validateSecurity: false });
      expect(url).toBe('https://old.example.com');
    });

    test('should enforce TLS security by default', () => {
      const config = { deposiumUrl: 'http://production.example.com' };
      expect(() => getBaseUrl(config)).toThrow('Insecure HTTP connection refused');
    });

    test('should skip validation when validateSecurity is false', () => {
      const config = { deposiumUrl: 'http://production.example.com' };
      expect(() => getBaseUrl(config, { validateSecurity: false })).not.toThrow();
    });

    test('should allow HTTP with insecure flag', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const config = { deposiumUrl: 'http://production.example.com' };
      const url = getBaseUrl(config, { insecure: true });

      expect(url).toBe('http://production.example.com');
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });
  });

  describe('getChatServer', () => {
    test.each([
      ['nothing is configured', {}, 'https://app.deposium.ai'],
      [
        'only the app is self-hosted',
        { deposiumUrl: 'https://own.example' },
        'https://own.example',
      ],
      [
        'the former public gateway is still configured',
        { edgeUrl: 'https://edge.deposium.ai/' },
        'https://app.deposium.ai',
      ],
    ])('chat goes through the app when %s', (_case, cfg, url) => {
      expect(getChatServer(cfg)).toEqual({ url, viaApp: true });
    });

    test('should preserve an explicit Edge gateway', () => {
      const cfg = { deposiumUrl: 'http://localhost:3003', edgeUrl: 'http://localhost:9000' };
      expect(getChatServer(cfg)).toEqual({ url: 'http://localhost:9000', viaApp: false });
    });

    test('should preserve the deprecated direct URL fallback', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(getChatServer({ mcpDirectUrl: 'http://localhost:4001' })).toEqual({
        url: 'http://localhost:4001',
        viaApp: false,
      });
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    test('should refuse to send a key to the app over plain HTTP', () => {
      expect(() => getChatServer({ deposiumUrl: 'http://own.example' })).toThrow();
    });
  });

  describe('setConfig', () => {
    test('should store config value', () => {
      setConfig('apiKey', 'test-key');
      expect(confStores.config['apiKey']).toBe('test-key');
    });
  });

  describe('getConfigPath', () => {
    test('should return the config file path', () => {
      const path = getConfigPath();
      expect(path).toBe('/mock/path/config.json');
    });
  });

  describe('deriveEncryptionKey', () => {
    test('should return a 64-char hex string (256-bit key)', () => {
      const key = deriveEncryptionKey();
      expect(key).toMatch(/^[0-9a-f]{64}$/);
    });

    test('should return the same key on repeated calls (deterministic)', () => {
      const key1 = deriveEncryptionKey();
      const key2 = deriveEncryptionKey();
      expect(key1).toBe(key2);
    });
  });

  describe('migrateIfPlaintext', () => {
    test('should return null when file does not exist', () => {
      // node:fs mock returns false for existsSync
      const result = migrateIfPlaintext('/nonexistent/path.json');
      expect(result).toBeNull();
    });
  });

  describe('API key credentials store', () => {
    beforeEach(() => {
      delete process.env.DEPOSIUM_API_KEY;
    });

    test('setApiKey should store in credentials', () => {
      setApiKey('my-secret-key');
      expect(getApiKey()).toBe('my-secret-key');
    });

    test('deleteApiKey should remove key', () => {
      setApiKey('temp-key');
      deleteApiKey();
      expect(getApiKey()).toBeUndefined();
    });

    // Regression: pre-fix, deleteApiKey only cleared credentials. On a
    // partial-migration install (legacy `apiKey` in main config never
    // moved to credentials), `logout` visibly succeeded but the next
    // `getApiKey()` resurrected the legacy key — user still authenticated.
    test('deleteApiKey also clears the legacy config slot', () => {
      // Simulate a pre-encryption install: key sitting in the legacy
      // `config` store, NOT in credentials.
      confStores.config.apiKey = 'legacy-key-from-pre-migration';
      expect(getApiKey()).toBe('legacy-key-from-pre-migration');

      deleteApiKey();

      expect(getApiKey()).toBeUndefined();
      expect(confStores.config.apiKey).toBeUndefined();
      expect(confStores.credentials.apiKey).toBeUndefined();
    });

    test('deleteApiKey clears both stores when both are populated', () => {
      confStores.config.apiKey = 'legacy';
      confStores.credentials.apiKey = 'modern';
      deleteApiKey();
      expect(confStores.config.apiKey).toBeUndefined();
      expect(confStores.credentials.apiKey).toBeUndefined();
      expect(hasApiKey()).toBe(false);
    });

    test('hasApiKey should return false when no key set', () => {
      deleteApiKey();
      expect(hasApiKey()).toBe(false);
    });

    test('hasApiKey should return true when key is set', () => {
      setApiKey('exists');
      expect(hasApiKey()).toBe(true);
    });

    test('getConfig should include apiKey from credentials', () => {
      setApiKey('cred-key');
      const cfg = getConfig();
      expect(cfg.apiKey).toBe('cred-key');
    });

    test('env var DEPOSIUM_API_KEY should take priority over credentials', () => {
      setApiKey('stored-key');
      process.env.DEPOSIUM_API_KEY = 'env-key';
      const cfg = getConfig();
      expect(cfg.apiKey).toBe('env-key');
    });

    test('getCredentialsPath should return a path string', () => {
      const credPath = getCredentialsPath();
      expect(typeof credPath).toBe('string');
      expect(credPath.length).toBeGreaterThan(0);
    });
  });
});
