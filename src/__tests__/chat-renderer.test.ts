import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { stripVTControlCharacters } from 'node:util';
import { createChatRenderer } from '../utils/chat-renderer';
import { markdownBlocks } from '../utils/markdown-blocks';
import { renderMarkdownText } from '../utils/formatter';
import { rowsOf } from '../utils/terminal-rows';

const ANSWER =
  'The **notice** is three months [📄 CITATION 7].\n\n| Item | Value |\n| --- | --- |\n| Rent | 12 【CITATION : 2】 |';

const saved = ['isTTY', 'columns', 'rows'].map(
  (key) => [key, Object.getOwnPropertyDescriptor(process.stdout, key)] as const
);
const set = (key: string, value: unknown) =>
  Object.defineProperty(process.stdout, key, { configurable: true, writable: true, value });

const lexed = vi.hoisted(() => ({ calls: 0 }));
vi.mock('../utils/markdown-blocks', async (original) => {
  const actual = await original<typeof import('../utils/markdown-blocks')>();
  return {
    ...actual,
    markdownBlocks: (text: string) => {
      lexed.calls++;
      return actual.markdownBlocks(text);
    },
  };
});

// A `dumb` terminal is never rewritten: the tests must not depend on who runs them.
beforeEach(() => {
  vi.stubEnv('TERM', 'xterm-256color');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const [key, descriptor] of saved)
    if (descriptor) Object.defineProperty(process.stdout, key, descriptor);
    else Reflect.deleteProperty(process.stdout, key);
});

/** Enough of a terminal: wrapping (CJK and emoji take two cells), cursor up, erase below. */
function screenOf(output: string, columns: number, height: number): string {
  const lines = ['above 1', 'above 2', ''];
  let row = 2;
  let col = 0;
  // eslint-disable-next-line no-control-regex
  const parts = output.match(/\u001b\[[\d;]*[A-Za-z]|[\s\S]/gu) ?? [];
  for (const part of parts) {
    if (part.length > 2 && part.startsWith('\u001b[')) {
      const count = Number.parseInt(part.slice(2), 10) || 1;
      if (/[AF]$/.test(part)) row = Math.max(lines.length - height, row - count, 0);
      if (part.endsWith('F')) col = 0;
      if (part.endsWith('J')) lines.splice(row, lines.length - row, lines[row].slice(0, col));
      if (part.endsWith('K')) lines[row] = lines[row].slice(0, col);
    } else if (part === '\r') col = 0;
    else if (part === '\n') {
      col = 0;
      if (++row === lines.length) lines.push('');
    } else {
      const width = /\p{Emoji_Presentation}|[\u3000-\u9fff]/u.test(part) ? 2 : 1;
      if (col + width > columns) {
        col = 0;
        if (++row === lines.length) lines.push('');
      }
      lines[row] = lines[row].slice(0, col) + part;
      col += width;
    }
  }
  return lines.join('\n');
}

function play(
  answer: string,
  {
    columns = 80,
    rows = 40,
    terminal = true,
    after = (_screen: ReturnType<typeof createChatRenderer>) => {},
  } = {}
) {
  set('isTTY', terminal);
  set('columns', columns);
  set('rows', rows);
  let output = '';
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    output += String(chunk);
    return true;
  });
  const screen = createChatRenderer({ start: vi.fn(), stop: vi.fn(), phase: vi.fn() });
  screen.waiting();
  for (let i = 0; i < answer.length; i += 7) screen.token(answer.slice(i, i + 7));
  after(screen);
  screen.finish();
  screen.finish();
  vi.mocked(process.stdout.write).mockRestore();
  return { output, shown: stripVTControlCharacters(screenOf(output, columns, rows)) };
}

test('in a terminal the finished answer is rewritten as Markdown, with short references', () => {
  const { shown } = play(ANSWER);
  expect(shown).toMatch(/^above 1\nabove 2\n\nAI: /);
  expect(shown).not.toMatch(/\*\*|\| --- \||CITATION/);
  expect(shown).toContain('notice is three months [7].');
  expect(shown).toContain('[2]');
  expect(shown).toContain('┌');
  expect(shown.match(/notice/g)).toHaveLength(1);
});

test.each([
  ['long lines', `**a** ${'word '.repeat(40)}`],
  ['wide characters', `**a** ${'漢'.repeat(45)}\n${'🚀'.repeat(31)}`],
  ['a line that exactly fills the width', `**a**${'x'.repeat(15)}\nend`],
  ['a final line break', '**a**\n'],
])('erases the draft and nothing above it: %s', (_name, answer) => {
  const { shown } = play(answer, { columns: 20 });
  expect(shown).toMatch(/^above 1\nabove 2\n\nAI: \n?a/);
  expect(shown).not.toContain('**');
});

const section = (n: number) =>
  `**Part ${n}** says [📄 CITATION ${n}].\n\n| Item | Value |\n| --- | --- |\n| row${n} | ${n} € |\n\n`;
