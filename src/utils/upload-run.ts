/**
 * Send any number of files, batch after batch, and get through cuts.
 *
 * A batch without an answer is never sent again blindly: the server may have
 * stored some of its files. The documents of the account say which ones, and
 * only the others leave again.
 *
 * Batches go one after the other on purpose: the server numbers the storage
 * folders of an account in order, and two requests at once can collide.
 *
 * @module utils/upload-run
 */
import type { MCPClient } from '../client/mcp-client';
import type { BatchUploadResponse, MCPDocument } from '../client/types';
import { MCPAuthError } from '../client/auth-error';
import { BatchUploadError } from '../client/upload-error';
import { getErrorMessage, hasErrorCauseWithCode } from './errors';
import { tr } from './i18n';
import { fileKey, type PreparedFile } from './upload-files';
import type { UploadJournal } from './upload-journal';

export const FILES_PER_BATCH = 10;
/** The request grows by a third in base64 and must stay far under proxy limits. */
const BYTES_PER_BATCH = 30 * 1024 * 1024;
const PAGE_SIZE = 100;
/** Waits between two attempts of the same batch. */
const RETRY_DELAYS = [2_000, 5_000, 15_000, 30_000, 60_000, 120_000, 180_000];
/** Time between two looks at what the server kept of a request that was cut. */
const SETTLE_DELAY = 15_000;
/**
 * The server can still be storing the files of that request, one after the
 * other. It is over after two minutes without a new one: a file takes seconds.
 */
const QUIET_CHECKS = 8;
/** Files refused in a row before giving up: the problem is not the files. */
const MAX_REFUSED_IN_A_ROW = 20;

type UploadClient = Pick<MCPClient, 'uploadBatch' | 'listDocuments' | 'estimateUpload'>;

export interface SentFile {
  file: PreparedFile;
  id: string;
}

export interface UploadProgress {
  sent: number;
  failed: number;
  total: number;
  costCents: number;
  /** Set while waiting after a cut. */
  waitingMs?: number;
}

export interface UploadOutcome {
  sent: SentFile[];
  failed: Array<{ file: PreparedFile; error: string; code?: string }>;
  notSent: PreparedFile[];
  /** Why the upload ended before the last file. */
  stopped?: { reason: 'credits' | 'budget' | 'connection' | 'refused' | 'errors'; message: string };
  costCents: number;
  pages: number;
}

export interface UploadRunOptions {
  client: UploadClient;
  journal: UploadJournal;
  spaceId?: string;
  folderId?: string;
  maxCostCents?: number;
  onProgress?: (progress: UploadProgress) => void;
  sleep?: (ms: number) => Promise<void>;
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The caller's own uploads, newest first, one page at a time. */
async function* ownDocuments(client: UploadClient): AsyncGenerator<MCPDocument> {
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { items, pagination } = await client.listDocuments({ limit: PAGE_SIZE, offset });
    yield* items;
    if (!items.length || !(pagination?.has_more ?? items.length === PAGE_SIZE)) return;
  }
}

/** Among files recorded as sent, those whose document still exists. */
export async function stillOnServer(
  files: PreparedFile[],
  { client, journal }: Pick<UploadRunOptions, 'client' | 'journal'>
): Promise<SentFile[]> {
  const wanted = new Map<string, PreparedFile>();
  for (const file of files) {
    const id = journal.sent.get(file.key);
    if (id) wanted.set(id, file);
  }
  const found: SentFile[] = [];
  if (!wanted.size) return found;
  for await (const document of ownDocuments(client)) {
    const id = String(document.id);
    const file = wanted.get(id);
    if (file && wanted.delete(id)) found.push({ file, id });
    if (!wanted.size) break;
  }
  return found;
}

/** Files of a cut request that the server stored all the same. */
async function findStored(
  files: PreparedFile[],
  { client, journal, spaceId, folderId }: UploadRunOptions
): Promise<SentFile[]> {
  const starts = files.map((file) => journal.unconfirmed.get(file.key)?.since);
  const oldest = starts.some((since) => !since)
    ? 0
    : Math.min(...starts.map((since) => Date.parse(since ?? '')));
  const known = new Set(journal.sent.values());
  const waiting = [...files];
  const stored: SentFile[] = [];
  for await (const document of ownDocuments(client)) {
    if (!waiting.length || Date.parse(document.created_at) <= oldest) break;
    const id = String(document.id);
    const since = (file: PreparedFile): number =>
      Date.parse(journal.unconfirmed.get(file.key)?.since ?? '') || 0;
    const index = waiting.findIndex(
      (file) =>
        !known.has(id) &&
        document.file_name === file.name &&
        document.size === file.size &&
        (document.space_id ?? undefined) === spaceId &&
        (!folderId || document.folder_id === folderId) &&
        Date.parse(document.created_at) > since(file)
    );
    if (index >= 0) stored.push({ file: waiting.splice(index, 1)[0], id });
  }
  return stored;
}

