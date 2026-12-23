import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { UploadServer } from './helpers/upload-server';

const home = vi.hoisted(() => ({ folder: '' }));
vi.mock('../utils/config', async (original) => ({
  ...(await original<typeof import('../utils/config')>()),
  getConfigPath: () => path.join(home.folder, '.deposium', 'config.json'),
}));

import { MCPClient } from '../client/mcp-client';
import { collectFiles, countPages, fingerprint } from '../utils/upload-files';
import { lockUploads, UploadJournal } from '../utils/upload-journal';
import { runUpload, settleUnconfirmed, stillOnServer } from '../utils/upload-run';

let server: UploadServer;
let url: string;
let docs: string;
const waits: number[] = [];

beforeEach(async () => {
  home.folder = await mkdtemp(path.join(os.tmpdir(), 'cli-upload-'));
  docs = path.join(home.folder, 'docs');
  await mkdir(docs);
  server = new UploadServer();
  url = await server.start();
  waits.length = 0;
});
afterEach(async () => {
  await server.stop();
  await rm(home.folder, { recursive: true, force: true });
});

async function writeNotes(total: number): Promise<string[]> {
  const names = Array.from({ length: total }, (_, i) => `note-${String(i).padStart(3, '0')}.md`);
  await Promise.all(names.map((name) => writeFile(path.join(docs, name), `Content of ${name}`)));
  return names;
}

async function send(options: { maxCostCents?: number } = {}) {
  const { files } = await fingerprint((await collectFiles([docs])).files);
  const client = new MCPClient(url, 'key', { maxRetries: 0 });
  const journal = UploadJournal.open({ server: url });
  const run = {
    client,
    journal,
    ...options,
    sleep: async (ms: number) => void waits.push(ms),
  };
  const known = await stillOnServer(files, run);
  const settled = await settleUnconfirmed(files, run);
  const done = new Set([...known, ...settled].map(({ file }) => file.key));
  return runUpload(
    files.filter((file) => !done.has(file.key)),
    run
  );
}

test('sends any number of files, ten at a time, and nothing the second time', async () => {
  const names = await writeNotes(25);
  const first = await send();
  expect(server.uploads.map((upload) => upload.files.length)).toEqual([10, 10, 5]);
  expect(server.names()).toEqual(names);
  expect(first).toMatchObject({ costCents: 25 * 12, failed: [], notSent: [] });
  expect((await send()).sent).toEqual([]);
  expect(server.uploads).toHaveLength(3);
});

test('a cut in the middle of a batch leaves no missing file and no double', async () => {
  const names = await writeNotes(25);
  server.cutAfter = 4;
  const outcome = await send();
  expect(outcome.stopped).toBeUndefined();
  expect(outcome.sent).toHaveLength(25);
  expect(server.names()).toEqual(names);
  // It waited for the server to finish the cut request before sending the rest.
  expect(waits.filter((ms) => ms === 15_000)).toHaveLength(2);
});

test('a proxy error after the files were stored does not send them again', async () => {
  const names = await writeNotes(10);
  server.cutAfter = 10;
  expect((await send()).sent).toHaveLength(10);
  expect(server.uploads).toHaveLength(1);
  expect(server.names()).toEqual(names);
});

test('a server that stays away stops the run, and the next one continues', async () => {
  const names = await writeNotes(15);
  for (let i = 0; i < 9; i++) server.replies.push({ status: 503, body: {} });
  const outcome = await send();
  expect(outcome).toMatchObject({ sent: [], stopped: { reason: 'connection' } });
  expect(outcome.notSent).toHaveLength(15);
  server.replies.length = 0;
  expect((await send()).sent).toHaveLength(15);
  expect(server.names()).toEqual(names);
});

test('waits as long as a rate limit asks', async () => {
  await writeNotes(1);
  server.replies.push({ status: 429, body: {}, headers: { 'Retry-After': '40' } });
  expect((await send()).sent).toHaveLength(1);
  expect(waits).toEqual([40_000]);
});

test('stops when credits run out and continues once there are more', async () => {
  const names = await writeNotes(25);
  server.balance = 10 * 12;
  const outcome = await send();
  expect(outcome).toMatchObject({ stopped: { reason: 'credits' }, costCents: 120 });
  expect(outcome.notSent).toHaveLength(15);
  server.balance = 10_000;
  expect((await send()).sent).toHaveLength(15);
  expect(server.names()).toEqual(names);
});

test('never spends more than the limit', async () => {
  await writeNotes(25);
  const outcome = await send({ maxCostCents: 200 });
  expect(outcome).toMatchObject({ stopped: { reason: 'budget' }, costCents: 120 });
  expect(server.uploads.map((upload) => upload.options.max_cost_cents)).toEqual([200, 80]);
});

test('one refused file does not hold back the others', async () => {
  const names = await writeNotes(25);
  server.refusedName = names[3];
  const outcome = await send();
  expect(outcome.failed.map(({ file, error }) => [file.name, error])).toEqual([
    [names[3], 'Batch upload failed (400): Validation failed bad file'],
  ]);
  expect(server.names()).toEqual(names.filter((name) => name !== names[3]));
  // One by one for that batch only.
  expect(server.uploads.map((upload) => upload.files.length)).toEqual([
    10,
    ...Array<number>(10).fill(1),
    10,
    5,
  ]);
});

test('gives up when the server refuses everything', async () => {
  await writeNotes(60);
  for (let i = 0; i < 99; i++) server.replies.push({ status: 400, body: { error: 'No' } });
  const outcome = await send();
  expect(outcome.stopped?.reason).toBe('errors');
  expect(outcome.failed).toHaveLength(20);
});

