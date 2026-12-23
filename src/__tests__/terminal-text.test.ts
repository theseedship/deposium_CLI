import { expect, test, vi } from 'vitest';
import { createChatRenderer } from '../utils/chat-renderer';
import { getErrorMessage } from '../utils/errors';
import { formatOutput } from '../utils/formatter';
import { terminalData, terminalText } from '../utils/terminal-text';

test.each([
  ['\x1b[2JDescription\x07', 'Description'],
  ['\x1b]52;c;AAAA\x07Visible', 'Visible'],
  ['\x1b]52;c;AAAA\x1b\\Visible', 'Visible'],
  ['\u009d52;c;AAAA\u009cVisible', 'Visible'],
  ['Visible\x1b]unterminated', 'Visible'],
  ['Été\nnext\tcell\x00', 'Été\nnext\tcell'],
])('terminal controls in %j cannot erase surrounding text or execute', (input, expected) => {
  expect(terminalText(input)).toBe(expected);
});

const CLIPBOARD = '\u001b]52;c;ZXZpbA==\u0007';
const hasControls = (text: string) =>
  ['\u001b]', '\u001b[2J', '\u0007'].some((control) => text.includes(control));

test('terminalData cleans nested strings and keys, and keeps other values', () => {
  expect(
    terminalData({ [`a${CLIPBOARD}`]: [`b\u001b[2J`, 1, null, { c: '\u009b31mx\ny' }] })
  ).toEqual({
    a: ['b', 1, null, { c: 'x\ny' }],
  });
});

test('error messages and every human output format drop terminal controls; JSON is unchanged', () => {
  expect(getErrorMessage(new Error(`no${CLIPBOARD}pe`))).toBe('nope');
  const written: string[] = [];
  const spy = vi.spyOn(console, 'log').mockImplementation((...args) => {
    written.push(args.join(' '));
  });
  const row = { name: `file${CLIPBOARD}\u001b[2J.pdf` };
  for (const format of ['table', 'markdown'])
    for (const data of [row, [row], `text${CLIPBOARD}`, [{ type: 'text', text: `t${CLIPBOARD}` }]])
      formatOutput(data, format);
  expect(hasControls(written.join('\n'))).toBe(false);
  written.length = 0;
  formatOutput(row, 'json');
  spy.mockRestore();
  expect(JSON.parse(written[0] ?? '')).toEqual(row);
});

test('streamed and replaced chat answers cannot drive the terminal', () => {
  const written: string[] = [];
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    written.push(String(chunk));
    return true;
  });
  const activity = { start: vi.fn(), stop: vi.fn(), phase: vi.fn() };
  const screen = createChatRenderer(activity);
  // An escape split across two tokens must not be reassembled on screen.
  screen.token('hi\u001b');
  screen.token(']52;c;ZXZpbA==\u0007');
  screen.replace('hi', `done${CLIPBOARD}\u001b[2J`);
  spy.mockRestore();
  expect(hasControls(written.join(''))).toBe(false);
  expect(written.join('')).toContain('done');
});
