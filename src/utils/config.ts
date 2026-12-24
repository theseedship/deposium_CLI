import Conf from 'conf';
import path from 'path';
import os from 'os';
import { scryptSync } from 'node:crypto';
import fs from 'node:fs';
import chalk from 'chalk';

/**
 * Check if a URL stays on this machine. `*.local` does not: these names belong to
 * other machines of the local network, where clear-text traffic can be read.
 */
function isLocalhostUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]' ||
      parsed.hostname === '0.0.0.0' ||
      parsed.hostname.endsWith('.localhost')
    );
  } catch {
    return false;
  }
}

/**
 * Check if insecure mode is enabled (via --insecure flag or DEPOSIUM_INSECURE env var)
 */
export function isInsecureMode(): boolean {
  return process.env.DEPOSIUM_INSECURE === 'true';
}

/**
 * Enforce URL security - block non-TLS connections to non-localhost URLs
 *
 * Behavior:
 * - Non-localhost + HTTP without --insecure → throws Error (connection refused)
 * - Non-localhost + HTTP with --insecure → console.warn (always visible, not suppressible)
 * - Localhost + HTTP → allowed (development)
 * - HTTPS → always allowed
 *
 * @param url - URL to validate
 * @param options - Enforcement options
 * @param options.insecure - Allow insecure HTTP (from --insecure flag)
 */
export function enforceUrlSecurity(url: string, options: { insecure?: boolean } = {}): void {
  if (!url) return;

  try {
    const parsed = new URL(url);

    // Skip validation for localhost/development URLs
    if (isLocalhostUrl(url)) return;

    // Non-localhost HTTP is blocked unless --insecure
    if (parsed.protocol === 'http:') {
      const insecure = options.insecure ?? isInsecureMode();

      if (insecure) {
        // --insecure: warn but allow (warning is NEVER suppressible by --silent)
        console.warn(
          chalk.yellow('\n⚠️  Security Warning: ') +
            chalk.white(`Using insecure HTTP for ${parsed.hostname} (--insecure)\n`) +
            chalk.gray(`   Consider using: ${chalk.cyan(url.replace('http:', 'https:'))}\n`)
        );
      } else {
        // No --insecure: block the connection
        throw new Error(
          `Insecure HTTP connection refused for ${parsed.hostname}\n` +
            `Production URLs must use HTTPS to protect data in transit.\n` +
            `Use ${chalk.cyan(url.replace('http:', 'https:'))} instead,\n` +
            `or pass ${chalk.yellow('--insecure')} / set ${chalk.yellow('DEPOSIUM_INSECURE=true')} to override.`
        );
      }
    }
  } catch (error) {
    // Re-throw our own security errors
    if (error instanceof Error && error.message.includes('Insecure HTTP connection refused')) {
      throw error;
    }
    // Swallow URL parse errors — will be caught elsewhere
  }
}

// ============================================================================
// Config obfuscation (AES-256-CBC via Conf encryptionKey)
//
// The key is derived from public machine facts, so this only keeps the API key
// out of casual reads, greps and backups. File permissions (0600 in a 0700
// directory) are the actual protection against other users.
// ============================================================================

const CONFIG_DIR = path.join(os.homedir(), '.deposium');
const DEFAULT_DEPOSIUM_URL = 'https://app.deposium.ai';
/** Former public chat gateway, shut down on 2026-12-23. An old setting may still name it. */
const DEFAULT_EDGE_URL = 'https://edge.deposium.ai';
const DEFAULT_MCP_SERVER_URL = 'https://mcp.deposium.ai/mcp';

/**
 * Derive a deterministic encryption key from machine identity.
 *
 * Uses scryptSync with hostname + username as salt.
 * Same user on same machine always gets the same key.
 * Different users or machines get different keys.
 */
export function deriveEncryptionKey(): string {
  const hostname = os.hostname();
  let username: string;
  try {
    username = os.userInfo().username;
  } catch {
    // Fallback for containerized environments where /etc/passwd is missing
    username = process.env.USER ?? process.env.USERNAME ?? 'default';
  }
  const salt = `${hostname}:${username}:deposium`;
  return scryptSync('deposium-cli-config-v1', salt, 32).toString('hex');
}