/**
 * Settle the files that left without an answer: confirm those the server has,
 * and return them. The others can leave again. `ended` says that the request
 * is too old to be still running on the server.
 */
export async function settleUnconfirmed(
  files: PreparedFile[],
  options: UploadRunOptions,
  ended = false
): Promise<SentFile[]> {
  const { journal, sleep = pause } = options;
  const left = files.filter((file) => journal.unconfirmed.has(file.key));
  if (!left.length) return [];

  let stored = await findStored(left, options);
  let quiet = ended ? QUIET_CHECKS : 0;
  while (stored.length < left.length && quiet < QUIET_CHECKS) {
    await sleep(SETTLE_DELAY);
    const again = await findStored(left, options);
    quiet = again.length === stored.length ? quiet + 1 : 0;
    stored = again;
  }
  const found = new Set(stored.map(({ file }) => file.key));
  journal.confirm(stored.map(({ file, id }) => ({ key: file.key, id })));
  journal.release(left.filter((file) => !found.has(file.key)));
  return stored;
}

function nextBatch(queue: PreparedFile[], limit: number): PreparedFile[] {
  let bytes = 0;
  let count = 0;
  const looks = new Set<string>();
  while (count < Math.min(queue.length, limit)) {
    const { size, name } = queue[count];
    bytes += size;
    if (count && bytes > BYTES_PER_BATCH) break;
    // After a cut, a stored file is recognized by its name and size: two files
    // that look the same never leave in the same request.
    const look = `${size}/${name}`;
    if (looks.has(look)) break;
    looks.add(look);
    count++;
  }
  return queue.splice(0, count);
}

type Verdict = 'stop' | 'split' | 'wait' | 'check';

/** What an error says about the files of the request. */
function verdictOf(error: unknown): Verdict {
  if (error instanceof MCPAuthError) return 'stop';
  if (error instanceof BatchUploadError) {
    // 400 and 413 can come from one file: send them one by one to find it.
    if (error.status === 400 || error.status === 413) return 'split';
    // Neither of them stored anything.
    if (error.status === 429 || error.code === 'BALANCE_UNAVAILABLE') return 'wait';
    return error.status >= 500 ? 'check' : 'stop';
  }
  // Never reached the server.
  const unreachable = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'];
  if (
    unreachable.some((code) => hasErrorCauseWithCode(error, code)) ||
    /^Cannot connect to Deposium API/.test(getErrorMessage(error))
  )
    return 'wait';
  // fetch reports a network failure as a TypeError; an answer cut short or
  // replaced by a proxy page is not valid JSON.
  return error instanceof TypeError || error instanceof SyntaxError ? 'check' : 'stop';
}

function stopReason(error: unknown): NonNullable<UploadOutcome['stopped']>['reason'] {
  if (!(error instanceof BatchUploadError)) return 'refused';
  if (error.code === 'MAX_COST_REACHED') return 'budget';
  return error.status === 402 ? 'credits' : 'refused';
}

class UploadRun {
  readonly outcome: UploadOutcome = { sent: [], failed: [], notSent: [], costCents: 0, pages: 0 };
  private readonly queue: PreparedFile[];
  private readonly total: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private since: string | undefined;
  /** Files still to send one by one, to find the one the server refuses. */
  private oneByOne = 0;
  private refusedInARow = 0;

  constructor(
    files: PreparedFile[],
    private readonly options: UploadRunOptions
  ) {
    this.queue = [...files];
    this.total = files.length;
    this.sleep = options.sleep ?? pause;
  }

  async run(): Promise<UploadOutcome> {
    const { items } = await this.options.client.listDocuments({ limit: 1 });
    this.since = items[0]?.created_at;
    while (this.queue.length && !this.outcome.stopped) {
      const { maxCostCents } = this.options;
      if (maxCostCents !== undefined && this.outcome.costCents >= maxCostCents) {
        this.stop([], 'budget', '');
        break;
      }
      const batch = nextBatch(this.queue, this.oneByOne ? 1 : FILES_PER_BATCH);
      if (this.oneByOne) this.oneByOne--;
      const ready = await this.unchanged(batch);
      if (ready.length) await this.sendBatch(ready);
      this.report();
    }
    this.outcome.notSent.push(...this.queue);
    return this.outcome;
  }

  /** An upload can last hours: leave out what was edited or removed meanwhile. */
  private async unchanged(files: PreparedFile[]): Promise<PreparedFile[]> {
    const ready: PreparedFile[] = [];
    for (const file of files) {
      const key = await fileKey(file).catch(() => undefined);
      if (key === file.key) ready.push(file);
      else this.outcome.failed.push({ file, error: tr('changed or removed during the upload') });
    }
    return ready;
  }

  private report(waitingMs?: number): void {
    const { sent, failed, costCents } = this.outcome;
    this.options.onProgress?.({
      sent: sent.length,
      failed: failed.length,
      total: this.total,
      costCents,
      waitingMs,
    });
  }

