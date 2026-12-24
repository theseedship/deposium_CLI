/**
 * Shared types for the Deposium MCP client.
 *
 * Re-exported by `mcp-client.ts` so existing imports
 * (`import { MCPTool } from './client/mcp-client'`) keep working.
 *
 * @module client/types
 */

/**
 * Represents a tool call request
 */
export interface MCPToolCall {
  /** Name of the tool to call */
  name: string;
  /** Arguments to pass to the tool */
  arguments: Record<string, unknown>;
}

/**
 * Result returned from a tool call
 */
export interface MCPToolResult {
  /** The response content from the tool */
  content: unknown;
  /** Whether the tool call resulted in an error */
  isError?: boolean;
}

/**
 * Description of an available MCP tool
 */
export interface MCPTool {
  /** Unique tool identifier */
  name: string;
  /** Human-readable description */
  description?: string;
  /** Tool category (e.g., 'search', 'graph', 'compound') */
  category?: string;
  /** JSON Schema describing the tool's input parameters */
  inputSchema?: Record<string, unknown>;
}

/**
 * Status information for a Deposium service
 */
export interface MCPHealthService {
  /** Service name */
  name: string;
  /** Current status */
  status: 'healthy' | 'online' | 'offline' | 'degraded' | string;
  /** Response latency in milliseconds */
  latency?: number;
  /** Additional status message */
  message?: string;
}

/**
 * Health check response from the Deposium API
 */
export interface MCPHealthResponse {
  /** Overall system status */
  status: string;
  /** Individual service statuses */
  services?: MCPHealthService[];
  /** `healthy`, or why the server behind the app does not answer */
  mcp_backend?: string;
  /** API version */
  version?: string;
  /** Timestamp of the health check */
  timestamp?: string;
}

// ============================================================================
// SSE Event Types (matches MCP /api/chat-stream events)
// ============================================================================

/**
 * `metadata` SSE event — emitted once at the start of a chat stream with
 * the resolved intent and routing decision.
 */
export interface SSEMetadata {
  intent: string;
  confidence: number;
  method: 'bed-llm' | 'keywords';
  model: string;
  language: string;
  timestamp: string;
}

/**
 * `tool_call` SSE event — emitted when the agent invokes a tool, both at
 * `started` and `completed` (with duration on completion).
 */
export interface SSEToolCall {
  tool: string;
  status: 'started' | 'completed';
  duration_ms?: number;
}

/**
 * `citation` SSE event — a source document the agent referenced during
 * response generation. Multiple citations may be emitted per turn.
 */
export interface SSECitation {
  citation_id?: number;
  availability?: 'available' | 'unavailable';
  document_id?: string;
  document_name?: string;
  file_id?: number | string;
  file_name?: string;
  page?: number;
  page_number?: number;
  snippet?: string;
  score?: number;
  full_content?: string;
}

/**
 * `done` SSE event — emitted at the end of a stream with totals.
 * Always the last event of a successful stream.
 */
export interface SSEDone {
  total_duration_ms: number;
  tokens_generated?: number;
  tools_called: string[];
}

/**
 * `error` SSE event — non-fatal stream-level error. Streams may continue
 * after an error event. For terminal errors, the connection is closed.
 */
export interface SSEError {
  message: string;
  error?: string;
  code?: string;
}

/**
 * `answer_replace` SSE event — the fully-cleaned final answer arrived.
 *
 * Emitted by `progressive-stream.ts` whenever the streamed draft
 * differed from the cleaned/verified answer (chart-JSON stripped,
 * mermaid normalized, tables repaired, Guardian/evidence swaps).
 * The client MUST replace the streamed draft with `final_answer`
 * verbatim — do NOT re-implement client-side cleaning. `persist-run.ts`
 * treats this field as the authoritative answer for history/storage.
 */
export interface SSEAnswerReplace {
  id: string;
  final_answer: string;
  reason: string;
  checks?: Record<string, unknown>;
  final_hash?: string;
}

/**
 * `answer_verified` SSE event — verification passed on the current
 * `final_answer` (no replacement needed). The client's stored answer
 * is trusted; no re-render is required.
 */
