import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

const upload = vi.hoisted(() => vi.fn());
const home = vi.hoisted(() => ({ folder: '' }));
vi.mock('../../utils/config', async (original) => ({
  ...(await original<typeof import('../../utils/config')>()),
  getConfigPath: () => `${home.folder}/.deposium/config.json`,
}));
vi.mock('../../utils/command-helpers', async (original) => ({
  ...(await original<typeof import('../../utils/command-helpers')>()),
  initializeCommand: async () => ({
    client: {
      uploadBatch: upload,
      estimateUpload: async () => undefined,
      listDocuments: async () => ({ items: [] }),
      listSpaces: async () => [{ id: '11111111-1111-4111-8111-111111111111', name: 'Contracts' }],
    },
    baseUrl: 'https://example.invalid',
  }),
  withErrorHandling: (action: (...args: unknown[]) => Promise<void>) => action,
}));

// Keep glob, stat and the command's file resolver real. Only the upload transport
// is replaced: the recursive match must reach it as absolute files, not folders.
import { uploadBatchCommand } from '../../commands/upload-batch';
import { collectFiles } from '../../utils/upload-files';

const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Count 3/Kids[3 0 R 4 0 R 5 0 R]>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>endobj
4 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>endobj
5 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>endobj
trailer<</Root 1 0 R>>
%%EOF`;

let fixture: string | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  if (fixture) await rm(fixture, { recursive: true, force: true });
});

it('recursively matches real PDF files, including paths with spaces, and excludes matching directories', async () => {
  fixture = await mkdtemp(path.join(os.tmpdir(), 'deposium-glob-contract-'));
  home.folder = fixture;
  const nested = path.join(fixture, 'nested folder');
  await mkdir(nested);
  await mkdir(path.join(fixture, 'directory.pdf'));
  const first = path.join(fixture, 'first.pdf');
  const second = path.join(nested, 'second.pdf');
  await writeFile(first, `${PDF}% first`);
  await writeFile(second, `${PDF}% second`);
  await writeFile(path.join(fixture, 'excluded.txt'), 'not a PDF match');
  upload.mockResolvedValue({
    batch_id: 'fixture',
    status: 'completed',
    files: [
      { name: 'first.pdf', status: 'uploaded', file_id: 1 },
      { name: 'second.pdf', status: 'uploaded', file_id: 2 },
    ],
    total_size_mb: 0,
    total_cost_cents: 1,
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const pattern = `${fixture.split(path.sep).join('/')}/**/*.pdf`;

  await uploadBatchCommand.parseAsync(['node', 'test', pattern, '--space', 'Contracts']);

  expect(upload).toHaveBeenCalledTimes(1);
  const files = upload.mock.calls[0]?.[0] as Array<{
    path: string;
    name: string;
    mimeType: string;
  }>;
  expect(files.map((file) => file.path).sort()).toEqual([first, second].sort());
  expect(files.every((file) => path.isAbsolute(file.path))).toBe(true);
  expect(files.every((file) => file.mimeType === 'application/pdf')).toBe(true);
  expect(upload.mock.calls[0]?.[1]).toMatchObject({
    spaceId: '11111111-1111-4111-8111-111111111111',
  });
});

it.skipIf(process.platform === 'win32')(
  'a pattern never uploads a file linked from outside its folder',
  async () => {
    fixture = await mkdtemp(path.join(os.tmpdir(), 'deposium-link-contract-'));
    const folder = path.join(fixture, 'archive');
    const outside = path.join(fixture, 'private');
    await mkdir(folder);
    await mkdir(outside);
    await writeFile(path.join(outside, 'secret.txt'), 'private');
    await writeFile(path.join(folder, 'own.txt'), 'own');
    await symlink(path.join(outside, 'secret.txt'), path.join(folder, 'linked.txt'));
    await symlink(outside, path.join(folder, 'dir'));
    await symlink(path.join(folder, 'own.txt'), path.join(folder, 'inside.txt'));
    const sent = async (pattern: string) =>
      (await collectFiles([pattern])).files.map((file) => file.name).sort();
    expect(await sent(`${folder}/{*,*/*}.txt`)).toEqual(['inside.txt', 'own.txt']);
    // No folder in the pattern: the current one is the limit.
    vi.spyOn(process, 'cwd').mockReturnValue(folder);
    expect(await sent('*.txt')).toEqual(['inside.txt', 'own.txt']);
    // A name that merely starts with two dots is inside.
    await mkdir(path.join(folder, '..reports'));
    await writeFile(path.join(folder, '..reports', 'r.txt'), 'report');
    expect(await sent(`${folder}/{..reports,none}/*.txt`)).toEqual(['r.txt']);
    // Braces and escapes are read as glob reads them.
    const special = path.join(folder, 'data[1]');
    await mkdir(special);
    await writeFile(path.join(special, 's.txt'), 'special');
    await symlink(path.join(outside, 'secret.txt'), path.join(special, 'linked.txt'));
    expect(await sent(`${folder}/data\\[1\\]/*.txt`)).toEqual(['s.txt']);
    expect(await sent(`{${folder}/..reports,${folder}/data\\[1\\]}/*.txt`)).toEqual([
      'r.txt',
      's.txt',
    ]);
    // Named explicitly: the user's own choice.
    expect(await sent(`${folder}/linked.txt`)).toEqual(['linked.txt']);
  }
);
