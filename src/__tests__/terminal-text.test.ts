import { stripVTControlCharacters } from 'node:util';
import { expect, test, vi } from 'vitest';
import { printChatVerification } from '../utils/chat-output';
import { createChatRenderer } from '../utils/chat-renderer';
import { getErrorMessage } from '../utils/errors';
import { formatOutput } from '../utils/formatter';
import { jsonText, terminalData, terminalText } from '../utils/terminal-text';
import { stdoutIsTerminal } from './helpers/terminal';

test.each([
  ['\x1b[2JDescription\x07', 'Description'],
  ['\x1b]52;c;AAAA\x07Visible', 'Visible'],
  ['\x1b]52;c;AAAA\x1b\\Visible', 'Visible'],
  ['\u009d52;c;AAAA\u009cVisible', 'Visible'],
  ['Visible\x1b]unterminated', 'Visible'],
  ['Été\nnext\tcell\x00', 'Été\nnext\tcell'],
  ['report\u202efdp.exe', 'reportfdp.exe'],
  ['a\u2066b\u2069c', 'abc'],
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

test.each([true, false])('chat answers cannot drive a terminal (stdout is one: %s)', (terminal) => {
  stdoutIsTerminal(terminal);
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
  screen.finish();
  spy.mockRestore();
  expect(hasControls(written.join(''))).toBe(false);
  expect(written.join('')).toContain('done');
});

test('JSON output escapes what a terminal obeys, and a parser reads the same data', () => {
  const data = { name: 'a\u009b2Jb\u202ec\u007f', list: [1, 'é'] };
  const text = jsonText(data);
  expect(text).toMatch(/^[\n -~é]*$/);
  expect(JSON.parse(text)).toEqual(data);
  expect(jsonText(undefined)).toBe('null');
});

test('the severity of a verification note is cleaned like its text', () => {
  const written: string[] = [];
  const spy = vi.spyOn(console, 'log').mockImplementation((...args) => {
    written.push(args.join(' '));
  });
  const issue = { severity: `high${CLIPBOARD}\u001b[2J`, message: 'Check the amount' };
  for (const verbose of [true, false])
    printChatVerification(
      [{ validated: true, passed: false, action: 'human_review', issues: [issue] }],
      verbose
    );
  spy.mockRestore();
  expect(hasControls(written.join('\n'))).toBe(false);
  expect(written.join('\n')).toContain('[high] Check the amount');
});

test('text output keeps what looks like a tag, and shows where a link leads', () => {
  const written: string[] = [];
  const spy = vi.spyOn(console, 'log').mockImplementation((...args) => {
    written.push(args.join(' '));
  });
  const answer =
    '<p>Write to &lt;<b>help</b>@example.com&gt;, use List<String> if a < b.</p> [the invoice](https://evil.example/x)';
  formatOutput({ success: true, answer }, 'markdown');
  spy.mockRestore();
  const text = stripVTControlCharacters(written.join('\n')).replace(/\s+/g, ' ');
  expect(text).toContain('Write to help@example.com, use List<String> if a < b.');
  expect(text).toContain('the invoice (https://evil.example/x)');
});
