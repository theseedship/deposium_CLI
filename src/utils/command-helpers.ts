import { tr } from './i18n';
/**
 * Command Helper Utilities
 *
 * Provides common initialization patterns for CLI commands to reduce code duplication.
 * All commands that need API access can use initializeCommand() to get a configured client.
 */

import chalk from 'chalk';
import { Command } from 'commander';
import { MCPClient, MCPClientOptions } from '../client/mcp-client';
import { getConfig, getBaseUrl, isInsecureMode, DeposiumConfig } from './config';
import { ensureAuthenticated } from './auth';
import { getErrorMessage as _getErrorMessage, isPromptExit } from './errors';
import { spaceIdOf } from './space-ref';
import { terminalData } from './terminal-text';
import { isPartialAnswer } from './mcp-content';

/**
 * Re-export of the error-message extractor — many command modules need
 * it alongside the rest of this module's helpers, and pulling it from
 * here lets them import everything from one place.
 *
 * NOTE: `isErrorWithCode` / `hasErrorCauseWithCode` are NOT re-exported
 * here. They were once, but no consumer used the re-export — everyone
 * imports them directly from `./errors`. See `./errors.ts` for those.
 */
export const getErrorMessage = _getErrorMessage;

interface CommandContext {
  config: DeposiumConfig;
  baseUrl: string;
  apiKey: string;
  client: MCPClient;
}

type InitializeOptions = MCPClientOptions & { machineReadable?: boolean };

/**
 * Initialize a command with API client
 *
 * This is the standard initialization pattern for all commands that need API access.
 * It handles:
 * - Loading configuration (with env var priority)
 * - Getting the base URL (with HTTPS validation)
 * - Ensuring authentication (JSON callers require an explicit auth login if missing)
 * - Creating an MCP client with retry logic
 *
 * @param options - Optional client configuration and machine-readable authentication mode
 * @returns CommandContext with config, baseUrl, apiKey, and client
 *
 * @example
 * ```typescript
 * .action(async (options) => {
 *   const { client } = await initializeCommand();
 *   const result = await client.callTool('my_tool', { ... });
 * });
 * ```
 */
export async function initializeCommand(options: InitializeOptions = {}): Promise<CommandContext> {
  const config = getConfig();
  const baseUrl = getBaseUrl(config, {
    validateSecurity: true,
    insecure: isInsecureMode(),
  });
  const { machineReadable, ...clientOptions } = options;
  const apiKey = machineReadable
    ? await ensureAuthenticated(baseUrl, { machineReadable: true })
    : await ensureAuthenticated(baseUrl);
  const client = new MCPClient(baseUrl, apiKey, clientOptions);

  return { config, baseUrl, apiKey, client };
}

/** Resolve a real space; an omitted tenant is resolved and authorized by the server. */
export function resolveTenantSpace(
  options: { tenant?: string; space?: string },
  config: DeposiumConfig
): { tenantId: string | undefined; spaceId: string } {
  const spaceId = (options.space ?? config.defaultSpace)?.trim();
  if (!spaceId?.trim() || spaceId === 'default') {
    throw new Error(
      tr(
        'Choose a space with --space <name or ID>, or save one with deposium settings space <name>.'
      )
    );
  }
  const tenantId = options.tenant ?? config.defaultTenant;
  return { tenantId: tenantId === 'default' ? undefined : tenantId, spaceId };
}

/** Same as {@link resolveTenantSpace}, and accepts the name of a space. */
export async function resolveSpace(
  client: Pick<MCPClient, 'listSpaces'>,
  options: { tenant?: string; space?: string },
  config: DeposiumConfig
): Promise<{ tenantId: string | undefined; spaceId: string }> {
  const { tenantId, spaceId } = resolveTenantSpace(options, config);
  return { tenantId, spaceId: await spaceIdOf(client, spaceId) };
}

/**
 * Standard error handler for command actions. Provides consistent
 * error formatting across all commands (chalk-red banner + optional
 * DEBUG stack trace).
 *
 * Exported because `command-helpers.test.ts` unit-tests it directly.
 * Not used by any command file — commands go through `withErrorHandling`
 * below.
 *
 * @param error - The error to handle
 * @param silent - If true, suppress detailed error output
 */
export function handleCommandError(error: unknown, silent: boolean = false): never {
  if (isPromptExit(error)) process.exit(130);
  const message = getErrorMessage(error);

  if (!silent) {
    console.error(chalk.red(tr('\n❌ Error:')), message);

    // Show stack trace only in debug mode
    if (process.env.DEBUG && error instanceof Error && error.stack) {
      console.error(chalk.gray(error.stack));
    }
  }

  process.exit(1);
}

/**
 * Wrapper for command actions that provides standard error handling
 *
 * Use this to wrap your command action for consistent error handling.
 *
 * @param action - The command action to execute
 * @returns A wrapped action with error handling
 *
 * @example
 * ```typescript
 * .action(withErrorHandling(async (query, options) => {
 *   const { client } = await initializeCommand();
 *   const result = await client.callTool('search', { query });
 *   formatOutput(result.content, options.format);
 * }));
 * ```
 */
