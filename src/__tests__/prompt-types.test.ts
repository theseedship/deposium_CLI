/** Prompt types are plain strings: a type removed by Inquirer only fails when the prompt opens. */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import inquirer from 'inquirer';
import { expect, test } from 'vitest';

const src = path.resolve(__dirname, '..');

test('every prompt type used by the CLI exists in the installed Inquirer', () => {
  // `input` is also a chat field type and `text`/`choice` never reach Inquirer.
  const known = Object.keys(
    (inquirer.prompt as unknown as { prompts: Record<string, unknown> }).prompts
  );
  expect(known).toContain('select');
  const used = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.startsWith('__tests__'))
    .map((file) => readFileSync(path.join(src, file), 'utf8'))
    .filter((source) => source.includes("from 'inquirer'"))
    .flatMap((source) => [...source.matchAll(/\btype: '(\w+)',\s+name:/g)].map((m) => m[1]));
  expect(used).toContain('confirm');
  expect(used.filter((type) => !known.includes(type))).toEqual([]);
});
