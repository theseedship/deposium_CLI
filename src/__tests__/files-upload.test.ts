import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { waitUntilReady } from '../utils/upload-wait';
import { UploadServer } from './helpers/upload-server';

const home = vi.hoisted(() => ({ folder: '' }));
vi.mock('../utils/config', async (original) => ({
  ...(await original<typeof import('../utils/config')>()),
  getConfigPath: () => path.join(home.folder, '.deposium', 'config.json'),
}));

import { MCPClient } from '../client/mcp-client';
import { totalSize } from '../utils/upload-report';
import { collectFiles, fingerprint, inspectFiles } from '../utils/upload-files';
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

async function send({ resend, ...options }: { maxCostCents?: number; resend?: boolean } = {}) {
  const { files } = await fingerprint((await collectFiles([docs])).files);
  const client = new MCPClient(url, 'key', { maxRetries: 0 });
  const journal = UploadJournal.open({ server: url });
  const run = {
    client,
    journal,
    ...options,
    sleep: async (ms: number) => void waits.push(ms),
  };
  if (resend) return runUpload(files, run);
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
  expect(waits.filter((ms) => ms === 15_000)).toHaveLength(8);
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

test('files recovered after a cut count towards the limit', async () => {
  await writeNotes(20);
  server.cutAfter = 10;
  const outcome = await send({ maxCostCents: 120 });
  expect(outcome).toMatchObject({ stopped: { reason: 'budget' }, costCents: 120, pages: 10 });
  expect(server.documents).toHaveLength(10);
  expect(outcome.notSent).toHaveLength(10);
});

test('stops under a limit when the price of recovered files is unknown', async () => {
  await writeNotes(20);
  server.estimates = false;
  server.cutAfter = 4;
  const outcome = await send({ maxCostCents: 1000 });
  expect(outcome).toMatchObject({ stopped: { reason: 'budget' } });
  expect(outcome.sent).toHaveLength(4);
  expect(outcome.notSent).toHaveLength(16);
  expect(server.documents).toHaveLength(4);
});

test('a slow server that is still storing files gets no second copy', async () => {
  const names = await writeNotes(3);
  const { files } = await fingerprint((await collectFiles([docs])).files);
  const client = new MCPClient(url, 'key', { maxRetries: 0 });
  let waited = 0;
  server.cutAfter = 2;
  const outcome = await runUpload(files, {
    client,
    journal: UploadJournal.open({ server: url }),
    sleep: async (ms) => {
      waited += ms;
      // The third file of the cut request lands 90 seconds after the cut.
      if (waited - ms < 90_000 && waited >= 90_000)
        await client.uploadBatch(files.slice(2), { spaceId: undefined });
    },
  });
  expect(outcome.sent).toHaveLength(3);
  expect(server.names()).toEqual(names);
});

test('a balance the server cannot read is retried without looking for stored files', async () => {
  await writeNotes(1);
  server.replies.push({ status: 503, body: { code: 'BALANCE_UNAVAILABLE' } });
  expect((await send()).sent).toHaveLength(1);
  expect(waits).toEqual([2_000]);
});

test('a file edited after the plan is not sent, even at the same size', async () => {
  const names = await writeNotes(2);
  const { files } = await fingerprint((await collectFiles([docs])).files);
  await writeFile(path.join(docs, names[0]), 'content of note-000.md');
  const outcome = await runUpload(files, {
    client: new MCPClient(url, 'key', { maxRetries: 0 }),
    journal: UploadJournal.open({ server: url }),
  });
  expect(outcome.failed.map(({ file }) => file.name)).toEqual([names[0]]);
  expect(server.names()).toEqual([names[1]]);
});

test('names every path without a file, before anything is sent', async () => {
  await writeNotes(1);
  const missing = path.join(home.folder, 'missing.md');
  await expect(collectFiles([docs, missing, './nope/*.pdf'])).rejects.toThrow(
    `${missing} ./nope/*.pdf`
  );
});

test('files with the same name and size are never mixed up after a cut', async () => {
  for (const [folder, content] of [
    ['a', 'AAAA'],
    ['b', 'BBBB'],
  ]) {
    await mkdir(path.join(docs, folder));
    await writeFile(path.join(docs, folder, 'report.md'), content);
  }
  server.cutAfter = 2;
  const { sent } = await send();
  expect(server.uploads.map(({ files }) => files.length)).toEqual([1, 1]);
  expect(sent.map(({ file, id }) => [path.basename(path.dirname(file.path)), id])).toEqual([
    ['a', '1'],
    ['b', '2'],
  ]);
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
  // Just created by another process, its number not written yet.
  await writeFile(path.join(home.folder, '.deposium', 'uploads', 'lock'), '');
  expect(() => lockUploads()).toThrow('Another upload is running');
  // Another process is clearing the lock of a killed one.
  await writeFile(path.join(home.folder, '.deposium', 'uploads', 'lock'), '999999999');
  await writeFile(path.join(home.folder, '.deposium', 'uploads', 'lock.clearing'), '');
  expect(() => lockUploads()).toThrow('Another upload is running');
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
describe('with a server that knows upload keys', () => {
  beforeEach(() => {
    server.knowsKeys = true;
  });

  test('a cut costs no waiting, no missing file and no double', async () => {
    await writeNotes(25);
    server.cutAfter = 4;
    const outcome = await send();

    expect(outcome.sent).toHaveLength(25);
    expect(new Set(server.names()).size).toBe(25);
    expect(server.documents).toHaveLength(25);
    // Only the pause before a new attempt: no two minutes of silence to wait for.
    expect(waits).toEqual([2_000]);
    expect(outcome.costCents).toBe(25 * 12);
  });

  test('waits for the files a slow server is still storing, however long', async () => {
    await writeNotes(10);
    server.cutAfter = 3;
    server.storesLater = 40;
    const outcome = await send();

    expect(outcome.sent).toHaveLength(10);
    expect(server.documents).toHaveLength(10);
    expect(server.uploads).toHaveLength(1);
    expect(server.balance).toBe(100_000 - 10 * 12);
  });

  test('keeps the key of a lost file through a refusal, and gives a new one to --resend', async () => {
    await writeNotes(1);
    server.replies.push({ status: 502, body: '' }, { status: 429, body: { error: 'slow down' } });
    await send();

    const keys = server.uploads.map(({ files }) => files[0].upload_key);
    expect(keys).toHaveLength(3);
    // The lost request may still arrive after the refusal: one key, one copy.
    expect(new Set(keys).size).toBe(1);
    expect(server.documents).toHaveLength(1);

    await send({ resend: true });
    expect(server.uploads.at(-1)?.files[0].upload_key).not.toBe(keys[0]);
    expect(server.documents).toHaveLength(2);
  });

  test('reports the files still being stored when the limit is reached', async () => {
    const [kept, busy] = await writeNotes(2);
    server.replies.push({
      status: 200,
      body: {
        batch_id: 'b',
        status: 'completed',
        total_cost_cents: 0,
        files: [
          { name: kept, status: 'uploaded', file_id: 7, already_uploaded: true },
          { name: busy, status: 'pending', code: 'UPLOAD_IN_PROGRESS' },
        ],
      },
    });
    const outcome = await send({ maxCostCents: 12 });
    expect(outcome.sent.map(({ id }) => id)).toEqual(['7']);
    expect(outcome.notSent.map(({ name }) => name)).toEqual([busy]);
    expect(outcome.stopped?.reason).toBe('budget');
  });

  test('compares names and sizes when the server has forgotten the keys', async () => {
    const [name] = await writeNotes(1);
    const { files } = await fingerprint((await collectFiles([docs])).files);
    const monthAgo = Date.now() - 31 * 24 * 3_600_000;
    vi.spyOn(Date, 'now').mockReturnValueOnce(monthAgo);
    UploadJournal.open({ server: url }).sending(files, undefined);
    server.documents.push({
      ...{ id: 1, file_name: name, size: files[0].size, space_id: null, folder_id: null },
      ...{ doc_status: 'completed', created_at: new Date(monthAgo).toISOString() },
    });

    await send();
    expect(server.uploads).toEqual([]);
    expect(server.statusRequests).toBe(0);
  });

  test('comes back to a file the server says it is still storing', async () => {
    await writeNotes(2);
    server.replies.push({
      status: 207,
      body: {
        batch_id: 'b',
        status: 'failed',
        total_cost_cents: 0,
        files: [0, 1].map((n) => ({ name: `${n}`, status: 'pending', code: 'UPLOAD_IN_PROGRESS' })),
      },
    });
    const outcome = await send();
    expect(outcome.failed).toEqual([]);
    expect(outcome.sent).toHaveLength(2);
    expect(server.documents).toHaveLength(2);
  });
});

const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Count 3/Kids[3 0 R 4 0 R 5 0 R]>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>endobj
4 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>endobj
5 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 9 9]>>endobj
trailer<</Root 1 0 R>>
%%EOF`;

test('a few short notes never read as 0 MB', () => {
  expect(totalSize([{ size: 121 }, { size: 99 }])).toMatch(/^1\skB$/);
  expect(totalSize([{ size: 1024 * 1024 }])).toMatch(/^1\sMB$/);
  expect(totalSize([{ size: 1536 * 1024 }, { size: 1024 * 1024 }])).toMatch(/^2\.5\sMB$/);
});

test('opens each file: pages of a PDF, and what nobody can read is left out', async () => {
  await writeFile(path.join(docs, 'good.pdf'), PDF);
  await writeFile(path.join(docs, 'broken.pdf'), 'not a PDF');
  await writeFile(path.join(docs, 'secret.docx'), Buffer.from('d0cf11e0a1b11ae1', 'hex'));
  await writeFile(path.join(docs, 'renamed.xlsx'), 'a;b');
  await writeFile(path.join(docs, 'letter.docx'), Buffer.from('504b0304', 'hex'));
  const { files } = await fingerprint((await collectFiles([docs])).files);
  const { files: ready, skipped } = await inspectFiles(files);
  expect(ready.map(({ name, pages }) => [name, pages])).toEqual([
    ['good.pdf', 3],
    ['letter.docx', undefined],
  ]);
  expect(skipped.map((file) => [path.basename(file.path), file.reason])).toEqual([
    ['broken.pdf', 'unreadable'],
    ['renamed.xlsx', 'unreadable'],
    ['secret.docx', 'protected'],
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

describe('waiting for the end of the indexing', () => {
  beforeEach(() => {
    server.knowsKeys = true;
  });

  test('upload --wait ends when every file is ready, and says which one failed', async () => {
    await writeNotes(3);
    for (const id of ['1', '2', '3']) server.states.set(id, 'waiting');
    server.onStatus = () => {
      if (server.statusRequests !== 2) return;
      server.states.delete('1');
      server.states.delete('2');
      server.states.set('3', 'failed');
    };
    const sent = await cli('files', 'upload', docs, '--wait', '--format', 'json');
    expect(sent.code).toBe(1);
    const { indexing } = JSON.parse(sent.stdout);
    expect(indexing.files.map(({ state }: { state: string }) => state)).toEqual([
      'ready',
      'ready',
      'failed',
    ]);

    // The same command again sends nothing, and looks at the same files.
    server.states.clear();
    const again = await cli('files', 'upload', docs, '--wait');
    expect(again).toMatchObject({ code: 0 });
    expect(again.stdout).toContain('3 file(s) indexed');
    expect(server.uploads).toHaveLength(1);
  }, 40_000);

  test('does not wait for an indexing that will not start', async () => {
    await writeNotes(1);
    server.states.set('1', 'waiting');
    server.automaticIndexing = false;
    const { code, stdout } = await cli('files', 'upload', docs, '--wait');
    expect(code).toBe(1);
    expect(stdout).toContain('1 file(s) sent');
    expect(stdout).toContain('automatic indexing is off');
  }, 30_000);

  test('gives the IDs of the sent files even when the server cannot say their state', async () => {
    await writeNotes(1);
    server.knowsKeys = false;
    const { code, stdout, stderr } = await cli(
      ...['files', 'upload', docs, '--wait', '--format', 'json']
    );
    expect(code).toBe(1);
    expect(JSON.parse(stdout).sent).toHaveLength(1);
    expect(stderr).toContain('older version');
  }, 30_000);

  test('files status reads several files at once', async () => {
    await writeNotes(2);
    await send();
    server.states.set('2', 'indexing');
    server.statusRequests = 0;
    const seen = await cli('files', 'status', '1', '002', '2');
    expect(seen.code).toBe(0);
    expect(seen.stdout).toContain('being indexed');
    expect(server.statusRequests).toBe(1);

    const missing = await cli('files', 'status', '1', '99', '--format', 'json');
    expect(missing.code).toBe(1);
    expect(JSON.parse(missing.stdout).missing_ids).toEqual(['99']);

    const wrong = await cli('files', 'status', 'note.md');
    expect(wrong.code).toBe(1);
    expect(wrong.stderr + wrong.stdout).toContain('Not a document ID: note.md');
  }, 40_000);

  test('stops after the given time, and asks only for the files not ready', async () => {
    const asked: string[][] = [];
    const file = (id: string, state: 'ready' | 'indexing') => ({
      ...{ id, name: `${id}.md`, size: 1, pages: 1, space_id: null, state, doc_status: state },
    });
    let time = 0;
    const outcome = await waitUntilReady(
      {
        filesStatus: async ({ ids = [] }) => {
          asked.push(ids);
          return {
            files: ids.map((id) => file(id, id === '1' ? 'ready' : 'indexing')),
            missing_ids: [],
            uploads: [],
            automatic_indexing: true,
          };
        },
      },
      ['1', '2'],
      { timeoutMs: 20_000, now: () => time, sleep: async (ms) => void (time += ms) }
    );
    expect(outcome.stopped).toBe('timeout');
    expect(outcome.files.map(({ state }) => state)).toEqual(['ready', 'indexing']);
    expect(asked[0]).toEqual(['1', '2']);
    expect(asked.slice(1).every((ids) => ids.join() === '2')).toBe(true);
    // The whole time is used, and the state is read one last time at the end.
    expect(time).toBe(20_000);
  });
});

describe('nothing is sent or charged twice', () => {
  const SPACE = 'aaaaaaaa-1111-4111-8111-111111111111';

  test('one journal per destination, however its address and its ID are written', () => {
    UploadJournal.open({ server: 'https://app.test/', spaceId: SPACE.toUpperCase() }).confirm([
      { key: 'a', id: '1' },
    ]);
    for (const server of ['https://app.test', 'https://app.test/', 'https://APP.test:443'])
      expect(UploadJournal.open({ server, spaceId: SPACE }).sent.get('a')).toBe('1');
    expect(UploadJournal.open({ server: 'https://app.test' }).sent.size).toBe(0);
    expect(UploadJournal.open({ server: 'https://app.test/other', spaceId: SPACE }).sent.size).toBe(
      0
    );
  });

  test.each([
    ['https://app.test/', SPACE],
    ['https://app.test', SPACE.toUpperCase()],
  ])('the journal that version 3.5 kept for %s and %s is still read', async (server, spaceId) => {
    const name = createHash('sha256')
      .update(JSON.stringify([server, spaceId, '']))
      .digest('hex');
    const folder = path.join(home.folder, '.deposium', 'uploads');
    await mkdir(folder, { recursive: true });
    await writeFile(
      path.join(folder, `${name.slice(0, 32)}.jsonl`),
      '{"state":"sent","key":"old","id":"7"}\n{"state":"sending","key":"open","at":1}\n'
    );
    const journal = UploadJournal.open({ server, spaceId: spaceId.toLowerCase() });
    expect(journal.sent.get('old')).toBe('7');
    journal.confirm([{ key: 'open', id: '8' }]);
    const again = UploadJournal.open({ server, spaceId: spaceId.toLowerCase() });
    expect(again.unconfirmed.size).toBe(0);
    expect(again.sent.get('open')).toBe('8');
  });

  test('an ID that was written in mixed case leads to its former journal, then to the new one', async () => {
    const mixed = { spaceId: 'AaAaaaaa-1111-4111-8111-111111111111', folderId: 'BbB' };
    const folder = path.join(home.folder, '.deposium', 'uploads');
    await mkdir(folder, { recursive: true });
    const name = createHash('sha256')
      .update(JSON.stringify([url, mixed.spaceId, mixed.folderId]))
      .digest('hex');
    await writeFile(
      path.join(folder, `${name.slice(0, 32)}.jsonl`),
      '{"state":"sent","key":"old","id":"7"}\n{"state":"sending","key":"open","at":1,"uploadKey":"k"}\n'
    );
    const destination = { server: url, spaceId: SPACE, folderId: 'bbb' };
    expect(UploadJournal.open(destination).sent.size).toBe(0);
    expect(UploadJournal.open(destination, mixed).sent.get('old')).toBe('7');
    const later = UploadJournal.open(destination);
    expect(later.sent.get('old')).toBe('7');
    expect(later.unconfirmed.get('open')?.uploadKey).toBe('k');
    // Copied once, and never over what happened since.
    later.confirm([{ key: 'open', id: '8' }]);
    const again = UploadJournal.open(destination, mixed);
    expect(again.unconfirmed.size).toBe(0);
    expect(again.sent.get('open')).toBe('8');
    // The personal files are another destination.
    expect(UploadJournal.open({ server: url }).sent.size).toBe(0);
  });

  test('a file edited or removed between two attempts does not leave', async () => {
    const [edited, removed, kept] = await writeNotes(3);
    const post = vi.spyOn(MCPClient.prototype, 'uploadBatch').mockImplementationOnce(async () => {
      await writeFile(path.join(docs, edited), 'Another content');
      await rm(path.join(docs, removed));
      throw new TypeError('fetch failed');
    });
    const outcome = await send();
    post.mockRestore();
    expect(server.names()).toEqual([kept]);
    expect(outcome.failed.map(({ file: { name } }) => name).sort()).toEqual([edited, removed]);
    expect(outcome.stopped).toBeUndefined();
  });

  test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'a journal that can no longer be written stops the run, and what was stored is known',
    async () => {
      await writeNotes(15);
      const folder = path.join(home.folder, '.deposium', 'uploads');
      const setMode = async (mode: number) => {
        for (const name of await readdir(folder)) await chmod(path.join(folder, name), mode);
      };
      const real = MCPClient.prototype.uploadBatch;
      const post = vi
        .spyOn(MCPClient.prototype, 'uploadBatch')
        .mockImplementationOnce(async function (this: MCPClient, ...args) {
          await setMode(0o400);
          return real.apply(this, args);
        });
      const outcome = await send();
      post.mockRestore();
      expect(outcome.sent).toHaveLength(10);
      expect(outcome.notSent).toHaveLength(5);
      expect(outcome.stopped?.message).toContain('EACCES');
      expect(waits).toEqual([]);

      await setMode(0o600);
      expect((await send()).sent).toHaveLength(5);
      expect(server.names()).toHaveLength(15);
      expect(new Set(server.names()).size).toBe(15);
    }
  );

  test('stops when the server says for a quarter of an hour that it is storing', async () => {
    await writeNotes(1);
    const journal = UploadJournal.open({ server: url });
    const { files } = await fingerprint((await collectFiles([docs])).files);
    journal.sending(files, undefined);
    const uploads = [
      { upload_key: journal.unconfirmed.get(files[0].key)?.uploadKey, state: 'in_progress' },
    ];
    const state = vi
      .spyOn(MCPClient.prototype, 'filesStatus')
      .mockResolvedValue({ uploads } as never);
    const outcome = await send({ resend: true });
    state.mockRestore();
    expect(outcome.stopped).toEqual({
      reason: 'connection',
      message: 'The server is still storing these files.',
    });
    expect(waits.reduce((sum, ms) => sum + ms, 0)).toBe(15 * 60_000);
    expect(server.uploads).toHaveLength(0);
  });

  test('a file stored next to one that never ends is counted as sent', async () => {
    await writeNotes(2);
    const journal = UploadJournal.open({ server: url });
    const { files } = await fingerprint((await collectFiles([docs])).files);
    journal.sending(files, undefined);
    const [done, stuck] = files.map((file) => journal.unconfirmed.get(file.key)?.uploadKey);
    const state = vi
      .spyOn(MCPClient.prototype, 'filesStatus')
      .mockImplementation(async ({ uploadKeys = [] }) => {
        const all = [
          { upload_key: done, state: 'stored', file_id: 41 },
          { upload_key: stuck, state: 'in_progress' },
        ];
        return { uploads: all.filter((one) => uploadKeys.includes(one.upload_key!)) } as never;
      });
    const outcome = await send({ resend: true });
    state.mockRestore();
    expect(outcome.sent.map(({ file, id }) => [file.name, id])).toEqual([[files[0].name, '41']]);
    expect(outcome.notSent.map((file) => file.name)).toEqual([files[1].name]);
    expect(outcome.costCents).toBeGreaterThan(0);
    expect(outcome.stopped?.reason).toBe('connection');
    expect(server.uploads).toHaveLength(0);
  });

  test('an ID that the server leaves out is missing, not ready', async () => {
    const client = {
      filesStatus: async () => ({
        files: [],
        missing_ids: [],
        uploads: [],
        automatic_indexing: true,
      }),
    };
    const state = await waitUntilReady(client as never, ['5'], { timeoutMs: 1 });
    expect(state.missing).toEqual(['5']);
  });
});

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'a broken link or a file nobody may read does not hold back the folder',
  async () => {
    const [name] = await writeNotes(1);
    await symlink(path.join(docs, 'gone.md'), path.join(docs, 'broken.md'));
    await writeFile(path.join(docs, 'private.md'), 'private');
    await chmod(path.join(docs, 'private.md'), 0o000);
    const { files, skipped } = await collectFiles([docs]);
    expect(files.map((found) => found.name)).toEqual([name]);
    expect(skipped).toEqual(
      ['broken.md', 'private.md'].map((left) => ({
        path: path.join(docs, left),
        reason: 'no_access',
      }))
    );
  }
);

test('code libraries are left out of a folder, and sent when they are named', async () => {
  const [name] = await writeNotes(1);
  const library = path.join(docs, 'app', 'node_modules');
  await mkdir(path.join(library, 'left-pad'), { recursive: true });
  await writeFile(path.join(library, 'left-pad', 'README.md'), 'Read me');
  for (const input of [docs, `${docs}/**/*.md`]) {
    const { files, skipped } = await collectFiles([input]);
    expect(files.map((found) => found.name)).toEqual([name]);
    expect(skipped).toEqual([{ path: library, reason: 'dependencies' }]);
  }
  for (const input of [library, `${docs}/app/node_modules/**/*.md`])
    expect((await collectFiles([input])).files.map((found) => found.name)).toEqual(['README.md']);
});

test('a pattern names a library folder by its whole name, and only that one', async () => {
  // A parent folder with a close name, then a library inside a named library.
  const project = path.join(docs, 'node_modules-backup');
  const library = path.join(project, 'node_modules');
  const nested = path.join(library, 'dep', 'node_modules');
  await mkdir(path.join(nested, 'deep'), { recursive: true });
  await writeFile(path.join(project, 'mine.md'), 'mine');
  await writeFile(path.join(library, 'dep', 'dep.md'), 'dep');
  await writeFile(path.join(nested, 'deep', 'deep.md'), 'deep');
  const found = async (input: string) => {
    const { files, skipped } = await collectFiles([input]);
    return [files.map(({ name }) => name).sort(), skipped.map((left) => left.path)];
  };
  expect(await found(`${project}/**/*.md`)).toEqual([['mine.md'], [library]]);
  expect(await found(`${library}/**/*.md`)).toEqual([['dep.md'], [nested]]);
  expect(await found(`${library}/dep/**/*.md`)).toEqual([['dep.md'], [nested]]);
  expect(await found(`${project}/{node_modules,other}/**/*.md`)).toEqual([['dep.md'], [nested]]);
  expect(await found(`${docs}/**/node_modules/**/*.md`)).toEqual([['deep.md', 'dep.md'], []]);
  const relative = path.relative(process.cwd(), library);
  expect(await found(`${relative}/**/*.md`)).toEqual([['dep.md'], [nested]]);
});