export interface SSEAnswerVerified {
  id: string;
  checks?: Record<string, unknown>;
  final_hash?: string;
}

/**
 * `verification` SSE event — verifier verdict on the current answer.
 *
 * - `action: 'passed'` — answer is trusted; keep it as-is.
 * - `action: 'human_review'` — issues found; surface them, keep answer.
 * - `action: 'blocked'` — Guardian blocked the answer for failing
 *   hallucination/unsupported-claim/safety checks; suppress the draft
 *   and surface the issues + recommendation instead.
 */
export interface SSEVerification {
  validated: boolean;
  passed: boolean;
  action: 'passed' | 'human_review' | 'blocked';
  issues?: Array<{ severity?: string; message?: string; [k: string]: unknown }>;
  recommendation?: string;
}

/**
 * `answer_blocked` SSE event — the pipeline's terminal block signal.
 * Emitted with `reason` (why) and optionally a `fallback_answer`
 * (safe alternative to render in place of the blocked draft).
 */
export interface SSEAnswerBlocked {
  id: string;
  reason: string;
  fallback_answer?: string;
}

/**
 * One option for `type='choice'` chat prompts.
 * `value` is what gets sent back to the server in the resume payload.
 */
export interface SSEChatPromptOption {
  value: string;
  label: string;
  description?: string;
}

/**
 * HITL chat_prompt event — emitted when the pipeline pauses for user input
 * (intent disambiguation, step confirmation, scratchpad form, ...).
 *
 * Resume path depends on whether `correlation_id` is present:
 *
 * - **`correlation_id` present** — the pause originated from an agent step
 *   (e.g. intent disambiguation). Resume by POSTing
 *   `/api/agent-resume { correlation_id, response: { value } }`; the server
 *   opens a fresh SSE stream that continues the pipeline.
 * - **`correlation_id` absent** — an inline `/chat-stream` gate (scope,
 *   source, exhaustive-confirm, clarification, S4, S5). Resume by
 *   re-POSTing `/chat-stream` with `chat_prompt_context: { original_query,
 *   selected_value, prompt_type }` — the backend parses that on the
 *   next call and continues the paused pipeline.
 *
 * The v1.4.3 CLI treated `correlation_id` as always-present, so inline
 * gates 400'd deterministically and dropped the user's answer.
 */
/**
 * One field of a `type='form'` chat prompt. Mirrors the shape the
 * backend already emits for connector-config / report-parameters
 * gates: text / select, optionally required, with a suggested default.
 */
export interface SSEChatPromptField {
  name: string;
  label: string;
  type: 'text' | 'select';
  required?: boolean;
  default?: string;
  placeholder?: string;
  options?: SSEChatPromptOption[];
}

export interface SSEChatPrompt {
  prompt_id: string;
  type: 'choice' | 'confirm' | 'form';
  title?: string;
  message?: string;
  config?: {
    options?: SSEChatPromptOption[];
    layout?: 'horizontal' | 'vertical';
    fields?: SSEChatPromptField[];
    /**
     * Confirm gates put the body message here (backend
     * `hitl-gates.ts:197-235`). Fall back to top-level `message` when
     * absent — some gate types write only one or the other.
     */
    message?: string;
  };
  /**
   * Server-suggested safe default for unattended runs (`pick-first`).
   * The backend already emits this on every gate — **`options[0]` is
   * the UNSAFE choice on confirm-before-action gates** (default is
   * `skip`, not `approve`). The CLI must honor `default_choice.value`,
   * not hard-code the first option.
   */
  default_choice?: {
    value: string;
    reason?: string;
  };
  /** Time-to-live for the pause, in milliseconds. */
  ttl_ms?: number;
  /** Whether the user can dismiss the gate without answering. */
  dismissible?: boolean;
  /**
   * Only set on agent-step gates (intent-disambiguate). Inline chat gates
   * (scope, source, confirm-exhaustive, S4, S5, clarification) emit no
   * `correlation_id` — the CLI must resume those via `chat_prompt_context`
   * on `/chat-stream` instead.
   */
  correlation_id?: string;
  waiting_for?: string;
  step_id?: string;
}

