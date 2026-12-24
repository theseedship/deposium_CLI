/**
 * Wait until a search finds the files, or until it is known that it will not.
 *
 * @module utils/upload-wait
 */
import type { MCPClient } from '../client/mcp-client';
import type { FilesStatus } from '../client/types';
import { tr } from './i18n';

export type FileStatus = FilesStatus['files'][number];

/** Files asked in one request. */
const IDS_PER_REQUEST = 500;
/** Time between two questions: short for one note, longer for a big folder. */
const FIRST_DELAY = 3_000;
const LONGEST_DELAY = 15_000;

export interface FilesState {
  files: FileStatus[];
  /** Deleted, or not a file of this account. */
  missing: string[];
  automaticIndexing: boolean;
}

export interface WaitOutcome extends FilesState {
  /**
   * Why some files are still not ready. `not_automatic`: the account indexes on
   * request only, so nothing will start by itself.
   */
  stopped?: 'timeout' | 'not_automatic';
}

export interface WaitOptions {
  timeoutMs: number;
  onProgress?: (state: FilesState) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

type StatusClient = Pick<MCPClient, 'filesStatus'>;

const isPending = ({ state }: FileStatus): boolean => state === 'waiting' || state === 'indexing';

/** The state of these files, in the order they were asked. */
export async function readFilesState(
  client: StatusClient,
  ids: readonly string[]
): Promise<FilesState> {
  const found = new Map<string, FileStatus>();
  const missing: string[] = [];
  let automaticIndexing = true;
  for (let start = 0; start < ids.length; start += IDS_PER_REQUEST) {
    const asked = ids.slice(start, start + IDS_PER_REQUEST);
    const answer = await client.filesStatus({ ids: asked });
    if (!answer)
      throw new Error(
        tr(
          'The server did not give the state of the files. It may be an older version, or your key may not be allowed to read them.'
        )
      );
    for (const file of answer.files) found.set(String(file.id), file);
    // An ID that the answer leaves out is not ready: nothing says that it is.
    missing.push(...asked.filter((id) => !found.has(id)));
    automaticIndexing = answer.automatic_indexing;
  }
  return { files: ids.flatMap((id) => found.get(id) ?? []), missing, automaticIndexing };
}

/** Ask until every file is ready, failed or missing. Only the others are asked again. */
export async function waitUntilReady(
  client: StatusClient,
  ids: readonly string[],
  options: WaitOptions
): Promise<WaitOutcome> {
  const { onProgress, now = Date.now } = options;
  const sleep = options.sleep ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));
  const deadline = now() + options.timeoutMs;
  const asked = [...new Set(ids)];
  const known = new Map<string, FileStatus>();
  const missing = new Set<string>();
  let pending = asked;

  for (let delay = FIRST_DELAY; ; delay = Math.min(delay * 1.5, LONGEST_DELAY)) {
    const latest = await readFilesState(client, pending);
    for (const file of latest.files) known.set(String(file.id), file);
    for (const id of latest.missing) {
      missing.add(id);
      known.delete(id);
    }
    const state: FilesState = {
      files: asked.flatMap((id) => known.get(id) ?? []),
      missing: [...missing],
      automaticIndexing: latest.automaticIndexing,
    };
    onProgress?.(state);

    const unfinished = latest.files.filter(isPending);
    if (!unfinished.length) return state;
    if (!latest.automaticIndexing && unfinished.every((file) => file.state === 'waiting'))
      return { ...state, stopped: 'not_automatic' };
    const left = deadline - now();
    if (left <= 0) return { ...state, stopped: 'timeout' };
    pending = unfinished.map((file) => String(file.id));
    // The last question is asked when the time is over, not before.
    await sleep(Math.min(delay, left));
  }
}
