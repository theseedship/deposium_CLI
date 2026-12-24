import { PassThrough } from 'stream';
import inquirer from 'inquirer';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';
import { initializeLanguage } from '../utils/i18n';
import { localizePrompts } from '../utils/prompt-language';

type Ask = (config: object, streams: object) => Promise<unknown>;

/** Ask one question to the real library, type `keys`, and give its answer and its screen. */
async function ask(type: string, config: object, keys: string) {
  const input = new PassThrough();
  const output = new PassThrough();
  let screen = '';
  output.on('data', (chunk) => (screen += String(chunk)));
  const answer = (inquirer.prompt.prompts[type] as Ask)(config, { input, output });
  await new Promise((resolve) => setTimeout(resolve, 20));
  input.write(keys);
  return { answer: await answer, screen };
}

describe('questions in the chosen language', () => {
  beforeAll(localizePrompts);
  afterEach(() => initializeLanguage(undefined, undefined, {}));

  test.each([
    ['oui\n', true],
    ['o\n', true],
    ['y\n', true],
    ['non\n', false],
    ['\n', false],
  ])('a French confirmation understands %j', async (keys, expected) => {
    initializeLanguage('fr', undefined, {});
    const { answer, screen } = await ask(
      'confirm',
      { message: 'Supprimer ?', default: false },
      keys
    );
    expect(answer).toBe(expected);
    expect(screen).toContain('o/N');
  });

  test('the keys below a menu follow the language, even after a change', async () => {
    const menu = { message: 'Menu', choices: ['a', 'b'] };
    initializeLanguage('fr', undefined, {});
    const french = await ask('select', menu, '\n');
    expect(french.answer).toBe('a');
    expect(french.screen).toContain('naviguer');
    expect(french.screen).toContain('choisir');
    initializeLanguage('en', undefined, {});
    expect((await ask('select', menu, '\n')).screen).toContain('navigate');
  });
});
