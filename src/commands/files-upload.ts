/**
 * `files upload`: send files or whole folders, continue after a cut.
 *
 * @module commands/files-upload
 */
import { Command, InvalidArgumentError, Option } from 'commander';
import chalk from 'chalk';
import inquirer from 'inquirer';
import ora from 'ora';
import type { MCPClient } from '../client/mcp-client';
import type { UploadEstimate } from '../client/types';
import { formatOutput } from '../utils/formatter';
import { initializeCommand, isJson, withErrorHandling } from '../utils/command-helpers';
import { getLanguage, tr } from '../utils/i18n';
import { canonicalId, spaceIdOf } from '../utils/space-ref';
import { terminalText } from '../utils/terminal-text';
import {
  collectFiles,
  fingerprint,
  inspectFiles,
  type PreparedFile,
  type SkippedFile,
} from '../utils/upload-files';
import { lockUploads, UploadJournal } from '../utils/upload-journal';
import { progressBar, timeLeft } from '../utils/progress-bar';
import { learnPace, secondsPerFile } from '../utils/upload-pace';
import { count, euros, printReport, printSome } from '../utils/upload-report';
import {
  FILES_PER_BATCH,
  runUpload,
  settleUnconfirmed,
  stillOnServer,
  type SentFile,
  type UploadOutcome,
  type UploadProgress,
} from '../utils/upload-run';
import type { WaitOutcome } from '../utils/upload-wait';
import {
  addWaitOptions,
  allReady,
  printWaitOutcome,
  waitToJson,
  waitWithProgress,
} from './files-status';

export interface UploadOptions {
  space?: string;
  /** Shown instead of the space ID. */
  spaceName?: string;
  folderId?: string;
  personal?: boolean;
  maxCost?: number;
  resend?: boolean;
  dryRun?: boolean;
  yes?: boolean;
  /** Ask even for a few files, as the menu does. */
  confirm?: boolean;
  /** Wait for the end of the indexing, at most `waitTimeout` minutes. */
  wait?: boolean;
  waitTimeout?: number;
  format?: string;
}

interface UploadPlan {
  spaceId?: string;
  toSend: PreparedFile[];
  alreadySent: SentFile[];
  skipped: SkippedFile[];
  estimate?: UploadEstimate;
}

/** An interrupted request older than this has ended on the server. */
const REQUEST_ENDED_AFTER = 30 * 60_000;
const SHOWN = 10;
const EXPECTED: ReadonlySet<string> = new Set([
  'too_large',
  'protected',
  'unreadable',
  'no_access',
]);

export function parseEuros(value: string): number {
  const amount = Number(value.replace(',', '.'));
  if (!Number.isFinite(amount) || amount <= 0)
    throw new InvalidArgumentError(tr('Give an amount in euros, for example 20.'));
  return amount;
}

/** More than one batch: a mistake would be long and costly. The menu always asks. */
async function confirmUpload(plan: UploadPlan, options: UploadOptions): Promise<boolean> {
  const files = plan.toSend.length;
  if (options.yes || (files <= FILES_PER_BATCH && !options.confirm)) return true;
  if (isJson(options) || !process.stdin.isTTY) {
    if (options.maxCost !== undefined) return true;
    throw new Error(
      tr('{0} files to send. Add --yes to confirm, or --max-cost to set a limit.', count(files))
    );
  }
  const { confirmed } = await inquirer.prompt([
    {
      type: 'confirm',
      name: 'confirmed',
      message: plan.estimate
        ? tr('Send {0} file(s) for about {1}?', count(files), euros(plan.estimate.cost_cents))
        : tr('Send {0} files?', count(files)),
      default: false,
    },
  ]);
  return confirmed;
}

/** Sort the files: those the server already has, and those left to send. */
async function makePlan(
  inputs: string[],
  client: MCPClient,
  journal: UploadJournal,
  destination: { spaceId?: string; folderId?: string },
  options: UploadOptions
): Promise<UploadPlan> {
  const found = await collectFiles(inputs);
  const prepared = await fingerprint(found.files);
  const skipped = [...found.skipped, ...prepared.skipped];

  const alreadySent: SentFile[] = [];
  if (!options.resend) {
    alreadySent.push(...(await stillOnServer(prepared.files, { client, journal })));
    const started = prepared.files.map((file) => journal.unconfirmed.get(file.key)?.at ?? 0);
    const ended = Date.now() - Math.max(0, ...started) > REQUEST_ENDED_AFTER;
    const run = { client, journal, ...destination };
    alreadySent.push(...(await settleUnconfirmed(prepared.files, run, ended)));
  }
  const done = new Set(alreadySent.map(({ file }) => file.key));
  const inspected = await inspectFiles(prepared.files.filter((file) => !done.has(file.key)));
  skipped.push(...inspected.skipped);
  return { spaceId: destination.spaceId, toSend: inspected.files, alreadySent, skipped };
}