/**
 * Migrate plaintext config to encrypted format.
 *
 * If the config file is a JSON document on disk (the pre-encryption
 * format), reads its data, renames the old file to `.plaintext.bak`,
 * and returns the data for re-insertion into the encrypted Conf store.
 * `removePlaintextBackup` deletes that copy once the data is stored.
 *
 * The encrypted Conf store writes hex-encoded ciphertext, so any file
 * starting with `{` or `[` is plaintext by construction — we use that
 * structural check before attempting `JSON.parse` so we never confuse
 * a corrupted-but-coincidentally-parseable ciphertext blob with a
 * plaintext config.
 *
 * @param filePath - Path to the config file to check
 * @returns Parsed config data if migration is needed, null otherwise
 */
export function migrateIfPlaintext(filePath: string): Record<string, unknown> | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf-8');
    // Plaintext JSON always starts with `{` (object) or `[` (array)
    // after optional BOM/whitespace. The encrypted Conf format starts
    // with the hex IV — never `{` or `[`. Bail out early so we don't
    // even feed ciphertext to JSON.parse.
    const firstChar = raw
      .replace(/^\uFEFF/, '')
      .trimStart()
      .charAt(0);
    if (firstChar !== '{' && firstChar !== '[') return null;

    const data = JSON.parse(raw);
    if (typeof data !== 'object' || data === null) return null;
    // Valid JSON object → plaintext config that needs migration
    fs.renameSync(filePath, `${filePath}.plaintext.bak`);
    return data as Record<string, unknown>;
  } catch {
    // Not valid JSON → already encrypted or fresh install
    return null;
  }
}

/**
 * Delete the clear-text copy a migration leaves behind, including the ones
 * older CLI versions kept forever. That copy holds the API key.
 */
export function removePlaintextBackup(filePath: string): void {
  try {
    fs.rmSync(`${filePath}.plaintext.bak`, { force: true });
  } catch {
    console.error(
      chalk.yellow(`⚠️  Delete this file, it holds an API key in clear: ${filePath}.plaintext.bak`)
    );
  }
}

// ============================================================================

export interface DeposiumConfig {
  language?: 'fr' | 'en' | 'auto';
  deposiumUrl?: string; // Unified URL for Deposium API (SolidStart server)
  edgeUrl?: string; // Edge gateway for chat, instead of the app (local or self-hosted)
  mcpUrl?: string; // @deprecated - Use deposiumUrl instead. Kept for backward compatibility.
  mcpDirectUrl?: string; // @deprecated - Use edgeUrl instead. Direct MCP server bypass.
  apiKey?: string;
  defaultTenant?: string;
  defaultSpace?: string;
}

// Migrate plaintext config before creating encrypted store
const configFilePath = path.join(CONFIG_DIR, 'config.json');
const _migrationData = migrateIfPlaintext(configFilePath);

// Ensure config directory has restricted permissions (owner-only)
try {
  if (fs.existsSync(CONFIG_DIR)) {
    fs.chmodSync(CONFIG_DIR, 0o700);
  }
} catch {
  // Ignore permission errors (Windows, read-only FS)
}

const encryptionKey = deriveEncryptionKey();

const unreadableBackup = (file: string): string => `${file}.unreadable.bak`;

/**
 * Open a store. The key depends on the machine and user names, so a renamed
 * machine cannot read its old files. Set such a file aside and start empty:
 * otherwise every command fails at import, `--version` included.
 */
