/**
 * `files status`: where several files are, and the wait shared with `files upload`.
 *
 * @module commands/files-status
 */
import { Command, InvalidArgumentError, Option } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import type { MCPClient } from '../client/mcp-client';
import type { FileState } from '../client/types';
import { initializeCommand, isJson, withErrorHandling } from '../utils/command-helpers';
import { formatOutput } from '../utils/formatter';
import { tr } from '../utils/i18n';
import { progressBar, timeLeft } from '../utils/progress-bar';
import { terminalText } from '../utils/terminal-text';
import { secondsPerFile } from '../utils/upload-pace';
import {
  readFilesState,
  waitUntilReady,
  type FilesState,
  type FileStatus,
  type WaitOutcome,
} from '../utils/upload-wait';

const DEFAULT_WAIT_MINUTES = 60;
const SHOWN = 10;

const stateLabels = (): Record<FileState, string> => ({
  ready: tr('ready'),
  indexing: tr('being indexed'),
  waiting: tr('waiting'),
  failed: tr('failed'),
});

const inState = (files: FileStatus[], state: FileState): FileStatus[] =>
  files.filter((file) => file.state === state);

function parseMinutes(value: string): number {
  const minutes = Number(value);
  if (!Number.isFinite(minutes) || minutes <= 0)
    throw new InvalidArgumentError(tr('Give a number of minutes, for example 30.'));
  return minutes;
}

/** `--wait` and `--wait-timeout`, the same for each command that waits. */
export function addWaitOptions(command: Command): Command {
  return command
    .option('--wait', 'Wait until the files are indexed and can be searched')
    .addOption(
      new Option('--wait-timeout <minutes>', 'Stop waiting after this time')
        .argParser(parseMinutes)
        .default(DEFAULT_WAIT_MINUTES)
    );
}

/** Files ready before the wait started say nothing about the pace. */
function describeState({ files, missing }: FilesState, before: number, elapsedMs: number): string {
  const total = files.length + missing.length;
  const failed = inState(files, 'failed').length;
  const settled = inState(files, 'ready').length + failed + missing.length;
  const left = timeLeft(settled - before, total - before, elapsedMs, secondsPerFile());
  const details = [
    tr('{0} of {1} files ready', inState(files, 'ready').length, total),
    ...(failed ? [tr('{0} failed', failed)] : []),
    ...(left ? [left] : []),
  ];
  return [tr('Indexing'), progressBar(settled, total), details.join(', ')].join('  ');
}

/** Wait for these files, with a line that moves. Ctrl+C stops the wait, not the indexing. */
export async function waitWithProgress(
  client: MCPClient,
  ids: string[],
  options: { waitTimeout?: number; json: boolean }
): Promise<WaitOutcome> {
  const started = Date.now();
  let before: number | undefined;
  const spinner = ora({ isSilent: options.json }).start(tr('Indexing…'));
  const interrupted = (): void => {
    spinner.stop();
    console.error(tr('\nInterrupted. The server continues to index the files.'));
    process.exit(130);
  };
  process.once('SIGINT', interrupted);
  try {
    return await waitUntilReady(client, ids, {
      timeoutMs: (options.waitTimeout ?? DEFAULT_WAIT_MINUTES) * 60_000,
      onProgress: (state) => {
        before ??=
          state.files.filter(({ state: now }) => now === 'ready' || now === 'failed').length +
          state.missing.length;
        spinner.text = describeState(state, before, Date.now() - started);
      },
    });
  } finally {
    process.off('SIGINT', interrupted);
    spinner.stop();
  }
}

export const allReady = ({ files, missing }: FilesState): boolean =>
  !missing.length && files.every((file) => file.state === 'ready');

export function printWaitOutcome({ files, missing, stopped }: WaitOutcome): void {
  const ready = inState(files, 'ready');
  const failed = inState(files, 'failed');
  const left = files.length - ready.length - failed.length;
  if (ready.length)
    console.log(chalk.green(tr('\n✅ {0} file(s) indexed, a search finds them', ready.length)));
  if (failed.length) {
    console.log(chalk.red(tr('\n❌ {0} file(s) not indexed', failed.length)));
    for (const file of failed.slice(0, SHOWN))
      console.log(chalk.gray(`   ${terminalText(file.name)} (ID: ${file.id}, ${file.doc_status})`));
  }
  if (missing.length)
    console.log(chalk.yellow(tr('\n⚠️  Not found: {0}', missing.slice(0, SHOWN).join(', '))));
  if (!left || !stopped) return;
  const why =
    stopped === 'not_automatic'
      ? tr('automatic indexing is off for your account. Start the indexing in the app.')
      : tr('the waiting time is over. The server continues to index them.');
  console.log(chalk.yellow(tr('\n⏸️  {0} file(s) not ready yet: {1}', left, why)));
}

export const waitToJson = ({ files, missing, stopped }: WaitOutcome): Record<string, unknown> => ({
  files: files.map(({ id, name, state, doc_status }) => ({ id, name, state, doc_status })),
  missing_ids: missing,
  stopped: stopped ?? null,
});

export function printFilesState(files: FileStatus[], format: string): void {
  const labels = stateLabels();
  const rows = files.map((file) => ({
    ID: file.id,
    [tr('Name')]: file.name,
    [tr('State')]: labels[file.state],
    [tr('Pages')]: file.pages,
  }));
  formatOutput(rows, format);
}

interface StatusOptions {
  wait?: boolean;
  waitTimeout?: number;
  format: string;
}

async function showStatus(ids: string[], options: StatusOptions): Promise<void> {
  const invalid = ids.find((id) => !/^\d+$/.test(id));
  if (invalid !== undefined) throw new Error(tr('Not a document ID: {0}', invalid));
  const json = isJson(options);
  const { client } = await initializeCommand({ machineReadable: json });
  // As the server writes them: "007" is the document 7.
  const asked = [...new Set(ids.map((id) => BigInt(id).toString()))];
  const state: WaitOutcome = options.wait
    ? await waitWithProgress(client, asked, { waitTimeout: options.waitTimeout, json })
    : await readFilesState(client, asked);
  // Without --wait it is a reading: a file being indexed is not an error.
  if (options.wait ? !allReady(state) : state.missing.length) process.exitCode = 1;

  if (json) return formatOutput(waitToJson(state), 'json');
  if (state.files.length) printFilesState(state.files, options.format);
  if (options.wait) printWaitOutcome(state);
  else if (state.missing.length)
    console.log(chalk.yellow(tr('\n⚠️  Not found: {0}', state.missing.join(', '))));
}

export const filesStatusCommand = addWaitOptions(
  new Command('status')
    .description('Show whether files are indexed, several at once')
    .argument('<ids...>', 'Document IDs (numeric)')
)
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .action(withErrorHandling(showStatus));
