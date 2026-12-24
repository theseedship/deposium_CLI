/**
 * What an upload will do, shown before anything is sent: what is ready, what
 * will not pass and what to do about it, the price and the time.
 *
 * @module utils/upload-report
 */
import path from 'node:path';
import chalk from 'chalk';
import type { UploadEstimate } from '../client/types';
import { aboutDuration } from './dates';
import { getLanguage, tr } from './i18n';
import { terminalText } from './terminal-text';
import {
  ACCEPTED_FORMATS,
  extensionOf,
  type PreparedFile,
  type SkippedFile,
  type SkipReason,
} from './upload-files';

const SHOWN = 5;
const LABEL_WIDTH = 22;

const locale = (): string => (getLanguage() === 'fr' ? 'fr-FR' : 'en-IE');
export const euros = (cents: number): string =>
  new Intl.NumberFormat(locale(), { style: 'currency', currency: 'EUR' }).format(cents / 100);
export const count = (value: number): string => new Intl.NumberFormat(locale()).format(value);
/** In KB below one MB: a folder of short notes must not read "0 MB". */
export const totalSize = (files: Array<{ size: number }>): string => {
  const kilobytes = Math.ceil(files.reduce((sum, file) => sum + file.size, 0) / 1024);
  const [value, unit] = kilobytes < 1024 ? [kilobytes, 'kilobyte'] : [kilobytes / 1024, 'megabyte'];
  return new Intl.NumberFormat(locale(), {
    style: 'unit',
    unit,
    maximumFractionDigits: 1,
  }).format(value);
};

const IMAGES = ['.jpg', '.jpeg', '.png', '.gif', '.tif', '.tiff', '.webp', '.heic', '.bmp', '.svg'];
const ARCHIVES = ['.zip', '.rar', '.7z', '.tar', '.gz', '.tgz'];

/** What to do with a file in a format that Deposium does not read. */
export function formatAdvice(extension: string): string {
  const saveAs: Record<string, string> = {
    '.doc': '.docx',
    '.rtf': '.docx',
    '.odt': '.docx',
    '.ppt': '.pptx',
    '.xls': '.xlsx',
    '.csv': '.xlsx',
    '.tsv': '.xlsx',
  };
  if (saveAs[extension]) return tr('save it as {0}', saveAs[extension]);
  if (IMAGES.includes(extension)) return tr('image: put it in a PDF');
  if (ARCHIVES.includes(extension)) return tr('archive: extract it first');
  if (['.html', '.htm', '.eml', '.msg', '.epub', '.pages', '.key', '.numbers'].includes(extension))
    return tr('export it as PDF');
  return tr('not a document that Deposium reads');
}

export const skipLabels = (): Record<SkipReason, string> => ({
  format: tr('format not supported'),
  protected: tr('protected by a password: remove it first'),
  unreadable: tr('damaged, or not what its extension says'),
  too_large: tr('over 10 MB: send it from the app'),
  empty: tr('empty file'),
  no_access: tr('cannot be opened: broken link, or no permission to read it'),
  outside_link: tr('link to a file outside the folder'),
  dependencies: tr('folder of code libraries, left out whole'),
  duplicate: tr('second copy of the same file'),
});

function groupBy<T>(items: T[], keyOf: (item: T) => string): Array<[string, T[]]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups].sort(([, a], [, b]) => b.length - a.length);
}

/** Print a few lines, then how many are not shown. */
export function printSome(lines: string[], indent = '   ', shown = 10): void {
  for (const line of lines.slice(0, shown)) console.log(chalk.gray(`${indent}${line}`));
  if (lines.length > shown)
    console.log(chalk.gray(`${indent}${tr('… and {0} more', count(lines.length - shown))}`));
}

/** From the current folder, or whole when the file is elsewhere. */
function shortPath(file: string): string {
  const relative = path.relative('.', file);
  return !relative || relative.startsWith('..') ? file : relative;
}

const row = (label: string, value: string): void =>
  console.log(`   ${label.padEnd(LABEL_WIDTH)} ${value}`);