function openStore<T extends object>(configName: string): Conf<T> {
  const open = (): Conf<T> =>
    new Conf<T>({
      projectName: 'deposium-cli',
      configName,
      cwd: CONFIG_DIR,
      encryptionKey,
      configFileMode: 0o600, // Owner read/write only
    });
  try {
    return open();
  } catch (error) {
    // Conf does not export its decryption error. Permission errors and the like must surface.
    const unreadable =
      error instanceof Error &&
      (error.name === 'SyntaxError' || error.message === 'Failed to decrypt config data.');
    if (!unreadable) throw error;
    const file = path.join(CONFIG_DIR, `${configName}.json`);
    fs.renameSync(file, unreadableBackup(file));
    console.error(
      chalk.yellow(
        `⚠️  Cannot read ${file} (was this machine or user renamed?). Moved to ${unreadableBackup(file)}. ` +
          (configName === 'credentials'
            ? 'Run: deposium auth login'
            : 'Settings are back to defaults.')
      )
    );
    return open();
  }
}

const config = openStore<DeposiumConfig>('config');

// Separate encrypted store for credentials (API key)
interface CredentialsStore {
  apiKey?: string;
  /** Origins the stored key may be sent to. Absent for keys saved before 1.9.3. */
  apiKeyOrigins?: string[];
}

const credentials = openStore<CredentialsStore>('credentials');

/** The copy set aside by `openStore` still holds the key saved under the former machine name. */
function removeUnreadableCredentials(): void {
  fs.rmSync(unreadableBackup(credentials.path), { force: true });
}

// Re-insert migrated data into encrypted stores
if (_migrationData) {
  for (const [key, value] of Object.entries(_migrationData)) {
    if (value === undefined) continue;
    if (key === 'apiKey') {
      // API key goes to credentials store
      credentials.set('apiKey', value as string);
    } else {
      config.set(key as keyof DeposiumConfig, value as DeposiumConfig[keyof DeposiumConfig]);
    }
  }
}

// Migrate API key from config store to credentials store (one-time)
const legacyApiKey = config.get('apiKey');
if (legacyApiKey && !credentials.get('apiKey')) {
  credentials.set('apiKey', legacyApiKey);
  config.delete('apiKey');
}

// Both stores are readable and hold the migrated data: drop the clear-text copy.
removePlaintextBackup(configFilePath);

export function getConfig(): DeposiumConfig {
  // Priority: Environment variables > Config file > Defaults
  return {
    language: config.get('language'),
    deposiumUrl: process.env.DEPOSIUM_URL ?? config.get('deposiumUrl'),
    edgeUrl: process.env.DEPOSIUM_EDGE_URL ?? config.get('edgeUrl'),
    mcpUrl: process.env.DEPOSIUM_MCP_URL ?? config.get('mcpUrl'), // @deprecated
    mcpDirectUrl: process.env.DEPOSIUM_MCP_DIRECT_URL ?? config.get('mcpDirectUrl'), // @deprecated
    apiKey: process.env.DEPOSIUM_API_KEY ?? credentials.get('apiKey') ?? config.get('apiKey'),
    defaultTenant: process.env.DEPOSIUM_TENANT ?? config.get('defaultTenant'),
    defaultSpace: process.env.DEPOSIUM_SPACE ?? config.get('defaultSpace'),
  };
}

/** Read presentation preferences only, without environment overrides or credentials. */
export function getSavedPreferences(): Pick<DeposiumConfig, 'language' | 'defaultSpace'> {
  return { language: config.get('language'), defaultSpace: config.get('defaultSpace') };
}

/**
 * Get the base URL for Deposium API
 *
 * Priority: deposiumUrl > mcpUrl (deprecated) > default
 * Default is the public Deposium SaaS endpoint. Local development can set
 * DEPOSIUM_URL or deposium-url explicitly.
 *
 * @param cfg - Optional config object
 * @param options - Options for URL validation
 * @param options.validateSecurity - If true, enforce HTTPS on non-localhost URLs (default: true)
 * @param options.insecure - If true, allow HTTP with a warning (from --insecure flag)
 */
