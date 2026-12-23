import chalk from 'chalk';
import Table from 'cli-table3';
import { tr } from './i18n';
import { terminalText } from './terminal-text';

type Row = Record<string, unknown>;

const MIN_COLUMN = 10;
const MAX_COLUMN = 60;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** cli-table3 colours its borders by itself, even when colour is turned off. */
export function tableStyle(): { head: string[]; border: string[] } {
  return { head: [], border: chalk.level > 0 ? ['grey'] : [] };
}

export function truncate(str: string, maxLength: number): string {
  if (str.length <= maxLength) return str;
  return str.substring(0, maxLength - 3) + '...';
}

const isEmpty = (value: unknown) => value === null || value === undefined || value === '';
const cell = (value: unknown) =>
  isEmpty(value)
    ? ''
    : terminalText(typeof value === 'object' ? JSON.stringify(value) : `${value}`);

/** Columns worth a place: filled in at least one row, simple values before nested ones. */
function usefulColumns(rows: Row[]): string[] {
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const filled = keys.filter((key) => rows.some((row) => !isEmpty(row[key])));
  const simple = filled.filter((key) => rows.every((row) => typeof (row[key] ?? '') !== 'object'));
  return simple.length > 0 ? simple : filled;
}

/** Content widths, narrowed from the widest column until the table fits. IDs stay whole. */
function fitWidths(natural: number[], fixed: boolean[], available: number): number[] {
  const widths = [...natural];
  let excess = widths.reduce((sum, width) => sum + width + 1, 1) - available;
  while (excess > 0) {
    const widest = Math.max(...widths.filter((_, index) => !fixed[index]), 0);
    if (widest <= MIN_COLUMN) break;
    widths[widths.findIndex((width, index) => width === widest && !fixed[index])]--;
    excess--;
  }
  return widths;
}

/** Print rows as one table no wider than the terminal, and say what it leaves out. */
export function formatRows(data: unknown[]): void {
  const rows = data.map((item) =>
    item && typeof item === 'object' && !Array.isArray(item) ? (item as Row) : { value: item }
  );
  const terminal = Math.max(40, process.stdout.columns ?? 120);
  const useful = usefulColumns(rows);
  const columns = useful.slice(0, Math.max(1, Math.floor((terminal - 1) / (MIN_COLUMN + 1))));
  const natural = columns.map((column) =>
    Math.min(
      MAX_COLUMN,
      Math.max(column.length, ...rows.map((row) => cell(row[column]).length)) + 2
    )
  );
  const ids = columns.map((column) => rows.every((row) => UUID.test(cell(row[column]))));
  const table = new Table({
    head: columns.map((column) => chalk.cyan(terminalText(column))),
    style: tableStyle(),
    wordWrap: true,
    wrapOnWordBoundary: false,
    colWidths: fitWidths(natural, ids, terminal),
  });
  for (const row of rows) table.push(columns.map((column) => truncate(cell(row[column]), 200)));

  console.log('\n' + table.toString() + '\n');
  console.log(chalk.gray(tr('Found {0} result(s)\n', data.length)));
  const all = new Set(rows.flatMap((row) => Object.keys(row)));
  if (columns.length < all.size)
    console.log(chalk.gray(tr('Some fields are not shown. Use --format json for all of them.\n')));
}