test('sends again a document deleted from the server, and an edited file', async () => {
  const names = await writeNotes(3);
  await send();
  server.documents.splice(0, 1);
  await writeFile(path.join(docs, names[2]), 'New content');
  expect((await send()).sent.map(({ file }) => file.name)).toEqual([names[0], names[2]]);
});

test('a line cut by a crash does not lose the journal', async () => {
  await writeNotes(2);
  await send();
  const folder = path.join(home.folder, '.deposium', 'uploads');
  const file = path.join(folder, (await readdir(folder)).find((f) => f.endsWith('.jsonl')) ?? '');
  await writeFile(file, `${await readFile(file, 'utf8')}{"state":"sen`);
  expect(UploadJournal.open({ server: url }).sent.size).toBe(2);
  expect((await send()).sent).toEqual([]);
});

test('one upload at a time, and a lock left by a dead process is ignored', async () => {
  const unlock = lockUploads();
  expect(() => lockUploads()).toThrow('Another upload is running');
  unlock();
  await writeFile(path.join(home.folder, '.deposium', 'uploads', 'lock'), '999999999');
  lockUploads()();
});

test('a folder gives its documents; what is left out is said', async () => {
  await mkdir(path.join(docs, 'sub'));
  await writeFile(path.join(docs, 'a.md'), 'same');
  await writeFile(path.join(docs, 'sub', 'a.md'), 'same');
  await writeFile(path.join(docs, 'sub', 'b.txt'), 'b');
  await writeFile(path.join(docs, 'photo.png'), 'x');
  await writeFile(path.join(docs, 'empty.md'), '');
  await writeFile(path.join(docs, 'big.pdf'), Buffer.alloc(10 * 1024 * 1024 + 1));
  const found = await collectFiles([docs, path.join(docs, 'a.md')]);
  const { files, skipped } = await fingerprint(found.files);
  expect(files.map((file) => file.name)).toEqual(['a.md', 'b.txt']);
  expect(
    [...found.skipped, ...skipped]
      .map(({ path: file, reason }) => [path.basename(file), reason])
      .sort()
  ).toEqual([
    ['a.md', 'duplicate'],
    ['big.pdf', 'too_large'],
    ['empty.md', 'empty'],
    ['photo.png', 'format'],
  ]);
});

test.skipIf(process.platform === 'win32')(
  'a folder never sends a linked outside file',
  async () => {
    await writeFile(path.join(home.folder, 'secret.txt'), 'private');
    await symlink(path.join(home.folder, 'secret.txt'), path.join(docs, 'link.txt'));
    const { files, skipped } = await collectFiles([docs]);
    expect(files).toEqual([]);
    expect(skipped).toEqual([{ path: path.join(docs, 'link.txt'), reason: 'outside_link' }]);
  }
);

/** Three blank pages, without a cross-reference table: PDF.js rebuilds it. */
const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Count 3/Kids[3 0 R 4 0 R 5 0 R]>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>endobj
4 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>endobj
5 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>endobj
trailer<</Root 1 0 R>>
%%EOF`;

test('counts the pages of a PDF, and leaves a damaged one to the server', async () => {
  await writeFile(path.join(docs, 'good.pdf'), PDF);
  await writeFile(path.join(docs, 'broken.pdf'), 'not a PDF');
  const { files } = await fingerprint((await collectFiles([docs])).files);
  const counted = await countPages(files);
  expect(counted.map(({ name, pages }) => [name, pages])).toEqual([
    ['broken.pdf', undefined],
    ['good.pdf', 3],
  ]);
});

function cli(...args: string[]) {
  const child = spawn(
    process.execPath,
    [path.resolve('node_modules/tsx/dist/cli.mjs'), path.resolve('src/cli.ts'), ...args],
    {
      env: {
        PATH: process.env.PATH,
        HOME: home.folder,
        USERPROFILE: home.folder,
        DEPOSIUM_API_KEY: 'dep_live_test',
        DEPOSIUM_URL: url.replace('127.0.0.1', 'localhost'),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => (stdout += chunk));
  child.stderr.on('data', (chunk) => (stderr += chunk));
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) =>
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  );
}

test('the command prints plain JSON, asks before a large upload and exits 1 on a refusal', async () => {
  const names = await writeNotes(12);
  await writeFile(path.join(docs, 'good.pdf'), PDF);
  const plan = await cli('files', 'upload', docs, '--dry-run', '--format', 'json');
  expect(plan.code).toBe(0);
  expect(JSON.parse(plan.stdout)).toMatchObject({ estimate: { pages: 15, cost_cents: 180 } });

  const unconfirmed = await cli('files', 'upload', docs, '--format', 'json');
  expect(unconfirmed).toMatchObject({ code: 1, stdout: '' });
  expect(unconfirmed.stderr).toContain('--yes');
  expect(server.uploads).toEqual([]);

  server.refusedName = names[0];
  const sent = await cli('files', 'upload', docs, '--yes', '--format', 'json');
  expect(sent.code).toBe(1);
  const result = JSON.parse(sent.stdout);
  expect(result.sent).toHaveLength(12);
  expect(result.failed).toHaveLength(1);
}, 30_000);

test('upload-batch still works, and does without a price from an older server', async () => {
  await writeNotes(2);
  server.estimates = false;
  const { code, stdout } = await cli('upload-batch', `${docs}/*.md`);
  expect(code).toBe(0);
  expect(stdout).toContain('2 file(s) sent');
  expect(stdout).toContain('does not give it before');
}, 30_000);