export function getBaseUrl(
  cfg?: DeposiumConfig,
  options: { validateSecurity?: boolean; insecure?: boolean } = {}
): string {
  const c = cfg ?? getConfig();
  const url = c.deposiumUrl ?? c.mcpUrl ?? DEFAULT_DEPOSIUM_URL;

  // Enforce URL security by default (can be disabled for testing)
  const { validateSecurity = true, insecure } = options;
  if (validateSecurity) {
    enforceUrlSecurity(url, { insecure });
  }

  return url;
}

/**
 * Get the direct MCP server URL (bypasses SolidStart proxy)
 * Used for chat streaming via /api/chat-stream SSE endpoint.
 *
 * Default: http://localhost:4001
 *
 * @param cfg - Optional config object
 * @param options - Options for URL validation
 * @param options.insecure - If true, allow HTTP with a warning (from --insecure flag)
 */
export function getMcpDirectUrl(
  cfg?: DeposiumConfig,
  options: { insecure?: boolean } = {}
): string {
  const c = cfg ?? getConfig();
  const url = c.mcpDirectUrl ?? 'http://localhost:4001';
  enforceUrlSecurity(url, { insecure: options.insecure });
  return url;
}

/** Server that answers `chat` and `ask`. */
export interface ChatServer {
  url: string;
  /** True for the Deposium app (`/api/cli/*`), false for an Edge gateway the user set. */
  viaApp: boolean;
}

/**
 * Pick the server that answers chat, without checks or output.
 *
 * Priority: edgeUrl > mcpDirectUrl (deprecated) > the Deposium app. The former
 * public gateway counts as not set: the app replaces it.
 */
export function resolveChatServer(cfg: DeposiumConfig): ChatServer {
  const gateway = cfg.edgeUrl ?? cfg.mcpDirectUrl;
  if (gateway && originOf(gateway) !== DEFAULT_EDGE_URL) return { url: gateway, viaApp: false };
  return { url: cfg.deposiumUrl ?? cfg.mcpUrl ?? DEFAULT_DEPOSIUM_URL, viaApp: true };
}

/**
 * Get the server that answers chat, ready to receive the API key.
 *
 * @param cfg - Optional config object
 * @param options - Options for URL validation
 * @param options.insecure - If true, allow HTTP with a warning (from --insecure flag)
 */
export function getChatServer(
  cfg?: DeposiumConfig,
  options: { insecure?: boolean } = {}
): ChatServer {
  const c = cfg ?? getConfig();
  const server = resolveChatServer(c);

  // Warn if falling back to deprecated mcpDirectUrl
  if (!server.viaApp && !c.edgeUrl) {
    console.warn(
      chalk.yellow('⚠️  DEPOSIUM_MCP_DIRECT_URL is deprecated. ') +
        chalk.white('Use DEPOSIUM_EDGE_URL instead.\n')
    );
  }

  enforceUrlSecurity(server.url, { insecure: options.insecure });
  return server;
}

/** Address of the MCP server that goes with an app URL. Known for the SaaS only. */
export function getMcpServerUrl(baseUrl: string): string | undefined {
  return originOf(baseUrl) === DEFAULT_DEPOSIUM_URL ? DEFAULT_MCP_SERVER_URL : undefined;
}

/**
 * Persist a single config value to the encrypted config file.
 *
 * Does not affect environment-variable overrides — `getConfig()` still
 * prefers env vars at read time.
 */
export function setConfig(key: keyof DeposiumConfig, value: DeposiumConfig[typeof key]): void {
  config.set(key, value);
}

/**
 * Remove a config key from the encrypted config file.
 *
 * If an env var with the same role is set, `getConfig()` will still
 * return that value after deletion.
 */
export function deleteConfig(key: keyof DeposiumConfig): void {
  config.delete(key);
}

/**
 * Wipe the entire config file. Does not touch the credentials store.
 */
export function resetConfig(): void {
  config.clear();
}

/**
 * Absolute path to the encrypted config file (`~/.deposium/config.json`).
 */
export function getConfigPath(): string {
  return config.path;
}

// API Key helpers — stored in separate credentials file (chmod 0600).

/**
 * Read the API key from the credentials store, falling back to the legacy
 * `apiKey` field in the main config (kept for backward compatibility with
 * pre-encryption installs).
 *
 * @returns API key string, or `undefined` if none is set.
 */
