import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

type Upload = {
  files: Array<{
    name: string;
    size: number;
    page_count?: number;
    content_base64?: string;
    upload_key?: string;
  }>;
  options: { space_id?: string; dry_run?: boolean; max_cost_cents?: number };
};
type Reply = { status: number; body: unknown; headers?: Record<string, string> };

/** A Deposium server reduced to what an upload needs, that can fail on demand. */
export class UploadServer {
  readonly documents: Array<Record<string, unknown>> = [];
  readonly uploads: Upload[] = [];
  /** Replies used instead of storing, in order. */
  readonly replies: Reply[] = [];
  /** Store this many files of the next upload, then cut the connection. */
  cutAfter: number | undefined;
  refusedName: string | undefined;
  balance = 100_000;
  estimates = true;
  /** A server that knows upload keys and `POST /api/v2/files/status`. */
  knowsKeys = false;
  /** After a cut, store the rest of the request once it was asked about this many times. */
  storesLater: number | undefined;
  /** State given to each file, by ID; `ready` otherwise. */
  readonly states = new Map<string, string>();
  automaticIndexing = true;
  statusRequests = 0;
  /** Called before each answer on the state of files. */
  onStatus: (() => void) | undefined;
  private late: Upload | undefined;
  private clock = Date.parse('2026-01-01T00:00:00Z');
  private server: Server | undefined;

  async start(): Promise<string> {
    this.server = createServer((req, res) => {
      void this.answer(req).then((reply) => {
        if (!reply) return req.socket.destroy();
        res.writeHead(reply.status, { 'Content-Type': 'application/json', ...reply.headers });
        res.end(JSON.stringify(reply.body));
      });
    });
    await new Promise<void>((resolve) => this.server?.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise((resolve) => this.server?.close(resolve));
  }

  names(): string[] {
    return this.documents.map((document) => String(document.file_name)).sort();
  }

  private async answer(req: IncomingMessage): Promise<Reply | undefined> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'GET') return this.list(url);
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Upload;
    if (url.pathname === '/api/v2/files/status') return this.status(body);
    return this.upload(body);
  }

  private list(url: URL): Reply {
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const limit = Number(url.searchParams.get('limit') ?? 50);
    const newestFirst = [...this.documents].reverse();
    const items = newestFirst.slice(offset, offset + limit);
    const has_more = newestFirst.length > offset + limit;
    return {
      status: 200,
      body: {
        ok: true,
        data: { items, pagination: { total: newestFirst.length, limit, offset, has_more } },
      },
    };
  }

  private status(query: { ids?: string[]; upload_keys?: string[] }): Reply {
    if (!this.knowsKeys) return { status: 404, body: { error: 'Not found' } };
    this.statusRequests++;
    this.onStatus?.();
    if (this.late && this.storesLater !== undefined && this.storesLater-- <= 0) {
      this.late.files.forEach((file) => this.store(file, this.late?.options.space_id));
      this.late = undefined;
    }
    const uploads = (query.upload_keys ?? []).map((key) => {
      const document = this.documents.find(({ upload_key }) => upload_key === key);
      if (document) return { upload_key: key, state: 'stored', file_id: document.id };
      const busy = this.late?.files.some(({ upload_key }) => upload_key === key);
      return { upload_key: key, state: busy ? 'in_progress' : 'unknown' };
    });
    const ids = query.ids ?? [];
    const files = this.documents
      .filter(({ id }) => ids.includes(String(id)))
      .map((document) => ({
        id: document.id,
        name: document.file_name,
        size: document.size,
        pages: 1,
        space_id: document.space_id,
        state: this.states.get(String(document.id)) ?? 'ready',
        doc_status: this.states.has(String(document.id)) ? 'pre_processing_done' : 'completed',
      }));
    const found = files.map(({ id }) => String(id));
    const missing_ids = ids.filter((id) => !found.includes(id));
    return {
      status: 200,
      body: { files, missing_ids, uploads, automatic_indexing: this.automaticIndexing },
    };
  }

  private store(file: Upload['files'][number], spaceId: string | undefined): number {
    const id = this.documents.length + 1;
    this.documents.push({
      id,
      file_name: file.name,
      size: file.size,
      space_id: spaceId ?? null,
      folder_id: null,
      doc_status: 'upload_init',
      upload_key: this.knowsKeys ? file.upload_key : undefined,
      created_at: new Date((this.clock += 1000)).toISOString(),
    });
    this.balance -= 12;
    return id;
  }

  private upload(request: Upload): Reply | undefined {
    const pages = request.files.reduce((sum, file) => sum + (file.page_count ?? 1), 0);
    if (request.options.dry_run) {
      if (!this.estimates) return { status: 400, body: { error: 'Validation failed' } };
      return {
        status: 200,
        body: {
          estimate: {
            pages,
            cost_cents: pages * 12,
            cost_per_page_cents: 12,
            balance_cents: this.balance,
          },
        },
      };
    }
    this.uploads.push(request);
    const reply = this.replies.shift();
    if (reply) return reply;
    if (request.files.some((file) => file.name === this.refusedName))
      return { status: 400, body: { error: 'Validation failed', details: ['bad file'] } };
    if (pages * 12 > (request.options.max_cost_cents ?? Infinity))
      return { status: 402, body: { error: 'Limit reached', code: 'MAX_COST_REACHED' } };
    if (pages * 12 > this.balance) return { status: 402, body: { error: 'Insufficient credits' } };

    const cut = this.cutAfter;
    this.cutAfter = undefined;
    let charged = 0;
    const files = request.files.slice(0, cut).map((file) => {
      const kept =
        this.knowsKeys && file.upload_key
          ? this.documents.find(({ upload_key }) => upload_key === file.upload_key)
          : undefined;
      if (kept)
        return { name: file.name, status: 'uploaded', file_id: kept.id, already_uploaded: true };
      charged += (file.page_count ?? 1) * 12;
      const file_id = this.store(file, request.options.space_id);
      return { name: file.name, status: 'uploaded', file_id };
    });
    if (cut !== undefined && this.storesLater !== undefined)
      this.late = { files: request.files.slice(cut), options: request.options };
    if (cut !== undefined) return undefined;
    return {
      status: 200,
      body: { batch_id: 'b', status: 'completed', total_cost_cents: charged, files },
    };
  }
}
