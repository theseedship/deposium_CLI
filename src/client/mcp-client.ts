import { tr } from '../utils/i18n';
/**
 * MCP Client Module
 *
 * HTTP client for communicating with the Deposium MCP (Model Context Protocol) API.
 * Provides methods for calling tools, listing available tools, health checks,
 * self-service workspace/document/API-key management, and SSE chat streaming.
 *
 * Features:
 * - Automatic retry with exponential backoff for transient errors
 * - Request tracing with unique request IDs
 * - Configurable timeouts
 * - Spinner support for long-running operations
 *
 * @module client/mcp-client
 *
 * @example
 * ```typescript
 * import { MCPClient } from './client/mcp-client';
 *
 * const client = new MCPClient('https://app.deposium.ai', 'your-api-key');
 *
 * // Call a tool
 * const result = await client.callTool('search_hub', {
 *   query_text: 'machine learning',
 *   top_k: 10
 * });
 *
 * // List available tools
 * const tools = await client.listTools();
 *
 * // Check health
 * const health = await client.health();
 * ```
 */

import axios, { AxiosInstance } from 'axios';
import chalk from 'chalk';
import ora from 'ora';
import { decodeMcpContent, mcpErrorMessage } from '../utils/mcp-content';
import { createBatchUploadStream } from '../utils/batch-upload-stream';
import { fetchWithoutRedirect, sameOriginRedirectsOnly } from './redirects';

import pkg from '../../package.json';

/** CLI version for User-Agent header */
const CLI_VERSION = pkg.version;

/** CLI name for User-Agent header */
const CLI_NAME = pkg.name;

/**
 * Default upstream tool name invoked by `validateDossier()`.
 * Internal — override per call via the `tool` option when the
 * server-side macro is renamed or when targeting a different
 * validator that follows the same `validate:*` SSE event contract.
 */
const DEFAULT_VALIDATE_TOOL = 'deposium_validate_dossier';

// Re-export public types from ./types so existing imports
// `import { MCPTool } from './client/mcp-client'` keep working.
export type {
  MCPToolCall,
  MCPToolResult,
  MCPTool,
  MCPHealthService,
  MCPHealthResponse,
  SSEMetadata,
  SSEToolCall,
  SSECitation,
  SSEDone,
  SSEError,
  SSEChatPromptOption,
  SSEChatPromptField,
  SSEChatPrompt,
  SSEAnswerReplace,
  SSEAnswerVerified,
  SSEVerification,
  SSEAnswerBlocked,
  ChatPromptContext,
  ChatStreamOptions,
  AgentResumePayload,
  MCPSpace,
  MCPDocument,
  MCPDocumentDetail,
  MCPDocumentPagination,
  MCPApiKey,
  MCPApiKeyCreated,
  MCPApiKeyUsage,
  MCPClientOptions,
  BatchUploadResponse,
  FilesStatus,
  UploadEstimate,
} from './types';

import type {
  MCPToolResult,
  MCPTool,
  MCPHealthResponse,
  ChatStreamOptions,
  AgentResumePayload,
  MCPSpace,
  MCPDocument,
  MCPDocumentDetail,
  MCPDocumentPagination,
  MCPApiKey,
  MCPApiKeyCreated,
  MCPApiKeyUsage,
  MCPClientOptions,
  BatchUploadResponse,
  FilesStatus,
  UploadEstimate,
} from './types';

// Re-export auth-error types/class so existing imports still resolve.
export { MCPAuthError, type MCPAuthErrorCode, buildAuthError } from './auth-error';
export { BatchUploadError } from './upload-error';

