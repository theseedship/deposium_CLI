/**
 * Choose what to import from the menu: walk through folders, or paste a path.
 *
 * @module utils/pick-folder
 */
import { readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import inquirer from 'inquirer';
import { tr } from './i18n';
import { menuPageSize } from './menu-layout';
import { terminalText } from './terminal-text';
import { extensionOf, isAcceptedFormat } from './upload-files';

/** A path as a terminal gives it: dragged and dropped, quoted, or with `~`. */
export function cleanPath(typed: string): string {
  const value = typed.trim();
  const quoted = /^(['"])(.*)\1$/.exec(value);
  const plain = quoted
    ? quoted[2]
    : process.platform === 'win32'
      ? value
      : value.replace(/\\(.)/g, '$1');
  return plain === '~' || plain.startsWith('~/') ? path.join(os.homedir(), plain.slice(1)) : plain;
}

async function look(folder: string): Promise<{ folders: string[]; files: number }> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const visible = entries.filter(({ name }) => !name.startsWith('.') && name !== 'node_modules');
  return {
    folders: visible
      .filter((entry) => entry.isDirectory())
      .map(({ name }) => name)
      .sort((a, b) => a.localeCompare(b)),
    files: visible.filter((entry) => entry.isFile() && isAcceptedFormat(extensionOf(entry.name)))
      .length,
  };
}

/** The folder or file to import, or `undefined` to go back. */
export async function pickFolder(start = process.cwd()): Promise<string | undefined> {
  let folder = path.resolve(start);
  while (true) {
    const { folders, files } = await look(folder);
    const { choice } = await inquirer.prompt<{ choice: string }>([
      {
        type: 'select',
        name: 'choice',
        loop: false,
        pageSize: menuPageSize(folders.length + 4, 'catalogue'),
        message: tr('What do you want to import? {0}', terminalText(folder)),
        choices: [
          {
            value: 'this',
            name: tr('✔ This folder and its subfolders ({0} document(s) directly in it)', files),
          },
          { value: 'type', name: tr('⌨ Type or paste a path (file or folder)') },
          ...(path.dirname(folder) === folder
            ? []
            : [{ value: 'up', name: tr('↑ Parent folder') }]),
          ...folders.map((name) => ({ value: `/${name}`, name: `📁 ${terminalText(name)}` })),
          { value: 'back', name: tr('Back') },
        ],
      },
    ]);
    if (choice === 'back') return undefined;
    if (choice === 'this') return folder;
    if (choice === 'up') folder = path.dirname(folder);
    else if (choice === 'type') {
      const { typed } = await inquirer.prompt<{ typed: string }>([
        { type: 'input', name: 'typed', message: tr('Path (empty to go back):') },
      ]);
      if (typed.trim()) return path.resolve(folder, cleanPath(typed));
    } else folder = path.join(folder, choice.slice(1));
  }
}