function printOutcome(outcome: UploadOutcome, waits: boolean): void {
  const { sent, failed, notSent, stopped, costCents } = outcome;
  if (sent.length)
    console.log(
      chalk.green(tr('\n✅ {0} file(s) sent, {1}', count(sent.length), euros(costCents)))
    );
  if (sent.length <= SHOWN)
    printSome(sent.map(({ file, id }) => `${terminalText(file.name)} (ID: ${terminalText(id)})`));
  if (failed.length) {
    console.log(chalk.red(tr('\n❌ {0} file(s) refused', count(failed.length))));
    printSome(
      failed.map(({ file, error }) => `${terminalText(file.path)}: ${terminalText(error)}`)
    );
  }
  if (stopped) {
    const why =
      stopped.reason === 'budget'
        ? tr('the --max-cost limit is reached')
        : terminalText(stopped.message);
    console.log(chalk.yellow(tr('\n⏸️  {0} file(s) not sent: {1}', count(notSent.length), why)));
    console.log(
      tr('   Run the same command again to continue. Files already sent are not sent twice.')
    );
  }
  if (sent.length && !waits)
    console.log(
      chalk.gray(
        tr(
          '\n   A file can be searched once it is indexed. To wait for it, run the same command with --wait.\n'
        )
      )
    );
}

function toJson(
  plan: UploadPlan,
  outcome?: UploadOutcome,
  indexing?: WaitOutcome
): Record<string, unknown> {
  const reference = ({ file, id }: SentFile): object => ({ path: file.path, file_id: id });
  return {
    space_id: plan.spaceId ?? null,
    estimate: plan.estimate ?? null,
    ...(outcome
      ? {
          sent: outcome.sent.map(reference),
          failed: outcome.failed.map(({ file, error, code }) => ({ path: file.path, error, code })),
          not_sent: outcome.notSent.map((file) => file.path),
          stopped: outcome.stopped ?? null,
          pages: outcome.pages,
          cost_cents: outcome.costCents,
        }
      : { to_send: plan.toSend.map(({ path, size, pages }) => ({ path, size, pages })) }),
    already_sent: plan.alreadySent.map(reference),
    skipped: plan.skipped,
    ...(indexing && { indexing: waitToJson(indexing) }),
  };
}

export function describeProgress(progress: UploadProgress, elapsedMs: number): string {
  const { sent, failed, total, costCents, waitingMs } = progress;
  const handled = sent + failed;
  const done = tr('{0} of {1} files, {2}', count(handled), count(total), euros(costCents));
  if (waitingMs !== undefined)
    return tr('Connection lost, new attempt in {0} s. {1}', Math.round(waitingMs / 1000), done);
  const left = handled ? timeLeft(handled, total, elapsedMs) : undefined;
  return [tr('Sending'), progressBar(handled, total), [done, left].filter(Boolean).join(', ')].join(
    '  '
  );
}

async function sendWithProgress(
  plan: UploadPlan,
  client: MCPClient,
  journal: UploadJournal,
  options: UploadOptions
): Promise<UploadOutcome> {
  const started = Date.now();
  const spinner = ora({ isSilent: isJson(options) }).start(tr('Sending…'));
  const interrupted = (): void => {
    spinner.stop();
    console.error(tr('\nInterrupted. Run the same command again to continue.'));
    process.exit(130);
  };
  process.once('SIGINT', interrupted);
  try {
    return await runUpload(plan.toSend, {
      client,
      journal,
      spaceId: plan.spaceId,
      folderId: options.folderId,
      maxCostCents: options.maxCost === undefined ? undefined : Math.round(options.maxCost * 100),
      onProgress: (progress) => {
        spinner.text = describeProgress(progress, Date.now() - started);
      },
    });
  } finally {
    process.off('SIGINT', interrupted);
    spinner.stop();
  }
}