// Re-export validate command types — consumers do
// `import { ValidateLevel } from '@deposium/cli'`.
export type {
  ValidateLevel,
  OnAmbiguousModeValidate,
  ValidateRunStatus,
  ValidateThematicVerdict,
  ValidateFolderVerdict,
  ValidateWaitingFor,
  HitlResponse,
  ValidateToolInput,
  ValidateStartEvent,
  ValidateClassificationEvent,
  ValidateThematicStartEvent,
  ValidateExtractionEvent,
  ValidateVerdictN1Event,
  ValidateThematicCompleteEvent,
  ValidateN1CompleteEvent,
  ValidateN2RuleVerdictEvent,
  ValidateCompleteEvent,
  ValidateFailedEvent,
  ValidateGenericErrorEvent,
  ValidateFormFieldSelect,
  ValidateFormFieldFileUpload,
  ValidateFormFieldText,
  ValidateFormField,
  ValidateChatPrompt,
  ValidateReportJson,
  ValidateEvents,
  ValidateEventName,
  ValidateStreamHandlers,
  HitlDecision,
} from './validate-types';

import { buildAuthError } from './auth-error';
import {
  connectionRefusedError,
  describeForbiddenResponse,
  throwForKnownAxiosError,
} from './http-errors';
import { BatchUploadError, readUploadError } from './upload-error';
import {
  generateRequestId,
  createAxiosErrorResult,
  lostWriteMessage,
  withRetry,
} from './internals';
import { postSSE, parseSSEStream, type SSEStreamContext } from './sse-stream';
import { consumeValidateStream } from './validate-stream';
import { hasErrorCauseWithCode } from '../utils/errors';
import type {
  ValidateToolInput,
  ValidateReportJson,
  ValidateStreamHandlers,
} from './validate-types';

/**
 * The server answers `{ data: { id, key, ... } }`. Expose the documented flat
 * shape, with the one-time secret under both `secret` and `key`.
 */
function unwrapCreatedKey(
  response: MCPApiKeyCreated | { data: MCPApiKeyCreated }
): MCPApiKeyCreated {
  const created = 'data' in response ? response.data : response;
  const secret = created.secret ?? created.key;
  return secret ? { ...created, secret, key: secret } : created;
}

/**
 * Tools that only read. The other ones may create or change something: they are not
 * sent again when their answer is lost. The server does not mark its tools itself.
 */
const READING_TOOLS = new Set([
  'corpus_stats',
  'deposium_analyze',
  'deposium_graph',
  'deposium_search',
  'openbench_list',
  'query_stats',
  'search_hub',
  'system_health',
]);