export function withErrorHandling<T extends unknown[]>(
  action: (...args: T) => Promise<void>
): (...args: T) => Promise<void> {
  return async (...args: T): Promise<void> => {
    try {
      await action(...args);
    } catch (error) {
      handleCommandError(error);
    }
  };
}

/**
 * Standardized "call tool → bail on isError → return content" pattern
 * that ~60 command call-sites used to spell out by hand.
 *
 * On `result.isError`, prints `chalk.red('\n❌ <label> failed:')` followed
 * by the error content (which may be a string or a `{ message, … }`
 * object) and `process.exit(1)`. This format is load-bearing — existing
 * tests assert on the exact wording, and changing it across the suite
 * is an explicit decision, not a side-effect of a callsite migration.
 *
 * On success, returns `result.content` unwrapped so the caller can pass
 * it directly to `formatOutput` (or do whatever post-processing it
 * needs — see `compound analyze` which appends to chat history before
 * formatting).
 *
 * NOT a fit when the caller needs to keep going on error (e.g.
 * `benchmark compare` skips failed models silently and continues to
 * the next one). Those sites stay inline.
 *
 * @param client    The MCPClient from `initializeCommand()`.
 * @param toolName  The MCP tool to invoke.
 * @param args      Tool arguments forwarded to `callTool`.
 * @param opts      `label` is the verb shown in the error banner
 *                  ("Search", "Analysis", "Stats", …). `spinner`
 *                  defaults to `true` because most invocations are
 *                  interactive; pass `false` when iterating in a loop.
 * @returns The unwrapped `result.content` on success. On error, never
 *          returns — `process.exit(1)` is called inside.
 *
 * @example
 * ```typescript
 * const content = await runMcpTool(
 *   client,
 *   'corpus_evaluate',
 *   { tenant_id, space_id, metric },
 *   { label: 'Evaluation' }
 * );
 * formatOutput(content, options.format);
 * ```
 */
// Mirrored public-CLI exclusions from MCP mcp-tool-access.ts, checked 2026-11-09.
// This improves diagnostics; the authenticated server remains the authority.
const INTERNAL_CLI_TOOLS = new Set([
  'dspy_route',
  'duckdb_serve',
  'duckdb_connect',
  'duckdb_federate',
  'duckdb_expose',
  'duckdb_mcp_status',
  'duckdb_query_mcp',
  'query_cleanup',
  // The log buffer is shared by every tenant: platform callers only.
  'view_logs',
  'search_logs',
  'get_log_stats',
  'clear_logs',
]);

export async function runMcpTool<T = unknown>(
  client: MCPClient,
  toolName: string,
  args: Record<string, unknown>,
  opts: { label: string; spinner?: boolean }
): Promise<T> {
  // No try/catch around callTool — if it rejects (network down, auth
  // error, retry exhausted), the rejection propagates to the caller's
  // withErrorHandling wrapper which formats and exits. The isError
  // branch below covers the case where the SERVER returned a
  // tool-level error (HTTP 200 with isError: true in the body).
  if (INTERNAL_CLI_TOOLS.has(toolName)) {
    throw new Error(
      `${toolName} is a server-internal operation, unavailable with a public CLI user key. Use chat, search or health for supported user operations.`
    );
  }
  const result = await client.callTool(toolName, args, { spinner: opts.spinner ?? true });
  if (result.isError) {
    const content = terminalData(result.content);
    console.error(chalk.red(tr('\n❌ {0} failed:', tr(opts.label))), failureText(content));
    process.exit(1);
  }
  warnIfPartial(result.content);
  return result.content as T;
}

/**
 * A failed request comes back as the client's envelope (message, status, request ID):
 * only the message is for a person. What a tool itself answers is shown as it is.
 */
function failureText(content: unknown): unknown {
  const envelope = content as { message?: unknown; requestId?: unknown } | null;
  return typeof envelope?.message === 'string' && envelope.requestId ? envelope.message : content;
}

/** On stderr, so that it never mixes with JSON output. */
export function warnIfPartial(content: unknown): void {
  if (isPartialAnswer(content))
    console.error(chalk.yellow(tr('⚠️  Partial result: the server could not read every source.')));
}

export const isJson = (options: { format?: string }): boolean =>
  options.format?.toLowerCase() === 'json';

/** Keep banners and spinners out of machine-readable JSON and explicit silent output. */
export function commandProgress(options: { format?: string; silent?: boolean }): boolean {
  return !options.silent && !isJson(options);
}

/** A command that no longer exists, kept hidden to name what replaces it. */
export function replacedCommand(name: string, message: string): Command {
  return new Command(name)
    .description(message)
    .argument('[args...]')
    .allowUnknownOption()
    .action(
      withErrorHandling(async () => {
        throw new Error(tr(message));
      })
    );
}