export function getApiKey(): string | undefined {
  // Priority: credentials store > legacy config store (backward compat)
  return credentials.get('apiKey') ?? config.get('apiKey');
}

/** Origin of a URL, or `undefined` when it cannot be parsed. */
function originOf(url: string): string | undefined {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

/**
 * Servers a key belongs to when it is saved: the configured app URL, plus the
 * Edge gateway when one is configured. The former public gateway never counts.
 */
function configuredOrigins(): string[] {
  const cfg = getConfig();
  const base = originOf(cfg.deposiumUrl ?? cfg.mcpUrl ?? DEFAULT_DEPOSIUM_URL);
  const edge = cfg.edgeUrl ?? cfg.mcpDirectUrl;
  const origins = [base, edge && originOf(edge)].filter(
    (o): o is string => Boolean(o) && o !== DEFAULT_EDGE_URL
  );
  return [...new Set(origins)];
}

/**
 * Persist the API key to the credentials store (encrypted, chmod 0600),
 * bound to the servers configured right now.
 * Always writes to credentials, never to the main config.
 */
export function setApiKey(key: string): void {
  credentials.set('apiKey', key);
  credentials.set('apiKeyOrigins', configuredOrigins());
  removeUnreadableCredentials();
}

/**
 * Origins the stored key may be sent to. A key saved by an older version has
 * none recorded: it is bound to the current configuration on first use.
 */
export function getApiKeyOrigins(): string[] {
  const saved = credentials.get('apiKeyOrigins');
  if (saved) return saved;
  const origins = configuredOrigins();
  try {
    credentials.set('apiKeyOrigins', origins);
  } catch {
    // Read-only home: the binding still applies to this run.
  }
  return origins;
}

/** Record that the user accepts sending the stored key to this URL's origin. */
export function trustApiKeyOrigin(url: string): void {
  const origin = originOf(url);
  if (origin) credentials.set('apiKeyOrigins', [...new Set([...getApiKeyOrigins(), origin])]);
}

/** Whether the stored key may be sent to this URL without asking. */
export function isApiKeyOriginTrusted(url: string): boolean {
  const origin = originOf(url);
  if (!origin) return false;
  // Read first: this binds a key saved by an older version, whatever the URL is.
  const trusted = getApiKeyOrigins();
  const host = new URL(url).hostname;
  // This machine only. `*.local` and 0.0.0.0 stay out: they are not loopback names.
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') return true;
  // The SaaS app and its MCP server are one service and check the same keys.
  if (origin === originOf(DEFAULT_MCP_SERVER_URL) && trusted.includes(DEFAULT_DEPOSIUM_URL))
    return true;
  return trusted.includes(origin);
}

/**
 * Remove the API key from BOTH the credentials store and the legacy
 * `apiKey` field in the main config.
 *
 * Why both: `getApiKey()` falls back to the legacy slot when the
 * credentials store is empty (backward-compat with pre-encryption
 * installs that never migrated). If `deleteApiKey()` only cleared
 * credentials, a partial-migration system (e.g. one where the
 * `migrateIfPlaintext` move failed mid-way on a read-only filesystem)
 * would resurrect the legacy key on the very next `getApiKey()` call —
 * meaning `deposium auth logout` would visibly succeed but a follow-up
 * `auth status` would show the user still authenticated.
 */
export function deleteApiKey(): void {
  credentials.delete('apiKey');
  credentials.delete('apiKeyOrigins');
  config.delete('apiKey');
  removeUnreadableCredentials();
}

/**
 * Whether an API key is currently set (in either store).
 *
 * Treats empty string the same as missing.
 */
export function hasApiKey(): boolean {
  const key = getApiKey();
  return key !== undefined && key !== null && key !== '';
}

/**
 * Absolute path to the encrypted credentials file (`~/.deposium/credentials`).
 */
export function getCredentialsPath(): string {
  return credentials.path;
}
