import { tr } from './i18n';
import inquirer from 'inquirer';
import chalk from 'chalk';
import {
  getApiKey,
  getApiKeyOrigins,
  hasApiKey,
  isApiKeyOriginTrusted,
  setApiKey,
  trustApiKeyOrigin,
} from './config';
import { getErrorMessage, hasErrorCauseWithCode, isErrorWithCode, isPromptExit } from './errors';
import { connectionRefusedError } from '../client/http-errors';
import { fetchWithoutRedirect } from '../client/redirects';
import { terminalText } from './terminal-text';

/**
 * Reject `dep_svc_*` keys at the CLI boundary.
 *
 * Service-keys are issued by the upstream auth service for
 * **server-side** inter-process authentication only. The CLI is invoked
 * by a human, who has a user-key (`dep_live_*` / `dep_test_*`)
 * provisioned via the web UI. Mixing them up is a footgun: a leaked
 * user-key revokes one user, a leaked service-key compromises the agent
 * fleet.
 *
 * Defense in depth — the server would also reject this, but failing fast
 * here gives the user a precise message instead of a cryptic 401.
 *
 * @throws Error with actionable hint if `key` starts with `dep_svc_`.
 */
export function assertNotServiceKey(key: string, source: 'env' | 'stored' | 'prompt'): void {
  if (!key.trim().startsWith('dep_svc_')) return;

  const sourceHint =
    source === 'env'
      ? 'DEPOSIUM_API_KEY env var'
      : source === 'stored'
        ? '~/.deposium/credentials'
        : 'the entered key';

  throw new Error(
    `${sourceHint} is a service-key (dep_svc_*).\n` +
      `Service-keys are for server-side agent traffic only and cannot be used by the CLI.\n` +
      `Provision a user-key (dep_live_* or dep_test_*) from the Deposium UI and use that instead.`
  );
}

/**
 * Prompt user for API key
 */
export async function promptApiKey(): Promise<string> {
  const question = inquirer.prompt([
    {
      type: 'password',
      name: 'apiKey',
      message: tr('Enter your API key:'),
      mask: '*',
      validate: (input: string) => {
        const trimmed = input?.trim() ?? '';
        if (trimmed.length === 0) {
          return tr('API key cannot be empty');
        }
        if (trimmed.length < 10) {
          return tr('API key seems too short');
        }
        if (trimmed.startsWith('dep_svc_')) {
          return tr(
            'Service-keys (dep_svc_*) are for server-side use only — paste a user-key (dep_live_* or dep_test_*).'
          );
        }
        return true;
      },
    },
  ]);
  const { apiKey } = await question.catch((error: unknown) => {
    // The callers ask three times: Ctrl+C must not count as a wrong key.
    if (isPromptExit(error)) process.exit(130);
    throw error;
  });

  return apiKey.trim();
}

/**
 * Validate API key with the Deposium API
 *
 * Calls POST /api/auth/validate-key to verify the key is valid
 * and associated with a user account.
 */
export async function validateApiKeyWithServer(baseUrl: string, apiKey: string): Promise<boolean> {
  return (await validateKeyWithServer(baseUrl, apiKey)).valid;
}

/** The same check, with the rights of the key. */
export async function validateKeyWithServer(
  baseUrl: string,
  apiKey: string
): Promise<{ valid: boolean; scopes: string[] }> {
  try {
    const response = await fetchWithoutRedirect(`${baseUrl}/api/auth/validate-key`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': apiKey,
      },
      // Every command waits for this check: a silent server must not hang it.
      signal: AbortSignal.timeout(15_000),
    });

    // Handle different response codes
    if (response.status === 401) {
      return { valid: false, scopes: [] };
    }

    if (!response.ok) {
      // For other errors (500, etc.), throw to trigger retry logic
      throw new Error(`Validation failed: ${response.statusText}`);
    }

    const data = (await response.json()) as { valid?: boolean; scopes?: unknown };
    const scopes = Array.isArray(data.scopes) ? data.scopes.map(String) : [];
    return { valid: data.valid === true, scopes };
  } catch (error: unknown) {
    // Native fetch wraps the underlying socket error in `cause` (modern
    // Node). Both shapes are covered without any error-message string
    // matching (which would break under i18n).
    if (hasErrorCauseWithCode(error, 'ECONNREFUSED') || isErrorWithCode(error, 'ECONNREFUSED')) {
      throw connectionRefusedError(baseUrl);
    }
    // Re-throw other errors
    throw error;
  }
}

/**
 * Classify a thrown validation error as "the network is down" (safe to
 * fall back to the stored key) vs "the server responded but something is
 * broken / unknown" (don't silently trust the stored key — re-prompt).
 *
 * Codes that are clearly network-down: ECONNREFUSED, ENOTFOUND (DNS
 * miss), ETIMEDOUT (no socket at all), ECONNRESET (kernel rejected
 * mid-handshake). A 5xx response, on the other hand, is the server
 * actively reporting a problem — not a connectivity blackout — and the
 * stored key may already be revoked behind that 5xx.
 */
export function isNetworkDownError(error: unknown): boolean {
  const NETWORK_DOWN_CODES = ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET'] as const;
  if (error instanceof Error && /^Cannot connect to Deposium API/i.test(error.message)) {
    // `validateApiKeyWithServer` already classified ECONNREFUSED above
    // and threw a friendly message — recognize it on the way out.
    return true;
  }
  if (error instanceof Error && error.name === 'TimeoutError') return true;
  return NETWORK_DOWN_CODES.some(
    (code) => hasErrorCauseWithCode(error, code) || isErrorWithCode(error, code)
  );
}