  private stop(
    files: PreparedFile[],
    reason: NonNullable<UploadOutcome['stopped']>['reason'],
    message: string
  ): void {
    this.outcome.notSent.push(...files);
    this.outcome.stopped = { reason, message };
  }

  private async sendBatch(batch: PreparedFile[]): Promise<void> {
    const { journal } = this.options;
    let left = batch;
    for (let attempt = 0; ; attempt++) {
      let sending = false;
      try {
        // After a cut, first find out what the server kept.
        const stored = await settleUnconfirmed(left, this.options);
        this.outcome.sent.push(...stored);
        const done = new Set(stored.map(({ file }) => file.key));
        left = left.filter((file) => !done.has(file.key));
        await this.countRecovered(stored);
        if (this.outcome.stopped) this.outcome.notSent.push(...left);
        if (!left.length || this.outcome.stopped) return;

        journal.sending(left, this.since);
        sending = true;
        return this.accept(left, await this.post(left));
      } catch (error) {
        const verdict = sending || error instanceof MCPAuthError ? verdictOf(error) : 'check';
        // Only a request that left can tell that the server has none of its files.
        if (sending && verdict !== 'check') journal.release(left);
        if (verdict === 'stop') return this.stop(left, stopReason(error), getErrorMessage(error));
        if (verdict === 'split') return this.split(left, error);
        if (attempt === RETRY_DELAYS.length)
          return this.stop(left, 'connection', getErrorMessage(error));
        await this.waitBefore(attempt, error);
      }
    }
  }

  /**
   * The answer that gave the price of these files was lost, and they were
   * charged: ask their price again, so that `maxCostCents` still holds.
   */
  private async countRecovered(stored: SentFile[]): Promise<void> {
    if (!stored.length) return;
    const { client, spaceId, folderId, maxCostCents } = this.options;
    const files = stored.map(({ file }) => file);
    const price = await client.estimateUpload(files, { spaceId, folderId }).catch(() => undefined);
    this.outcome.costCents += price?.cost_cents ?? 0;
    this.outcome.pages += price?.pages ?? 0;
    if (maxCostCents === undefined) return;
    if (!price || this.outcome.costCents >= maxCostCents) this.stop([], 'budget', '');
  }

  private post(files: PreparedFile[]): Promise<BatchUploadResponse> {
    const { client, spaceId, folderId, maxCostCents } = this.options;
    return client.uploadBatch(files, {
      spaceId,
      folderId,
      maxCostCents: maxCostCents === undefined ? undefined : maxCostCents - this.outcome.costCents,
    });
  }

  private async waitBefore(attempt: number, error: unknown): Promise<void> {
    const asked = error instanceof BatchUploadError ? (error.retryAfter ?? 0) * 1000 : 0;
    const delay = Math.min(Math.max(RETRY_DELAYS[attempt], asked), 15 * 60_000);
    this.report(delay);
    await this.sleep(delay);
  }

  /** One bad file must not hold back the nine others. */
  private split(files: PreparedFile[], error: unknown): void {
    if (files.length > 1) {
      this.queue.unshift(...files);
      this.oneByOne = files.length;
      return;
    }
    const code = error instanceof BatchUploadError ? error.code : undefined;
    this.outcome.failed.push({ file: files[0], error: getErrorMessage(error), code });
    this.countRefused(1);
  }

  private countRefused(files: number): void {
    this.refusedInARow += files;
    if (this.refusedInARow >= MAX_REFUSED_IN_A_ROW && this.queue.length)
      this.stop([], 'errors', this.outcome.failed[this.outcome.failed.length - 1].error);
  }

  private accept(files: PreparedFile[], answer: BatchUploadResponse): void {
    if (answer.files?.length !== files.length) {
      return this.stop(files, 'errors', tr('The server did not answer for each file.'));
    }
    const { journal } = this.options;
    const sent: SentFile[] = [];
    answer.files.forEach((result, index) => {
      const file = files[index];
      if (['uploaded', 'completed'].includes(result.status) && result.file_id !== undefined)
        sent.push({ file, id: String(result.file_id) });
      else {
        journal.release([file]);
        const error = result.error ?? result.status;
        this.outcome.failed.push({ file, error, code: result.code });
      }
    });
    journal.confirm(sent.map(({ file, id }) => ({ key: file.key, id })));
    this.outcome.sent.push(...sent);
    this.outcome.costCents += answer.total_cost_cents ?? 0;
    this.outcome.pages += answer.total_pages ?? 0;
    if (sent.length) this.refusedInARow = 0;
    else this.countRefused(files.length);
  }
}

/** Send files that are neither recorded as sent nor waiting for a check. */
export function runUpload(
  files: PreparedFile[],
  options: UploadRunOptions
): Promise<UploadOutcome> {
  return new UploadRun(files, options).run();
}