function printReady(files: PreparedFile[]): void {
  console.log(
    chalk.green(tr('\n   ✔ Ready to send: {0} file(s), {1}', count(files.length), totalSize(files)))
  );
  for (const [extension, group] of groupBy(files, ({ name }) => extensionOf(name))) {
    const pages = group.reduce((sum, file) => sum + (file.pages ?? 0), 0);
    const details = [totalSize(group), ...(pages ? [tr('{0} page(s)', count(pages))] : [])];
    row(`  ${extension || '?'}  ${count(group.length)}`, chalk.gray(details.join(', ')));
  }
}

function printLeftOut(skipped: SkippedFile[]): void {
  if (!skipped.length) return;
  console.log(chalk.yellow(tr('\n   ✖ Will not be sent: {0} file(s)', count(skipped.length))));
  const unknown = skipped.filter(({ reason }) => reason === 'format');
  for (const [extension, group] of groupBy(unknown, (file) => extensionOf(file.path)))
    row(
      `  ${terminalText(extension) || tr('no extension')}  ${count(group.length)}`,
      chalk.gray(formatAdvice(extension))
    );
  for (const [reason, label] of Object.entries(skipLabels())) {
    if (reason === 'format') continue;
    const paths = skipped.filter((file) => file.reason === reason).map((file) => file.path);
    if (!paths.length) continue;
    console.log(`     ${count(paths.length)} × ${label}`);
    printSome(
      paths.map((file) => terminalText(shortPath(file))),
      '        ',
      SHOWN
    );
  }
}

export interface UploadReport {
  destination: string;
  toSend: PreparedFile[];
  alreadySent: number;
  skipped: SkippedFile[];
  estimate?: UploadEstimate;
  /** Seconds the indexing of one file takes. */
  pace: number;
}

export function printReport(report: UploadReport): void {
  const { destination, toSend, alreadySent, skipped, estimate, pace } = report;
  console.log(chalk.bold(tr('\n📤 Upload to {0}', terminalText(destination))));
  if (toSend.length) printReady(toSend);
  if (alreadySent)
    console.log(
      chalk.gray(tr('\n   ↺ Already sent: {0} file(s), not sent again', count(alreadySent)))
    );
  printLeftOut(skipped);
  console.log('');
  if (!toSend.length) return;
  if (!estimate) row(tr('Price'), tr('this server does not give it before the upload.'));
  else {
    const { pages, cost_cents, balance_cents } = estimate;
    row(
      tr('Price'),
      chalk.bold(tr('about {0}', euros(cost_cents))) +
        chalk.gray(tr(' for {0} page(s)', count(pages)))
    );
    if (balance_cents !== null) {
      const left = balance_cents - cost_cents;
      row(
        tr('Your credits'),
        euros(balance_cents) + chalk.gray(left >= 0 ? tr(', {0} left after', euros(left)) : '')
      );
      if (left < 0)
        console.log(
          chalk.yellow(
            tr('   Not enough for all: the upload stops when they run out, and continues later.')
          )
        );
    }
  }
  row(
    tr('Time expected'),
    aboutDuration(pace * toSend.length) +
      chalk.gray(tr(', most of it on the server: you can close the terminal once sent'))
  );
}

/** What can be sent, for `files formats` and the menu. */
export function printFormats(): void {
  console.log(chalk.bold(tr('\n📎 What you can send\n')));
  for (const [kind, extensions] of Object.entries(ACCEPTED_FORMATS))
    row(chalk.green('✔ ') + tr(kind).padEnd(LABEL_WIDTH - 2), extensions.join('  '));
  console.log(chalk.gray(tr('\n   Up to 10 MB per file. The app accepts larger ones.\n')));
  console.log(chalk.bold(tr('Not read as they are\n')));
  for (const extensions of [
    ['.doc'],
    ['.ppt'],
    ['.xls', '.csv'],
    ['.jpg', '.png', '.heic'],
    ['.zip', '.rar'],
    ['.html', '.eml'],
  ])
    row(
      chalk.yellow('✖ ') + extensions.join('  ').padEnd(LABEL_WIDTH - 2),
      formatAdvice(extensions[0])
    );
  console.log(
    chalk.gray(
      tr(
        '\n   To check a folder without sending anything: deposium files upload <folder> --dry-run\n'
      )
    )
  );
}