/** A page of a proxy or of another site, answered with a success status. */
function unexpectedAnswer(baseUrl: string, path: string): Error {
  return new Error(
    tr(
      'Unexpected answer from {0}{1}: this is not a Deposium server, or a proxy answered in its place. Check the server URL.',
      baseUrl,
      path.split('?')[0]
    )
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * HTTP client for the Deposium MCP API
 *
 * Provides methods for calling MCP tools, listing available tools,
 * and performing health checks. Includes automatic retry logic with
 * exponential backoff for transient errors.
 *
 * @example
 * ```typescript
 * const client = new MCPClient('https://app.deposium.ai', 'your-api-key');
 *
 * // Search documents
 * const results = await client.callTool('search_hub', {
 *   query_text: 'AI research',
 *   top_k: 10
 * });
 *
 * // Check API health
 * const health = await client.health();
 * console.log(`Status: ${health.status}`);
 * ```
 */
export class MCPClient {
  /** Axios HTTP client instance */
  private readonly client: AxiosInstance;

  /** Base URL of the Deposium API */
  private readonly baseUrl: string;

  /** API key for authentication */
  private readonly apiKey?: string;

  /** Maximum number of retry attempts */
  private readonly maxRetries: number;

  /** Base delay for exponential backoff (ms) */
  private readonly retryBaseDelay: number;

  /**
   * Create a new MCP client instance
   *
   * @param baseUrl - Base URL of the Deposium API (e.g., 'https://app.deposium.ai')
   * @param apiKey - API key for authentication
   * @param options - Additional client configuration options
   */
  constructor(baseUrl: string, apiKey?: string, options: MCPClientOptions = {}) {
    // Remove trailing slash to avoid double-slash issues with axios
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.apiKey = apiKey;
    this.maxRetries = options.maxRetries ?? 3;
    this.retryBaseDelay = options.retryBaseDelay ?? 1000;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'User-Agent': `${CLI_NAME}/${CLI_VERSION} (Node.js ${process.version})`,
      // Caller tag used by the server for telemetry partitioning and
      // selective canaries. Server sanitizes against a closed-set
      // allowlist; an off-allowlist value falls back to 'unknown'.
      'X-Client-Type': 'cli',
    };

    // Add API key to headers if provided (consistent casing with server)
    if (apiKey) {
      headers['X-API-Key'] = apiKey;
    }

    this.client = axios.create({
      baseURL: this.baseUrl,
      timeout: options.timeout ?? 300000, // 5 minutes for long-running operations
      headers,
      beforeRedirect: sameOriginRedirectsOnly(this.baseUrl),
    });
  }

  /**
   * Call an MCP tool via HTTP
   *
   * Sends a request to the Deposium API to execute the specified tool
   * with the given arguments. A tool that only reads is sent again after a
   * transient network error, with exponential backoff. Any other tool is sent
   * again only when the server certainly did not run it; `readOnly` says so for
   * a tool this client does not know.
   */
  async callTool(
    toolName: string,
    args: Record<string, unknown>,
    options: { silent?: boolean; spinner?: boolean; readOnly?: boolean } = {}
  ): Promise<MCPToolResult> {
    const writes = !(options.readOnly ?? READING_TOOLS.has(toolName));
    const spinner = options.spinner
      ? ora(tr('Calling {0}...', chalk.cyan(toolName))).start()
      : null;
    const requestId = generateRequestId();

    try {
      const responseData = await withRetry<{
        result?: unknown;
        error?: unknown;
        isError?: boolean;
      }>(
        async (id) => {
          const response = await this.client.post(
            '/api/cli/mcp',
            { tool: toolName, params: args },
            { headers: { 'X-Request-ID': id } }
          );
          return response.data;
        },
        {
          requestId,
          writes,
          maxRetries: this.maxRetries,
          retryBaseDelay: this.retryBaseDelay,
          onRetry: (attempt, delay) => {
            if (spinner) {
              spinner.text = tr(
                'Retry {0}/{1} for {2} (waiting {3} ms)...',
                attempt,
                this.maxRetries,
                chalk.cyan(toolName),
                delay
              );
            }
          },
        }
      );

      if (!isRecord(responseData)) throw unexpectedAnswer(this.baseUrl, '/api/cli/mcp');
      if (responseData.isError) {
        spinner?.fail(tr('{0}: failed', chalk.red(toolName)));
        return {
          content: responseData.result ?? responseData.error,
          isError: true,
        };
      }
      if (responseData.result === undefined)
        throw new Error('Invalid MCP response: missing tool result.');
      decodeMcpContent(responseData.result); // Nested tool errors are failures too.
      spinner?.succeed(tr('{0}: done', chalk.green(toolName)));
      return { content: responseData.result, isError: false };
    } catch (error) {
      spinner?.fail(tr('{0}: failed', chalk.red(toolName)));
      return this.handleCallToolError(error as Error, requestId, writes);
    }
  }

  /** Handle final error from callTool after retries exhausted */
  private handleCallToolError(
    lastError: Error | null,
    requestId: string,
    writes: boolean
  ): MCPToolResult {
    if (axios.isAxiosError(lastError)) {
      const { result, shouldThrow, errorToThrow } = createAxiosErrorResult(
        lastError,
        this.baseUrl,
        requestId
      );
      if (shouldThrow && errorToThrow) throw errorToThrow;
      const lost = writes ? lostWriteMessage(lastError) : undefined;
      if (lost)
        return { ...result, content: { ...(result.content as object), message: lost, requestId } };
      // What the app says when it cannot reach its MCP server, for example
      // during the minute an update takes.
      if (/"(message|error)":"fetch failed"/.test(JSON.stringify(result.content)))
        throw new Error(
          tr('The Deposium server is restarting or unreachable. Try again in a minute.')
        );
      return result;
    }

    return {
      content: { message: lastError?.message ?? 'Unknown error', requestId },
      isError: true,
    };
  }

  /**
   * List all available MCP tools
   */
  async listTools(): Promise<MCPTool[]> {
    try {
      return await withRetry<MCPTool[]>(
        async (requestId) => {
          const response = await this.client.post<unknown>(
            '/api/cli/mcp',
            { tool: '_list_tools', params: {} },
            { headers: { 'X-Request-ID': requestId } }
          );
          if (!isRecord(response.data)) throw unexpectedAnswer(this.baseUrl, '/api/cli/mcp');
          const { isError, result } = response.data;
          if (isError) throw new Error(mcpErrorMessage(result));
          const tools = isRecord(result) ? result.tools : result;
          if (
            !Array.isArray(tools) ||
            !tools.every((tool) => tool && typeof tool.name === 'string')
          ) {
            throw new Error('Invalid MCP tool catalogue response.');
          }
          return tools;
        },
        { maxRetries: this.maxRetries, retryBaseDelay: this.retryBaseDelay }
      );
    } catch (error) {
      if (axios.isAxiosError(error)) throwForKnownAxiosError(error, this.baseUrl, '/api/cli/mcp');
      throw error;
    }
  }

  /**
   * Check Deposium API health
   */
  async health(): Promise<MCPHealthResponse> {
    try {
      return await withRetry<MCPHealthResponse>(
        async (requestId) => {
          const response = await this.client.get('/api/cli/mcp', {
            headers: { 'X-Request-ID': requestId },
          });
          if (typeof response.data?.status !== 'string')
            throw unexpectedAnswer(this.baseUrl, '/api/cli/mcp');
          return response.data;
        },
        { maxRetries: this.maxRetries, retryBaseDelay: this.retryBaseDelay }
      );
    } catch (error) {
      if (axios.isAxiosError(error)) {
        throwForKnownAxiosError(error, this.baseUrl, '/api/cli/mcp');
      }
      throw error;
    }
  }

  /**
   * List all workspaces ("spaces") accessible to the authenticated user.
   *
   * Calls `GET /api/spaces`. Response is unwrapped from the `{ data, count }`
   * envelope and returned as a plain array.
   */
  async listSpaces(): Promise<MCPSpace[]> {
    try {
      const data = await withRetry<{ data: MCPSpace[]; count: number }>(
        async (requestId) => {
          const response = await this.client.get<{ data: MCPSpace[]; count: number }>(
            '/api/spaces',
            { headers: { 'X-Request-ID': requestId } }
          );
          return response.data;
        },
        { maxRetries: this.maxRetries, retryBaseDelay: this.retryBaseDelay }
      );
      if (!Array.isArray(data?.data)) throw unexpectedAnswer(this.baseUrl, '/api/spaces');
      return data.data;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        throwForKnownAxiosError(error, this.baseUrl, '/api/spaces');
      }
      throw error;
    }
  }

  /**
   * List documents/files. Calls `GET /api/v1/documents/`.
   *
   * Without a `spaceId` filter the server returns the caller's own uploads,
   * not a union of every accessible space. An explicit `spaceId` lists that
   * authorized space, including referenced documents, with pagination.
   */
  async listDocuments(
    options: { spaceId?: string; limit?: number; offset?: number } = {}
  ): Promise<{ items: MCPDocument[]; pagination?: MCPDocumentPagination }> {
    const params = new URLSearchParams();
    if (options.spaceId) params.set('space_id', options.spaceId);
    if (options.limit !== undefined) params.set('limit', String(options.limit));
    if (options.offset !== undefined) params.set('offset', String(options.offset));
    const qs = params.toString();
    const path = `/api/v1/documents/${qs ? '?' + qs : ''}`;

    const data = await this.authenticatedRequest<{
      ok: boolean;
      data: { items: MCPDocument[]; pagination?: MCPDocumentPagination };
    }>('GET', path);
    if (!Array.isArray(data.data?.items)) throw unexpectedAnswer(this.baseUrl, path);
    return data.data;
  }

  /** Get full details of a single document by ID. Calls `GET /api/v1/documents/:id`. */
  async getDocument(id: number | string): Promise<MCPDocumentDetail> {
    const path = `/api/v1/documents/${encodeURIComponent(String(id))}`;
    const data = await this.authenticatedRequest<{ ok: boolean; data: MCPDocumentDetail }>(
      'GET',
      path
    );
    if (!isRecord(data.data)) throw unexpectedAnswer(this.baseUrl, path);
    return data.data;
  }

  /** Delete a document by ID. Calls `DELETE /api/v1/documents/:id`. */
  async deleteDocument(id: number | string): Promise<unknown> {
    return this.authenticatedRequest(
      'DELETE',
      `/api/v1/documents/${encodeURIComponent(String(id))}`
    );
  }

  /**
   * Upload one or more files via the app's batch-upload endpoint.
   *
   * The endpoint accepts JSON with base64 content for each file. The caller
   * checks its limits (10 files, 10 MB each) before calling this method.
   *
   * Routes through `MCPClient` (rather than a raw fetch in the command
   * layer) so TLS enforcement, the service-key guardrail, and the
   * standard ECONNREFUSED message all apply consistently.
   *
   * @throws BatchUploadError when the server refuses the request.
   */
  async uploadBatch(
    files: Array<{
      path: string;
      name: string;
      mimeType: string;
      pages?: number;
      uploadKey?: string;
    }>,
    options: { spaceId?: string; folderId?: string; maxCostCents?: number } = {}
  ): Promise<BatchUploadResponse> {
    const response = await this.postUpload(createBatchUploadStream(files, options));
    return (await response.json()) as BatchUploadResponse;
  }

  /**
   * Ask the price of an upload without sending the files. `undefined` when the
   * server does not know this request.
   */
  async estimateUpload(
    files: Array<{ name: string; size: number; mimeType: string; pages?: number }>,
    options: { spaceId?: string; folderId?: string } = {}
  ): Promise<UploadEstimate | undefined> {
    const body = JSON.stringify({
      files: files.map((file) => ({
        name: file.name,
        size: file.size,
        mime_type: file.mimeType,
        page_count: file.pages,
      })),
      options: { space_id: options.spaceId, folder_id: options.folderId, dry_run: true },
    });
    try {
      const response = await this.postUpload(body);
      return ((await response.json()) as { estimate?: UploadEstimate }).estimate;
    } catch (error) {
      // An older server reads it as an upload: too many files, or no content.
      if (error instanceof BatchUploadError && [400, 402].includes(error.status)) return undefined;
      throw error;
    }
  }

  /**
   * The state of several files, and what became of uploads whose answer was
   * lost, in one request. `undefined` when the server does not know it.
   */
  async filesStatus(query: {
    ids?: string[];
    uploadKeys?: string[];
  }): Promise<FilesStatus | undefined> {
    const path = '/api/v2/files/status';
    const body = { ids: query.ids, upload_keys: query.uploadKeys };
    try {
      const answer = await withRetry<FilesStatus>(
        (requestId) => this.dispatchHttp<FilesStatus>('POST', path, body, requestId),
        { maxRetries: this.maxRetries, retryBaseDelay: this.retryBaseDelay }
      );
      return Array.isArray(answer?.uploads) ? answer : undefined;
    } catch (error) {
      if (!axios.isAxiosError(error)) throw error;
      // An older server: no such request, or not open to the plan of the key.
      if ([403, 404, 405].includes(error.response?.status ?? 0)) return undefined;
      return throwForKnownAxiosError(error, this.baseUrl, path);
    }
  }

  private async postUpload(body: string | ReadableStream<Uint8Array>): Promise<Response> {
    const path = '/api/v2/files/batch-upload';
    const headers: Record<string, string> = {
      'User-Agent': `${CLI_NAME}/${CLI_VERSION} (Node.js ${process.version})`,
      'X-Client-Type': 'cli',
      'Content-Type': 'application/json',
    };
    if (this.apiKey) headers['X-API-Key'] = this.apiKey;

    let response: Response;
    try {
      const request: RequestInit & { duplex: 'half' } = {
        method: 'POST',
        headers,
        body,
        duplex: 'half',
      };
      response = await fetchWithoutRedirect(`${this.baseUrl}${path}`, request);
    } catch (error) {
      if (hasErrorCauseWithCode(error, 'ECONNREFUSED')) {
        throw connectionRefusedError(this.baseUrl);
      }
      throw error;
    }
    if (response.ok) return response;
    if (response.status === 401) {
      throw buildAuthError(await response.json().catch(() => undefined));
    }
    if (response.status === 403) {
      const data: unknown = await response.json().catch(() => undefined);
      const refusal = describeForbiddenResponse(data, response.headers, this.baseUrl, path);
      throw new BatchUploadError(refusal.message, 403, refusal.code);
    }
    throw await readUploadError(response);
  }

  /** List API keys belonging to the authenticated account. Calls `GET /api/api-keys`. */
  async listApiKeys(): Promise<MCPApiKey[]> {
    const response = await this.authenticatedRequest<{ data: MCPApiKey[] }>('GET', '/api/api-keys');
    if (!Array.isArray(response.data)) throw unexpectedAnswer(this.baseUrl, '/api/api-keys');
    return response.data;
  }

  /**
   * Create a new API key. Calls `POST /api/api-keys`.
   *
   * The response includes the full secret value — this is the ONLY time
   * the secret is returned by the server. Save it immediately.
   *
   * Plan-gated: requires the `api_access` feature on the account's plan.
   */
  async createApiKey(input: {
    name: string;
    scopes?: string[];
    rate_limit_tier?: string;
  }): Promise<MCPApiKeyCreated> {
    return unwrapCreatedKey(await this.authenticatedRequest('POST', '/api/api-keys', input));
  }

  /** Delete an API key. Calls `DELETE /api/api-keys/:id`. Irreversible. */
  async deleteApiKey(id: string): Promise<unknown> {
    return this.authenticatedRequest('DELETE', `/api/api-keys/${encodeURIComponent(id)}`);
  }

  /**
   * Rotate an API key — invalidates the old secret and generates a new one.
   * Calls `POST /api/api-keys/:id/rotate`. The response includes the new secret.
   */
  async rotateApiKey(id: string): Promise<MCPApiKeyCreated> {
    return unwrapCreatedKey(
      await this.authenticatedRequest('POST', `/api/api-keys/${encodeURIComponent(id)}/rotate`)
    );
  }

  /** Get usage stats for an API key. Calls `GET /api/api-keys/:id/usage`. */
  async getApiKeyUsage(id: string): Promise<MCPApiKeyUsage> {
    return this.authenticatedRequest<MCPApiKeyUsage>(
      'GET',
      `/api/api-keys/${encodeURIComponent(id)}/usage`
    );
  }

  /**
   * Internal: HTTP request with the standard retry-on-transient-errors loop
   * + auth-error handling. Used by self-service methods (documents, api-keys).
   * Only `GET` is sent again after a lost answer: a second `POST` would create a
   * second key, and a second `DELETE` would report "not found" for a success.
   *
   * Method dispatch and known-error mapping live in two helpers
   * (`dispatchHttp` and `throwForKnownAxiosError`) so this method stays
   * a thin wrapper over `withRetry`.
   */
  private async authenticatedRequest<T = unknown>(
    method: 'GET' | 'DELETE' | 'POST',
    path: string,
    body?: unknown
  ): Promise<T> {
    const writes = method !== 'GET';
    try {
      const answer = await withRetry<T>(
        (requestId) => this.dispatchHttp<T>(method, path, body, requestId),
        { writes, maxRetries: this.maxRetries, retryBaseDelay: this.retryBaseDelay }
      );
      // Only a deletion may answer without a body.
      if (!isRecord(answer) && !(method === 'DELETE' && !answer))
        throw unexpectedAnswer(this.baseUrl, path);
      return answer;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        if (writes) error.message = lostWriteMessage(error) ?? error.message;
        throwForKnownAxiosError(error, this.baseUrl, path);
      }
      throw error;
    }
  }

  /** Internal: dispatch the HTTP method to the underlying axios client. */
  private async dispatchHttp<T>(
    method: 'GET' | 'DELETE' | 'POST',
    path: string,
    body: unknown,
    requestId: string
  ): Promise<T> {
    const config = { headers: { 'X-Request-ID': requestId } };
    if (method === 'GET') {
      return (await this.client.get<T>(path, config)).data;
    }
    if (method === 'DELETE') {
      return (await this.client.delete<T>(path, config)).data;
    }
    return (await this.client.post<T>(path, body, config)).data;
  }

  /**
   * Stream chat responses via SSE.
   *
   * `streamBaseUrl` is the Deposium app with `viaApp`, the MCP server with
   * `directMcp`, and an Edge gateway otherwise.
   */
  async chatStream(
    streamBaseUrl: string,
    message: string,
    options: ChatStreamOptions & { directMcp?: boolean; viaApp?: boolean }
  ): Promise<void> {
    const streamPath = options.viaApp
      ? '/api/cli/chat-stream'
      : options.directMcp
        ? '/api/chat-stream'
        : '/chat-stream';
    const url = `${streamBaseUrl.replace(/\/$/, '')}${streamPath}`;

    const body = JSON.stringify({
      message,
      conversation_history: options.conversationHistory,
      space_ids: options.spaceIds,
      documents_only: options.documentsOnly,
      language: options.language ?? 'fr',
      confidence_threshold: options.confidenceThreshold,
      // Inline HITL resume — only present when re-calling to continue
      // a paused gate that carried no `correlation_id`. Backend parses
      // this at `chat-stream.ts:644/738/681-696`.
      chat_prompt_context: options.chatPromptContext,
      // Top-level effort toggle. MUST be a sibling of chat_prompt_context,
      // NOT nested inside it — the backend's `chat_prompt_context` Zod
      // object has no passthrough, so any extra nested key is stripped.
      // `'quick'` clamps the pipeline to a focused/fast scope
      // (chat-stream.ts:1714-1720). Used to honor a decline of the
      // inline exhaustive-confirm gate; undefined on all other calls.
      analysis_effort: options.analysisEffort,
    });

    const response = await postSSE(url, body, this.sseContext(), 'Chat stream');
    await parseSSEStream(response, options);
  }

  /**
   * Resume a paused agent pipeline by POSTing the user's decision to
   * `/api/cli/agent-resume` on the Deposium app (`viaApp`), or to
   * `/api/agent-resume`. The response is a fresh SSE stream that continues
   * the pipeline (and may pause again with another `chat_prompt`).
   */
  async resumeAgent(
    resumeBaseUrl: string,
    correlationId: string,
    responsePayload: AgentResumePayload,
    options: ChatStreamOptions & { viaApp?: boolean }
  ): Promise<void> {
    const resumePath = options.viaApp ? '/api/cli/agent-resume' : '/api/agent-resume';
    const url = `${resumeBaseUrl.replace(/\/$/, '')}${resumePath}`;
    const body = JSON.stringify({
      correlation_id: correlationId,
      response: responsePayload,
    });

    const response = await postSSE(url, body, this.sseContext(), 'Agent resume');
    await parseSSEStream(response, options);
  }

  /**
   * Run a dossier-validation macro over `/mcp` (JSON-RPC over SSE).
   * Manages the full pause/resume loop: stream events into the caller's
   * handlers, pause on `chat_prompt`, re-call the same tool with the same
   * `run_id` (Mode A: re-classify after upload — Mode B: structured
   * `hitl_response`), continue.
   *
   * Returns when the macro emits `validate:complete` or `validate:failed`.
   * The full report JSON is NOT in the stream — call `fetchValidateReport`
   * with the returned `run_id` to retrieve it.
   *
   * @param input    Tool input — initial call. The internal loop manages
   *                 `run_id` and `hitl_response` for resumes; callers do
   *                 not need to set them.
   * @param handlers Event + chat_prompt callbacks.
   * @param options  Override the upstream tool name (defaults to the
   *                 currently-deployed dossier validator). Pass a custom
   *                 `tool` to call a different server-side validator that
   *                 follows the same `validate:*` SSE event contract.
   *
   * @example
   * ```typescript
   * const { run_id, status } = await client.validateDossier(
   *   { dossier_id: 'd1', level: 'both', on_ambiguity: 'prompt' },
   *   {
   *     onEvent: (name, payload) => console.log(name, payload),
   *     onChatPrompt: async (prompt) => {
   *       // ... collect user input, upload file if needed ...
   *       return { mode: 'a' }; // or { mode: 'b', hitlResponse: ... }
   *     },
   *   }
   * );
   * if (status === 'complete') {
   *   const report = await client.fetchValidateReport(run_id);
   * }
   * ```
   */
  async validateDossier(
    input: ValidateToolInput,
    handlers: ValidateStreamHandlers,
    options: { tool?: string } = {}
  ): Promise<{ run_id: string; status: 'complete' | 'failed' }> {
    const url = `${this.baseUrl}/mcp`;
    const toolName = options.tool ?? DEFAULT_VALIDATE_TOOL;
    let currentInput: ValidateToolInput = input;

    while (true) {
      const requestId = generateRequestId();
      const body = JSON.stringify({
        jsonrpc: '2.0',
        id: requestId,
        method: 'tools/call',
        params: {
          name: toolName,
          arguments: currentInput,
        },
      });

      const response = await postSSE(url, body, this.sseContext(), 'Validate stream');
      const result = await consumeValidateStream(response, handlers);

      if (result.kind === 'terminal') {
        return { run_id: result.run_id, status: result.status };
      }

      // result.kind === 'paused' — chat_prompt event
      const decision = await handlers.onChatPrompt(result.prompt);
      currentInput = {
        ...input,
        run_id: result.prompt.run_id,
        ...(decision.mode === 'b' ? { hitl_response: decision.hitlResponse } : {}),
      };
    }
  }

  /**
   * Fetch the full validate report JSON from
   * `GET /api/v1/reports/<run_id>?format=json`.
   *
   * The report lives behind a separate idempotent endpoint to keep the
   * SSE stream lean (large `chat_history` and N2 evidence stay off the
   * wire). Call after `validate:complete` to get the canonical report;
   * or in `--json` mode after consuming the stream.
   */
  async fetchValidateReport(runId: string): Promise<ValidateReportJson> {
    const requestId = generateRequestId();
    const path = `/api/v1/reports/${encodeURIComponent(runId)}?format=json`;
    try {
      const response = await this.client.get<ValidateReportJson>(path, {
        headers: { 'X-Request-ID': requestId },
      });
      return response.data;
    } catch (error) {
      if (axios.isAxiosError(error)) {
        if (error.code === 'ECONNREFUSED') {
          throw connectionRefusedError(this.baseUrl);
        }
        if (error.response?.status === 401) {
          throw buildAuthError(error.response?.data);
        }
        if (error.response?.status === 403) {
          throwForKnownAxiosError(error, this.baseUrl, path);
        }
        // Custom 404 wording specific to this endpoint — not delegated
        // to throwForKnownAxiosError which uses a generic "Not found".
        if (error.response?.status === 404) {
          throw new Error(
            `Report not found for run_id=${runId}. The run may not exist or may not be complete yet.`,
            { cause: error }
          );
        }
      }
      throw error;
    }
  }

  /**
   * Build the SSE context (User-Agent, X-API-Key, baseUrl for errors)
   * that `postSSE` from ./sse-stream needs. Kept private — these are
   * implementation details of how the class authenticates.
   */
  private sseContext(): SSEStreamContext {
    return {
      baseUrl: this.baseUrl,
      apiKey: this.apiKey,
      userAgent: `${CLI_NAME}/${CLI_VERSION} (Node.js ${process.version})`,
    };
  }
}
