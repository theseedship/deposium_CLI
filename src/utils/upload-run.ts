/**
 * Send any number of files, batch after batch, and get through cuts.
 *
 * A batch without an answer is never sent again blindly: the server may have
 * stored some of its files. Each file leaves with a key: the server says which
 * keys it has, and never stores the same key twice. With an older server, the
 * documents of the account say which files it kept.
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
import { JournalError, type UploadJournal } from './upload-journal';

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

/** The server remembers a key for thirty days: ask earlier, never later. */
const KEY_REMEMBERED_MS = 29 * 24 * 3_600_000;
/** Keys asked in one request. */
const KEYS_PER_REQUEST = 100;
/** Time between two questions about a file the server is still storing. */
const IN_PROGRESS_DELAY = 5_000;
/** Then stop waiting: storing ten files never takes a quarter of an hour. */
const IN_PROGRESS_CHECKS = (15 * 60_000) / IN_PROGRESS_DELAY;

type UploadClient = Pick<
  MCPClient,
  'uploadBatch' | 'listDocuments' | 'estimateUpload' | 'filesStatus'
>;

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

/** The server has not finished an earlier request: sending more would not help. */
class StillStoringError extends Error {
  /** `stored`: the files of the same request that it has finished with. */
  constructor(readonly stored: SentFile[]) {
    super(tr('The server is still storing these files.'));
  }
}

/**
 * Ask the server about the keys of these files, and wait for those it is still
 * storing. `undefined` when it cannot say: an older server, or files that left
 * without a key or too long ago.
 */
async function askByKey(
  files: PreparedFile[],
  { client, journal, sleep = pause }: UploadRunOptions
): Promise<SentFile[] | undefined> {
  const waiting = new Map<string, PreparedFile>();
  for (const file of files) {
    const left = journal.unconfirmed.get(file.key);
    if (!left?.uploadKey || Date.now() - left.at > KEY_REMEMBERED_MS) return undefined;
    waiting.set(left.uploadKey, file);
  }
  const stored: SentFile[] = [];
  for (let checks = 1; ; checks++) {
    let inProgress = false;
    const keys = [...waiting.keys()];
    for (let start = 0; start < keys.length; start += KEYS_PER_REQUEST) {
      const answer = await client.filesStatus({
        uploadKeys: keys.slice(start, start + KEYS_PER_REQUEST),
      });
      if (!answer) return undefined;
      for (const { upload_key: key, state, file_id: id } of answer.uploads) {
        const file = waiting.get(key);
        if (state === 'in_progress') inProgress = true;
        else if (waiting.delete(key) && file && state === 'stored' && id !== undefined)
          stored.push({ file, id: String(id) });
      }
    }
    if (!inProgress) return stored;
    if (checks > IN_PROGRESS_CHECKS) {
      journal.confirm(stored.map(({ file, id }) => ({ key: file.key, id })));
      throw new StillStoringError(stored);
    }
    await sleep(IN_PROGRESS_DELAY);
  }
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

  const known = await askByKey(left, options);
  if (known) {
    // The others keep their key: should the lost request still arrive, the
    // server would store only one of the two.
    journal.confirm(known.map(({ file, id }) => ({ key: file.key, id })));
    return known;
  }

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
    const nothingStored = ['BALANCE_UNAVAILABLE', 'UPLOAD_CHECK_UNAVAILABLE'];
    if (error.status === 429 || nothingStored.includes(error.code ?? '')) return 'wait';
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
        left = await this.withoutStored(left);
        // The wait may have been long enough to edit or remove one.
        if (attempt) left = await this.unchanged(left);
        if (!left.length) return;

        journal.sending(left, this.since);
        sending = true;
        const answer = await this.post(left);
        sending = false;
        left = await this.accept(left, answer);
        if (this.outcome.stopped) this.outcome.notSent.push(...left);
        if (!left.length || this.outcome.stopped) return;
        // An earlier request is still storing them: ask again a little later.
        if (attempt === RETRY_DELAYS.length)
          return this.stop(left, 'connection', tr('The server is still storing these files.'));
        await this.waitBefore(attempt, undefined);
      } catch (error) {
        if (error instanceof JournalError) return this.stop(left, 'errors', getErrorMessage(error));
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

  /** The files left to send, without those the server kept before a cut. */
  private async withoutStored(files: PreparedFile[]): Promise<PreparedFile[]> {
    let busy: StillStoringError | undefined;
    const stored = await settleUnconfirmed(files, this.options).catch((error: unknown) => {
      if (!(error instanceof StillStoringError)) throw error;
      busy = error;
      return error.stored;
    });
    this.outcome.sent.push(...stored);
    const done = new Set(stored.map(({ file }) => file.key));
    const left = files.filter((file) => !done.has(file.key));
    await this.countRecovered(stored);
    if (this.outcome.stopped) this.outcome.notSent.push(...left);
    else if (busy) this.stop(left, 'connection', busy.message);
    else return left;
    return [];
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
    const named = files.map((file) => ({
      ...file,
      uploadKey: this.options.journal.unconfirmed.get(file.key)?.uploadKey,
    }));
    return client.uploadBatch(named, {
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

  /** Record the answer. Returns the files an earlier request is still storing. */
  private async accept(
    files: PreparedFile[],
    answer: BatchUploadResponse
  ): Promise<PreparedFile[]> {
    if (answer.files?.length !== files.length) {
      this.stop(files, 'errors', tr('The server did not answer for each file.'));
      return [];
    }
    const { journal } = this.options;
    const sent: SentFile[] = [];
    const recovered: SentFile[] = [];
    const busy: PreparedFile[] = [];
    answer.files.forEach((result, index) => {
      const file = files[index];
      if (['uploaded', 'completed'].includes(result.status) && result.file_id !== undefined)
        (result.already_uploaded ? recovered : sent).push({ file, id: String(result.file_id) });
      else if (result.code === 'UPLOAD_IN_PROGRESS') busy.push(file);
      else {
        journal.release([file]);
        const error = result.error ?? result.status;
        this.outcome.failed.push({ file, error, code: result.code });
      }
    });
    const stored = [...sent, ...recovered];
    journal.confirm(stored.map(({ file, id }) => ({ key: file.key, id })));
    this.outcome.sent.push(...stored);
    this.outcome.costCents += answer.total_cost_cents ?? 0;
    this.outcome.pages += answer.total_pages ?? 0;
    if (stored.length || busy.length) this.refusedInARow = 0;
    else this.countRefused(files.length);
    await this.countRecovered(recovered);
    return busy;
  }
}

/** Send files that are neither recorded as sent nor waiting for a check. */
export function runUpload(
  files: PreparedFile[],
  options: UploadRunOptions
): Promise<UploadOutcome> {
  return new UploadRun(files, options).run();
}
