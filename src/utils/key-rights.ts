/**
 * What an API key is allowed to do, in plain words, and which key of the
 * account is the one in use.
 *
 * @module utils/key-rights
 */
import type { MCPClient } from '../client/mcp-client';
import type { MCPApiKey } from '../client/types';
import { hasApiKey } from './config';
import { validateKeyWithServer } from './auth';
import { tr } from './i18n';

/** The server keeps and shows the first characters of a key, never the rest. */
const PREFIX_LENGTH = 10;

export type AccountKey = MCPApiKey & { key_prefix?: string; is_active?: boolean | null };

export interface ConnectedKey {
  valid: boolean;
  scopes: string[];
  source: 'environment' | 'saved';
  /** Its entry in the account, when only one active key starts like this one. */
  entry?: AccountKey;
}

const has = (scopes: readonly string[], ...wanted: string[]): boolean =>
  wanted.some((scope) => scopes.includes(scope));

export const canSend = (scopes: readonly string[]): boolean => has(scopes, 'write', 'admin');

/** The rights as the server applies them: deleting a document takes `delete`, not `write`. */
export function rightsLabel(scopes: readonly string[]): string {
  if (has(scopes, 'admin')) return tr('full access');
  const erases = has(scopes, 'delete');
  if (has(scopes, 'write')) return erases ? tr('read, send and delete') : tr('read and send');
  if (erases) return tr('read and delete');
  if (has(scopes, 'read')) return tr('read only');
  return scopes.length ? scopes.join(', ') : tr('no right');
}

/** One line that says what these rights change for the user of the CLI. */
export function rightsExplained(scopes: readonly string[]): string {
  if (has(scopes, 'admin'))
    return tr('It can search, send and delete documents, and manage your API keys.');
  const erases = has(scopes, 'delete');
  if (has(scopes, 'write'))
    return erases
      ? tr('It can search, send and delete documents.')
      : tr('It can search and send documents, not delete any.');
  if (erases) return tr('It can search and delete documents, not send any.');
  return tr('It can search and ask questions. It cannot send, change or delete anything.');
}

export type KeyState = 'active' | 'revoked' | 'expired';

export function keyState(key: AccountKey, now = Date.now()): KeyState {
  if (key.is_active === false) return 'revoked';
  return key.expires_at && Date.parse(key.expires_at) <= now ? 'expired' : 'active';
}

/** Active keys that start like this one: usually one, the server gives no more. */
export function keysLike(apiKey: string, keys: readonly AccountKey[]): AccountKey[] {
  const prefix = apiKey.slice(0, PREFIX_LENGTH);
  return keys.filter(
    (key) => keyState(key) === 'active' && (key.key_prefix ?? key.prefix) === prefix
  );
}

/** Ask the server about the key in use. Its name is optional: a key may not list keys. */
export async function readConnectedKey(
  client: Pick<MCPClient, 'listApiKeys'>,
  baseUrl: string,
  apiKey: string
): Promise<ConnectedKey> {
  const [{ valid, scopes }, keys] = await Promise.all([
    validateKeyWithServer(baseUrl, apiKey),
    client.listApiKeys().catch((): AccountKey[] => []),
  ]);
  const alike = keysLike(apiKey, keys);
  const saved = !process.env.DEPOSIUM_API_KEY?.trim() && hasApiKey();
  return {
    valid,
    scopes,
    source: saved ? 'saved' : 'environment',
    ...(alike.length === 1 && { entry: alike[0] }),
  };
}