const LIST = '1. alpha\n\n2. beta\n\n3. gamma\n\n';
const LONG = Array.from({ length: 13 }, (_, i) => section(i + 1)).join('') + LIST + '**end**';
const count = (text: string, part: string) => text.split(part).length - 1;

test('an answer of 80 lines in 24 rows is formatted block by block, each written once', () => {
  expect(LONG.split('\n').length).toBeGreaterThan(80);
  const { shown } = play(LONG, { rows: 24 });
  expect(shown).toMatch(/^above 1\nabove 2\n\nAI: /);
  expect(shown).not.toMatch(/\*\*|\| --- \||CITATION/);
  expect(count(shown, 'AI:')).toBe(1);
  for (let n = 1; n <= 13; n++) {
    expect(count(shown, `Part ${n} says [${n}].`)).toBe(1);
    expect(count(shown, `row${n} `)).toBe(1);
  }
  expect(shown).toMatch(/1\. alpha[\s\S]*2\. beta[\s\S]*3\. gamma[\s\S]*end$/);
  expect(shown).toMatch(/\[1\]\.\n\n┌/);
  expect(shown).toMatch(/┘\n\nPart 2/);
});

test('only a block taller than the screen stays raw, what follows is formatted', () => {
  const code = `\`\`\`\n${'**raw**\n\n'.repeat(20)}\`\`\``;
  const { shown } = play(`**first**\n\n${code}\n\n**after** it\n\nand **last**`, { rows: 20 });
  expect(shown).toMatch(/^above 1\nabove 2\n\nAI: first\n\n```\n/);
  expect(count(shown, '**raw**')).toBe(20);
  expect(shown).toMatch(/```\n\nafter it\n\nand last$/);
});

test('a numbered list that arrives near the bottom keeps its numbers', () => {
  const { shown } = play(`${'text\n\n'.repeat(8)}${LIST}`, { rows: 22 });
  expect(shown).toMatch(/1\. alpha[\s\S]*2\. beta[\s\S]*3\. gamma/);
});

test('a correction after blocks were settled is announced, and erases nothing', () => {
  const { output, shown } = play(LONG, {
    rows: 24,
    after: (screen) => screen.replace(LONG, 'The **corrected** one.'),
  });
  const last = output.lastIndexOf('replaces');
  expect(output.slice(last)).not.toContain('\u001b[J\u001b');
  expect(shown).toMatch(/Part 1 says[\s\S]*replaces the text above[\s\S]*AI: The corrected one\.$/);
});

test('nothing is rewritten after another message, or a change of width', () => {
  for (const after of [
    (screen: ReturnType<typeof createChatRenderer>) => screen.interrupt(),
    () => set('columns', 30),
  ])
    expect(play('**a**', { after }).output).not.toContain('\u001b[J');
});

test('a file or a pipe receives the text of the server', () => {
  const { output } = play(ANSWER, { terminal: false });
  expect(stripVTControlCharacters(output)).toContain(ANSWER);
});

test('controls are cleaned before formatting', () => {
  const { output } = play('**a** \u001b]52;c;ZXZpbA==\u0007\u001b[2Jb');
  expect(output).not.toContain('\u001b]');
  expect(output).not.toContain('\u001b[2J');
});

test('a replaced answer leaves nothing of a wrapped draft', () => {
  const { shown } = play('draft '.repeat(20), {
    columns: 20,
    after: (screen) => screen.replace('draft '.repeat(20), 'The **final** one.'),
  });
  expect(shown).toBe('above 1\nabove 2\n\nAI: The final one.');
});

test('blocks are whole lines, and a list waits to see whether it goes on', () => {
  const text = '# T\n\ntext\n| a |\n| - |\n\n1. x\n\n2. y\n\n```\ncode\n\nmore\n```\nend';
  const blocks = markdownBlocks(text);
  expect(blocks.join('')).toBe(text);
  for (const block of blocks.slice(0, -1)) expect(block.endsWith('\n')).toBe(true);
  for (const next of ['', '2', '2.', '-'])
    expect(markdownBlocks(`1. x\n\n${next}`)).toHaveLength(1);
  expect(markdownBlocks('1. x\n\nThen')).toHaveLength(2);
});

test('a single long line cannot push finished blocks out of reach unformatted', () => {
  set('isTTY', true);
  set('columns', 20);
  set('rows', 12);
  let output = '';
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    output += String(chunk);
    return true;
  });
  const screen = createChatRenderer({ start: vi.fn(), stop: vi.fn(), phase: vi.fn() });
  screen.token('**a**\n\n**b**\n\n');
  screen.token('long '.repeat(60));
  screen.finish();
  vi.mocked(process.stdout.write).mockRestore();
  expect(stripVTControlCharacters(screenOf(output, 20, 12))).toMatch(/AI: a\n\n\*\*b\*\*\n\nlong/);
});

