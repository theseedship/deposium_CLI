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

/** The same server, however its address is written. */
function sameServer(server: string): string {
  try {
    const { origin, pathname } = new URL(server);
    return origin + pathname.replace(/\/+$/, '');
  } catch {
    return server;
  }
}

/**
 * The journal of a destination, then the ones of former versions: they gave another
 * journal to an address that ends with `/` and to an ID in capitals. Forgetting them
 * would send, and charge, the same files again.
 */
function journalNames({ server, spaceId = '', folderId = '' }: UploadDestination): string[] {
  const address = sameServer(server);
  const name = (...parts: string[]): string =>
    `${createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)}.jsonl`;
  const names = [address, `${address}/`, server].flatMap((url) =>
    [spaceId.toLowerCase(), spaceId.toUpperCase(), spaceId].map((id) => name(url, id, folderId))
  );
  return [...new Set(names)];
}

/** The list of sent files cannot be written: a full disk, or a folder without permission. */
export class JournalError extends Error {}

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

  /** The last line of the file has no end. */
  private cutLine = false;

  private constructor(private readonly file: string) {}

  static open(destination: UploadDestination): UploadJournal {
    const [current, ...former] = journalNames(destination).map((name) =>
      path.join(uploadFolder(), name)
    );
    const journal = new UploadJournal(current);
    // The current one last: it knows what became of the files the former ones left open.
    for (const file of [...former, current]) {
      const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      for (const line of text.split('\n').map(parseLine)) if (line) journal.apply(line);
      // A line cut by a crash must be closed, so that the next one is readable.
      if (file === current) journal.cutLine = Boolean(text) && !text.endsWith('\n');
    }
    return journal;
  }

  /** Written before anything leaves. Throws a `JournalError` when it cannot be. */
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
    this.note(entries.map(({ key, id }) => ({ state: 'sent', key, id })));
  }

  /** The server does not have these files: nothing to look for next time. */
  release(files: Array<{ key: string }>): void {
    this.note(files.map(({ key }) => ({ state: 'not_sent', key })));
  }

  /**
   * Record an answer. When the disk is full, the files stay marked as "leaving" on it:
   * the next run asks the server about them, and none is sent twice.
   */
  private note(lines: JournalLine[]): void {
    try {
      this.write(lines);
    } catch (error) {
      if (!(error instanceof JournalError)) throw error;
      for (const line of lines) this.apply(line);
    }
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
    try {
      const handle = fs.openSync(this.file, 'a', 0o600);
      try {
        const text = lines.map((line) => `${JSON.stringify(line)}\n`).join('');
        const start = this.cutLine ? '\n' : '';
        this.cutLine = true;
        fs.writeFileSync(handle, start + text);
        this.cutLine = false;
        fs.fsyncSync(handle);
      } finally {
        fs.closeSync(handle);
      }
    } catch (error) {
      throw new JournalError(
        tr(
          'The list of sent files cannot be written ({0}). Free some space or check the permissions of {1}.',
          (error as NodeJS.ErrnoException).code ?? String(error),
          this.file
        ),
        { cause: error }
      );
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