async function finish(
  plan: UploadPlan,
  client: MCPClient,
  journal: UploadJournal,
  options: UploadOptions
): Promise<void> {
  const json = isJson(options);
  if (options.dryRun) {
    if (json) formatOutput(toJson(plan), 'json');
    else console.log(chalk.yellow(tr('\nNothing sent (--dry-run).\n')));
    return;
  }
  if (plan.toSend.length && !(await confirmUpload(plan, options))) {
    console.log(chalk.gray(tr('Cancelled.')));
    return;
  }
  const outcome: UploadOutcome = plan.toSend.length
    ? await sendWithProgress(plan, client, journal, options)
    : { sent: [], failed: [], notSent: [], costCents: 0, pages: 0 };
  if (!json) printOutcome(outcome, options.wait === true);
  if (outcome.failed.length || outcome.stopped) process.exitCode = 1;

  // Those of an earlier run too: the same command again continues to wait.
  const ids = [...plan.alreadySent, ...outcome.sent].map(({ id }) => id);
  let indexing: WaitOutcome | undefined;
  const sentAt = Date.now();
  try {
    if (options.wait && ids.length)
      indexing = await waitWithProgress(client, ids, { waitTimeout: options.waitTimeout, json });
    // Only a run that sent them all knows when the indexing started.
    if (indexing && allReady(indexing) && !plan.alreadySent.length)
      learnPace(outcome.sent.length, Date.now() - sentAt);
  } finally {
    // The files are sent and paid: their IDs are given even if the wait fails.
    if (json) formatOutput(toJson(plan, outcome, indexing), 'json');
  }
  if (!indexing) return;
  if (!json) printWaitOutcome(indexing);
  if (!allReady(indexing)) process.exitCode = 1;
}

/** Shared by `files upload` and `upload-batch`, its former name. */
export async function uploadFiles(
  inputs: string[],
  options: UploadOptions,
  space: string | undefined
): Promise<void> {
  const json = isJson(options);
  const { client, baseUrl } = await initializeCommand({ machineReadable: json });
  const spaceId = space ? await spaceIdOf(client, space) : undefined;
  const folderId = options.folderId && canonicalId(options.folderId);
  const destination = { spaceId, folderId };

  const unlock = lockUploads();
  try {
    const typed = { spaceId: space?.trim(), folderId: options.folderId };
    const journal = UploadJournal.open({ server: baseUrl, ...destination }, typed);
    const spinner = ora({ isSilent: json }).start(tr('Reading files…'));
    let plan: UploadPlan;
    try {
      plan = await makePlan(inputs, client, journal, destination, options);
      if (plan.toSend.length) plan.estimate = await client.estimateUpload(plan.toSend, destination);
    } finally {
      spinner.stop();
    }
    if (!json)
      printReport({
        ...plan,
        destination: options.spaceName ?? space ?? tr('your personal files'),
        alreadySent: plan.alreadySent.length,
        pace: secondsPerFile(),
      });
    // Asked for, and will never arrive. A folder may hold anything: its other
    // formats are not a failure.
    if (plan.skipped.some(({ reason, named }) => EXPECTED.has(reason) || named))
      process.exitCode = 1;
    await finish(plan, client, journal, options);
  } finally {
    unlock();
  }
}

export const filesUploadCommand = addWaitOptions(new Command('upload'))
  .alias('add')
  .description('Send files or whole folders; run it again to continue after a cut')
  .argument('<paths...>', 'Files, folders or patterns (e.g. ./docs "./notes/*.md")')
  .option('-s, --space <id>', 'Space ID or name')
  .option('--personal', 'Send to your personal files, not to the default space')
  .option('--folder-id <id>', 'Target folder ID within the space')
  .addOption(
    new Option('--max-cost <euros>', 'Stop before spending more than this').argParser(parseEuros)
  )
  .option('--resend', 'Send again files already sent from this computer')
  .option('--dry-run', 'Show the files and the price without sending')
  .option('-y, --yes', 'Skip confirmation prompt')
  .option('-f, --format <type>', 'Output format (json|text)', 'text')
  .action(
    withErrorHandling(async (paths: string[], options: UploadOptions) => {
      if (options.personal && options.space)
        throw new Error(tr('Choose --space or --personal, not both.'));
      const { config } = await initializeCommand({ machineReadable: isJson(options) });
      const space = options.personal ? undefined : (options.space ?? config.defaultSpace);
      await uploadFiles(paths, options, space);
    })
  );
