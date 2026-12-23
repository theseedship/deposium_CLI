import { afterEach, expect, test, vi } from 'vitest';
import { stripVTControlCharacters } from 'node:util';
import { formatRows } from '../utils/table';

const columns = Object.getOwnPropertyDescriptor(process.stdout, 'columns');
afterEach(() => {
  if (columns) Object.defineProperty(process.stdout, 'columns', columns);
  else delete (process.stdout as { columns?: number }).columns;
  vi.restoreAllMocks();
});

function print(rows: unknown[], width: number): string {
  Object.defineProperty(process.stdout, 'columns', { value: width, configurable: true });
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  formatRows(rows);
  return stripVTControlCharacters(log.mock.calls.flat().join('\n'));
}
const widest = (text: string) => Math.max(...text.split('\n').map((line) => line.length));

test.each([80, 120, 200])('a wide result fits a terminal of %i columns', (width) => {
  const row = Object.fromEntries(
    Array.from({ length: 30 }, (_, i) => [`field_${i}`, 'x'.repeat(70)])
  );
  const output = print([row, row], width);
  expect(widest(output)).toBeLessThanOrEqual(width);
  expect(output).toContain('Use --format json');
});

test('an ID stays whole next to a long name', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const output = print([{ Name: 'Annual report '.repeat(6), Files: 3, Role: 'owner', ID: id }], 80);
  expect(output).toContain(id);
  expect(widest(output)).toBeLessThanOrEqual(80);
});

test('empty and nested fields are left out, and the reader is told', () => {
  const output = print(
    [
      { name: 'a', none: null, nested: { x: 1 } },
      { name: 'b', later: 'c' },
    ],
    80
  );
  expect(output).not.toContain('none');
  expect(output).not.toContain('nested');
  expect(output).toContain('later');
  expect(output).toContain('Some fields are not shown');
});

test('nested values are shown when there is nothing else', () => {
  expect(print([{ path: ['a', 'b'] }], 80)).toContain('["a","b"]');
});

test('terminal controls in names never reach the terminal', () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  formatRows([{ name: 'a\u001b]0;title\u0007b' }]);
  expect(log.mock.calls.flat().join('')).not.toContain('\u001b]0');
});
