/**
 * What was already sent to one destination, kept on this computer so that the
 * same command continues an interrupted upload instead of starting again.
 *
 * One file per destination, one line per event, written before a batch leaves
 * and after its answer. A line cut by a crash is ignored.
 *
 * @module utils/upload-journal
 */
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { getConfigPath } from './config';
import { tr } from './i18n';
import type { PreparedFile } from './upload-files';

export interface UploadDestination {
  server: string;
  spaceId?: string;
  folderId?: string;
}

/** A file that left without an answer: the server may or may not have it. */
export interface UnconfirmedFile {
  /** Date the server gave to the newest document before this upload. */
  since?: string;
  /** Local time the batch left. */
  at: number;
  /** Name given to this upload: sent again with it, the file is not stored twice. */
  uploadKey?: string;
}

type JournalLine =
  | { state: 'sending'; key: string; since?: string; at: number; uploadKey?: string }
  | { state: 'sent'; key: string; id: string }
  | { state: 'not_sent'; key: string };

export function uploadFolder(): string {
  const folder = path.join(path.dirname(getConfigPath()), 'uploads');
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}

function parseLine(line: string): JournalLine | undefined {
  try {
    const value = JSON.parse(line) as JournalLine;
    return typeof value.key === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

export class UploadJournal {
  /** Fingerprint → document ID. */
  readonly sent = new Map<string, string>();
  readonly unconfirmed = new Map<string, UnconfirmedFile>();
  /**
   * Fingerprint → upload key, until the server confirms the file. A refusal keeps
   * the key: an earlier request without an answer may still arrive, and the
   * server stores only one file under the same key.
   */
  private readonly uploadKeys = new Map<string, string>();

  private constructor(private readonly file: string) {}

  static open(destination: UploadDestination): UploadJournal {
    const id = createHash('sha256')
      .update(
        JSON.stringify([destination.server, destination.spaceId ?? '', destination.folderId ?? ''])
      )
      .digest('hex')
      .slice(0, 32);
    const journal = new UploadJournal(path.join(uploadFolder(), `${id}.jsonl`));
    const text = fs.existsSync(journal.file) ? fs.readFileSync(journal.file, 'utf8') : '';
    for (const line of text.split('\n').map(parseLine)) if (line) journal.apply(line);
    // Close a line cut by a crash, so that the next one is readable.
    if (text && !text.endsWith('\n')) fs.appendFileSync(journal.file, '\n');
    return journal;
  }

  sending(files: PreparedFile[], since: string | undefined): void {
    const at = Date.now();
    this.write(
      files.map(({ key }) => {
        const uploadKey = this.uploadKeys.get(key) ?? randomUUID();
        return { state: 'sending', key, since, at, uploadKey };
      })
    );
  }

  confirm(entries: Array<{ key: string; id: string }>): void {
    this.write(entries.map(({ key, id }) => ({ state: 'sent', key, id })));
  }

  /** The server does not have these files: nothing to look for next time. */
  release(files: Array<{ key: string }>): void {
    this.write(files.map(({ key }) => ({ state: 'not_sent', key })));
  }

  private apply(line: JournalLine): void {
    this.unconfirmed.delete(line.key);
    if (line.state === 'sending') {
      this.unconfirmed.set(line.key, { since: line.since, at: line.at, uploadKey: line.uploadKey });
      if (line.uploadKey) this.uploadKeys.set(line.key, line.uploadKey);
    } else if (line.state === 'sent') {
      this.sent.set(line.key, line.id);
      this.uploadKeys.delete(line.key);
    }
  }

  private write(lines: JournalLine[]): void {
    if (!lines.length) return;
    const handle = fs.openSync(this.file, 'a', 0o600);
    try {
      fs.writeSync(handle, lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
      fs.fsyncSync(handle);
    } finally {
      fs.closeSync(handle);
    }
    for (const line of lines) this.apply(line);
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Whether the lock was left by a killed process. */
function isLeftOver(file: string): boolean {
  const found = fs.statSync(file, { throwIfNoEntry: false });
  if (!found) return false;
  const pid = Number(fs.readFileSync(file, 'utf8'));
  // Empty: another process has just created it and is about to write its number.
  return pid > 0 ? !isRunning(pid) : Date.now() - found.mtimeMs > 10_000;
}

/**
 * Remove a lock left by a killed process. Only one process at a time may do it:
 * another one could remove the new lock of the first.
 */
function clearLeftOver(file: string): void {
  const guard = `${file}.clearing`;
  const since = fs.statSync(guard, { throwIfNoEntry: false })?.mtimeMs;
  if (since && Date.now() - since > 60_000) fs.rmSync(guard, { force: true });
  try {
    fs.writeFileSync(guard, '', { flag: 'wx', mode: 0o600 });
  } catch {
    return;
  }
  try {
    if (isLeftOver(file)) fs.rmSync(file, { force: true });
  } finally {
    fs.rmSync(guard, { force: true });
  }
}

/**
 * One upload at a time on this computer: two would send the same files twice.
 * Returns the function that gives the place back.
 */
export function lockUploads(): () => void {
  const file = path.join(uploadFolder(), 'lock');
  for (let attempt = 0; ; attempt++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx', mode: 0o600 });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (attempt || !isLeftOver(file)) {
        const pid = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') || '?' : '?';
        throw new Error(
          tr(
            'Another upload is running on this computer (process {0}). Wait for it to end. If there is none, delete {1}.',
            pid,
            file
          ),
          { cause: error }
        );
      }
      clearLeftOver(file);
    }
  }
  const release = (): void => fs.rmSync(file, { force: true });
  process.once('exit', release);
  return () => {
    process.off('exit', release);
    release();
  };
}