/**
 * Stop the stored key from following a changed server URL.
 *
 * The key is only sent to the servers it was saved for. For any other origin
 * the user confirms once, in a terminal; scripts and JSON output get an error.
 * A key passed through `DEPOSIUM_API_KEY` is explicit and is not concerned.
 */
export async function approveStoredKeyFor(
  url: string,
  options: { machineReadable?: boolean } = {}
): Promise<void> {
  if (process.env.DEPOSIUM_API_KEY?.trim() || !hasApiKey() || isApiKeyOriginTrusted(url)) return;

  const target = terminalText(url);
  const known = getApiKeyOrigins().map(terminalText).join(', ');
  if (!options.machineReadable && process.stdin.isTTY && process.stdout.isTTY) {
    const { send } = await inquirer.prompt<{ send: boolean }>([
      {
        type: 'confirm',
        name: 'send',
        default: false,
        message: tr(
          'Your saved API key belongs to {0}. Also send it to {1} from now on?',
          known,
          target
        ),
      },
    ]);
    if (send) {
      trustApiKeyOrigin(url);
      return;
    }
  }
  throw new Error(
    tr(
      'Saved API key not sent: it belongs to {0}, not to {1}. Check the server URL, then run the command in a terminal to approve it, or set DEPOSIUM_API_KEY for this server.',
      known,
      target
    )
  );
}

/**
 * Ensure user is authenticated, with retry logic.
 *
 * Resolution priority mirrors `getConfig().apiKey`:
 *   1. `DEPOSIUM_API_KEY` env var (returned as-is, no server validation —
 *      consistent with config resolution and friendly to CI/CD pipelines).
 *   2. Stored credential — validated against the server, with retry-prompt
 *      fallback on invalidation (unless machine-readable output is requested).
 *   3. Interactive prompt loop (max 3 attempts) that saves on success.
 */
export async function ensureAuthenticated(
  baseUrl: string,
  options: { machineReadable?: boolean } = {}
): Promise<string> {
  const log = options.machineReadable ? console.error : console.log;
  // Env var takes priority — if set, use it directly (no server validation).
  // Matches getConfig().apiKey resolution order; CI/CD usage stays zero-prompt.
  const envKey = process.env.DEPOSIUM_API_KEY?.trim();
  if (envKey) {
    assertNotServiceKey(envKey, 'env');
    return envKey;
  }

  // Check if we already have a stored API key
  if (hasApiKey()) {
    const existingKey = getApiKey() as string;
    assertNotServiceKey(existingKey, 'stored');
    await approveStoredKeyFor(baseUrl, options);

    try {
      const isValid = await validateApiKeyWithServer(baseUrl, existingKey);
      if (isValid) {
        return existingKey;
      }

      // If key is invalid, notify user and continue to re-authentication
      log(chalk.yellow(tr('\n⚠️  Stored API key is no longer valid\n')));
    } catch (error: unknown) {
      // Fall back to the stored key ONLY when the server is truly
      // unreachable — a 5xx, timeout-with-response, or unknown error
      // means the server IS there but something is wrong and the key
      // may already be revoked behind it. Re-prompt in that case
      // instead of silently trusting the cache.
      if (isNetworkDownError(error)) {
        log(chalk.yellow(tr('\n⚠️  Could not reach Deposium API: {0}', getErrorMessage(error))));
        log(chalk.gray(tr('Proceeding with the stored key (offline-friendly).\n')));
        return existingKey;
      }
      log(
        chalk.yellow(
          tr(
            '\n⚠️  Could not validate stored API key (server responded with an error): {0}',
            getErrorMessage(error)
          )
        )
      );
      log(chalk.gray(tr('Please re-authenticate.\n')));
    }
  }

  // JSON pipelines must neither prompt nor mix authentication text into stdout.
  if (options.machineReadable) {
    throw new Error(tr('Authentication required. Run deposium auth login.'));
  }

  // No valid key stored, need to authenticate
  console.log(chalk.cyan(tr('🔐 Authentication required for Deposium API\n')));

  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const apiKey = await promptApiKey();

      console.log(chalk.gray(tr('Validating API key...')));
      const isValid = await validateApiKeyWithServer(baseUrl, apiKey);

      if (isValid) {
        // Save the valid key
        setApiKey(apiKey);
        console.log(chalk.green(tr('✅ API key validated successfully\n')));
        return apiKey;
      } else {
        if (attempt < maxAttempts) {
          console.log(
            chalk.red(tr('\n❌ Authentication failed (attempt {0}/{1})\n', attempt, maxAttempts))
          );
        } else {
          console.log(chalk.red(tr('\n❌ Authentication failed - maximum attempts reached\n')));
        }
      }
    } catch (error: unknown) {
      if (attempt < maxAttempts) {
        console.log(
          chalk.red(
            tr('\n❌ Error: {0} (attempt {1}/{2})\n', getErrorMessage(error), attempt, maxAttempts)
          )
        );
      } else {
        console.log(chalk.red(tr('\n❌ Error: {0}\n', getErrorMessage(error))));
      }
    }
  }

  // If we get here, authentication failed after all attempts
  console.log(chalk.yellow(tr('💡 To configure your API key manually, run:')));
  console.log(chalk.cyan(tr('   deposium auth login\n')));
  console.log(chalk.gray(tr('Or set it directly:')));
  console.log(chalk.cyan(tr('   deposium config set api-key <your-api-key>\n')));

  process.exit(1);
}

/**
 * Mask API key for display (show first 8 chars + ...)
 */
export function maskApiKey(apiKey: string): string {
  if (apiKey.length <= 8) {
    return '********';
  }
  return apiKey.substring(0, 8) + '...';
}
