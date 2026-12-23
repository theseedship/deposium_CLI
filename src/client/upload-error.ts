/**
 * The server refused a whole upload request.
 *
 * @module client/upload-error
 */
export class BatchUploadError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** Stable code of the refusal, when the server names one. */
    readonly code?: string,
    /** Seconds the server asks to wait before another request. */
    readonly retryAfter?: number
  ) {
    super(message);
    this.name = 'BatchUploadError';
  }
}

/** The useful sentence of an error body: its message, its error, then its details. */
function describeBody(body: unknown, text: string): { message: string; code?: string } {
  if (!body || typeof body !== 'object') return { message: text };
  const { error, message, details, code } = body as Record<string, unknown>;
  const parts = [message ?? error, ...(Array.isArray(details) ? details : [])];
  return {
    message: parts.filter((part) => typeof part === 'string').join(' ') || text,
    code: typeof code === 'string' ? code : undefined,
  };
}

/** Read a refused response into an error that says what to do with it. */
export async function readUploadError(response: Response): Promise<BatchUploadError> {
  const text = await response.text().catch(() => '');
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    // An HTML page from a proxy says nothing useful.
    body = undefined;
  }
  const plain = text.trimStart().startsWith('<') ? '' : text.slice(0, 500);
  const { message, code } = describeBody(body, plain);
  const wait = Number(response.headers.get('retry-after'));
  return new BatchUploadError(
    `Batch upload failed (${response.status}): ${message || response.statusText}`,
    response.status,
    code,
    Number.isFinite(wait) && wait > 0 ? wait : undefined
  );
}