/**
 * Payload sent to `/chat-stream` when resuming an inline HITL gate
 * that carried no `correlation_id`. Backend parses at
 * `chat-stream.ts:644/738/681-696`. `selected_value` is a string for
 * choice/confirm gates and a `{field: value}` object for form gates.
 */
export interface ChatPromptContext {
  original_query: string;
  selected_value: string | Record<string, string>;
  prompt_type: 'choice' | 'confirm' | 'form';
}

/**
 * Options accepted by `MCPClient.chatStream()` and `MCPClient.resumeAgent()`.
 *
 * Only `onToken` is required — everything else is opt-in for the events the
 * caller cares about. Set callbacks default to no-op when not provided.
 */
export interface ChatStreamOptions {
  conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
  spaceIds?: string[];
  documentsOnly?: boolean;
  language?: 'fr' | 'en';
  confidenceThreshold?: number;
  /**
   * When set, threaded into the `/chat-stream` POST body as
   * `chat_prompt_context` — the backend uses it to continue a paused
   * inline HITL gate on the next call (see `ChatPromptContext`).
   * Only set on resume calls; leave undefined on the initial turn.
   */
  chatPromptContext?: ChatPromptContext;
  /**
   * Top-level analysis-effort toggle sent as `analysis_effort` in the
   * `/chat-stream` body. `'quick'` clamps the pipeline to a focused/fast
   * scope server-side; `'complete'` requests the full exhaustive path.
   *
   * The only current use is to honor a DECLINE of the inline
   * exhaustive-confirm gate: that gate carries no `correlation_id` and
   * its `'cancel'` answer is not consumed on the backend's inline resume
   * path, so the "run a quick search instead" intent has to be signaled
   * through this sibling field. Undefined on every other call.
   */
  analysisEffort?: 'quick' | 'complete';
  onToken: (token: string) => void;
  onMetadata?: (data: SSEMetadata) => void;
  onCitation?: (data: SSECitation) => void;
  onToolCall?: (data: SSEToolCall) => void;
  onDone?: (data: SSEDone) => void;
  onError?: (data: SSEError) => void;
  onChatPrompt?: (data: SSEChatPrompt) => void;
  /**
   * The cleaned final answer arrived — callers MUST replace their
   * streamed draft with `data.final_answer` verbatim. Same field
   * `persist-run.ts` treats as authoritative for stored history.
   */
  onAnswerReplace?: (data: SSEAnswerReplace) => void;
  /** Verifier stamped the current answer as trusted. Usually a no-op. */
  onAnswerVerified?: (data: SSEAnswerVerified) => void;
  /**
   * Verifier verdict — inspect `action` to decide whether to display
   * `issues` alongside the answer (`human_review`) or suppress the
   * draft entirely (`blocked`).
   */
  onVerification?: (data: SSEVerification) => void;
  /**
   * Guardian / policy blocked the answer. Callers MUST NOT persist
   * the streamed draft as the assistant response; render the reason +
   * `fallback_answer` (when present) instead.
   */
  onAnswerBlocked?: (data: SSEAnswerBlocked) => void;
}

/**
 * Payload accepted by POST /api/agent-resume.
 *
 * - `value`: single-answer choice/confirm response (e.g. `"web_search"`, `"approve"`)
 * - `values`: multi-field form response (e.g. `{ theme: "category_a" }`)
 */
export interface AgentResumePayload {
  value?: string;
  values?: Record<string, string>;
}

/**
 * A workspace ("space") as exposed by `GET /api/spaces`.
 *
 * Spaces are the primary unit of content organization on Deposium —
 * documents, embeddings, graphs, and chat history are all scoped per space.
 */
export interface MCPSpace {
  id: string;
  tenant_id: string;
  name: string;
  description?: string;
  created_at: string;
  /** Fields the space catalogue answers today. */
  fileCount?: number;
  userRole?: string;
  ownerName?: string;
  createdAt?: string;
}