test('styles a tight list and wraps it before the edge of the screen', () => {
  const item = 'point assez long pour passer à la ligne dans un petit terminal';
  const { shown } = play(`- **Un** ${item}\n- Deux [📄 CITATION 7]\n  - **Trois** ${item}\n`, {
    columns: 60,
  });
  // A word cut by the terminal would come back in two pieces.
  expect(shown.replace(/\s+/g, ' ')).toContain(`* Un ${item} * Deux [7] * Trois ${item}`);
});

const filler = 'text\n\n'.repeat(20);

test.each([
  [
    'defined before',
    `[doc]: https://example.com/lease\n\n${filler}Read [the lease][doc].\n\n${filler}end`,
  ],
  [
    'defined after',
    `Read [the lease][doc].\n\n${filler}[doc]: https://example.com/lease\n\n${filler}end`,
  ],
])('a link whose address is in another block keeps it: %s', (_name, answer) => {
  const { shown } = play(answer, { rows: 12 });
  expect(shown).toContain('https://example.com/lease');
  if (_name === 'defined before') expect(shown).toContain('the lease (https://example.com/lease)');
});

test('a block far taller than the screen is not analyzed again at every line', () => {
  lexed.calls = 0;
  const { shown } = play(`\`\`\`\n${'code\n'.repeat(600)}\`\`\`\n\n**after**`, { rows: 20 });
  expect(lexed.calls).toBeLessThan(90);
  expect(shown).toMatch(/```\n\nafter$/);
});

test('an emoji with a variation selector takes one cell or two, according to the terminal', () => {
  expect(rowsOf('ab❤️', 8)).toBe(1);
  expect(rowsOf(`${'❤️'.repeat(6)}`, 8)).toBeUndefined();
  // The two readings do not give the same rows: nothing is erased.
  expect(play(`**a** ${'☀️'.repeat(8)}`, { columns: 20 }).output).not.toContain('\u001b[J');
  expect(play('**a** ✈️', { columns: 20 }).output).toContain('\u001b[J');
});

const parts = Array.from({ length: 30 }, (_, i) => `**Part ${i}**\n\n`).join('');

test.each([
  ['code, then a blank line', `\`\`\`\n${'code\n'.repeat(600)}\`\`\`\n\n${parts}`],
  ['code, then text at once', `\`\`\`\n${'code\n'.repeat(600)}\`\`\`\n${parts}`],
  ['a paragraph', `${'words\n'.repeat(600)}\n${parts}`],
])('only the very tall block stays raw: %s', (_name, answer) => {
  lexed.calls = 0;
  const { shown } = play(answer, { rows: 24 });
  expect(shown).not.toContain('**Part');
  expect(count(shown, 'Part 0\n')).toBe(1);
  expect(lexed.calls).toBeLessThan(140);
});

test('a very tall list with blank lines is not analyzed at every item', () => {
  lexed.calls = 0;
  play('- item\n\n'.repeat(400), { rows: 24 });
  expect(lexed.calls).toBeLessThan(100);
});

test('the rewritten text keeps the numbers, boxes and words of the answer', () => {
  const render = (text: string) => stripVTControlCharacters(renderMarkdownText(text)).trimEnd();
  expect(render('7. Resume\n8. Verify')).toMatch(/7\. Resume\n +8\. Verify/);
  expect(render('3. a\n\n4. b')).toMatch(/3\. a\n+ +4\. b/);
  expect(render('1. a\n   - b\n   - c\n2. d')).toMatch(/1\. a\n +\* b\n +\* c\n +2\. d/);
  expect(render('- [x] done\n- [ ] todo')).toMatch(/\* \[X\] +done\n +\* \[ \] +todo/);
  expect(render('- [x] done')).not.toMatch(/\[X\].*\[X\]/);
  expect(render('type :smile: here')).toBe('type :smile: here');
  expect(render('- a\n\n  ```\n  x\n\n  y\n  ```')).toMatch(/x\n *\n +y/);
});

test('a list frozen in the middle of the answer keeps its start', () => {
  const { shown } = play(`${'text\n\n'.repeat(20)}7. Resume\n8. Verify\n\n${parts}`, { rows: 12 });
  expect(shown).toMatch(/7\. Resume\n +8\. Verify/);
});

test('headings right after the closing fence of a very tall block are formatted', () => {
  const headings = Array.from({ length: 30 }, (_, i) => `## **Head ${i}**\n`).join('');
  const { shown } = play(`\`\`\`\n${'code\n'.repeat(600)}\`\`\`\n${headings}`, { rows: 24 });
  expect(shown).not.toContain('**Head');
});

test('blank lines inside a very tall code block do not ask for an analysis each', () => {
  lexed.calls = 0;
  play(`\`\`\`\n${'code\n\n'.repeat(400)}\`\`\``, { rows: 24 });
  expect(lexed.calls).toBeLessThan(100);
});
