import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

type Upload = {
  files: Array<{ name: string; size: number; page_count?: number; content_base64?: string }>;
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
    return this.upload(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Upload);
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
    const files = request.files.slice(0, cut).map((file) => {
      const id = this.documents.length + 1;
      this.documents.push({
        id,
        file_name: file.name,
        size: file.size,
        space_id: request.options.space_id ?? null,
        folder_id: null,
        doc_status: 'upload_init',
        created_at: new Date((this.clock += 1000)).toISOString(),
      });
      return { name: file.name, status: 'uploaded', file_id: id };
    });
    this.balance -= files.length * 12;
    if (cut !== undefined) return undefined;
    return {
      status: 200,
      body: { batch_id: 'b', status: 'completed', total_cost_cents: pages * 12, files },
    };
  }
}