/**
 * A document/file as listed by `GET /api/v1/documents/`.
 *
 * Documents can be regular files (PDFs, docs, etc.) or "connector" entries
 * representing live data sources (e.g. web search, Notion, etc. — `doc_type`
 * indicates which).
 */
export interface MCPDocument {
  id: number;
  file_name: string;
  mime_type: string;
  size: number;
  doc_type: string;
  doc_status: string;
  num_pages: number;
  characters_count: number;
  keywords?: string[] | null;
  is_private: boolean;
  space_id?: string | null;
  folder_id?: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Full document detail returned by `GET /api/v1/documents/:id`.
 *
 * Adds storage metadata, search-enablement flags, connector config (when
 * applicable), and the per-call access summary.
 */
export interface MCPDocumentDetail extends MCPDocument {
  search_enabled?: boolean;
  s3_path?: string | null;
  bucket_name?: string | null;
  bucket_path?: string | null;
  file_infos?: Record<string, unknown>;
  _access?: { type: string; can_edit: boolean; can_delete: boolean };
}

/**
 * Pagination envelope returned alongside filtered document lists.
 */
export interface MCPDocumentPagination {
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
}

/** Answer of `POST /api/v2/files/batch-upload`: one result per file, in order. */
export interface BatchUploadResponse {
  batch_id: string;
  status: string;
  /** What the stored files cost. */
  total_cost_cents: number;
  total_size_mb: number;
  /** Pages charged. Older servers do not send it. */
  total_pages?: number;
  files: Array<{
    name: string;
    status: string;
    file_id?: number | string;
    /** Stored by an earlier request with the same key: not charged again. */
    already_uploaded?: boolean;
    error?: string;
    code?: string;
  }>;
  created_at: string;
}

/** Where a file is between its upload and the moment a search finds it. */
export type FileState = 'waiting' | 'indexing' | 'ready' | 'failed';

/** Answer of `POST /api/v2/files/status`. */
export interface FilesStatus {
  files: Array<{
    id: number | string;
    name: string;
    size: number;
    pages: number;
    space_id: string | null;
    state: FileState;
    doc_status: string;
  }>;
  missing_ids: string[];
  /** What became of the uploads whose answer was lost. */
  uploads: Array<{
    upload_key: string;
    state: 'stored' | 'in_progress' | 'unknown';
    file_id?: number | string;
  }>;
  automatic_indexing: boolean;
}

/** Price of an upload, asked before sending it. */
export interface UploadEstimate {
  pages: number;
  cost_cents: number;
  cost_per_page_cents: number;
  /** `null` when the credits belong to a team owner. */
  balance_cents: number | null;
}

/**
 * An API key as listed by `GET /api/api-keys`.
 *
 * The actual secret is never returned by the list endpoint — only the
 * prefix (first chars), name, and metadata. The full secret is only
 * returned once at creation time (`POST /api/api-keys`).
 */
export interface MCPApiKey {
  id: string;
  name: string;
  prefix?: string;
  scopes?: string[];
  rate_limit_tier?: string;
  created_at: string;
  last_used_at?: string | null;
  expires_at?: string | null;
}

/**
 * Response from `POST /api/api-keys` — includes the full secret which is
 * only returned once. Save it immediately; subsequent reads only return
 * the prefix.
 */
export interface MCPApiKeyCreated extends MCPApiKey {
  /** Full secret — shown ONCE at creation time. Save it. */
  secret?: string;
  key?: string;
}

/**
 * Usage stats for an API key, from `GET /api/api-keys/:id/usage`.
 *
 * The exact shape is server-version-dependent; we expose it as a plain
 * record so callers can inspect whatever the server returns.
 */
export type MCPApiKeyUsage = Record<string, unknown>;

/**
 * Configuration options for MCPClient
 */
export interface MCPClientOptions {
  /** Request timeout in milliseconds (default: 300000 = 5 minutes) */
  timeout?: number;
  /** Maximum retry attempts for transient errors (default: 3) */
  maxRetries?: number;
  /** Base delay in ms for exponential backoff (default: 1000) */
  retryBaseDelay?: number;
}
