import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const { callTool, init } = vi.hoisted(() => {
  const callTool = vi.fn();
  return { callTool, init: vi.fn().mockResolvedValue({ client: { callTool }, config: {} }) };
});
vi.mock('../../utils/command-helpers', async (original) => ({
  ...(await original<typeof import('../../utils/command-helpers')>()),
  initializeCommand: init,
}));
import { callCommand } from '../../commands/call';

const content = [
  { type: 'text', text: '{"documents":2}' },
  { type: 'text', text: '{"_deposium_meta":{"partial":true}}' },
];
let log: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
let exit: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  for (const option of callCommand.options)
    callCommand.setOptionValue(option.attributeName(), option.defaultValue);
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  error = vi.spyOn(console, 'error').mockImplementation(() => {});
  exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
  callTool.mockResolvedValue({ content, isError: false });
});
afterEach(() => {
  vi.restoreAllMocks();
  callTool.mockReset();
});
const run = (...args: string[]) => callCommand.parseAsync(['node', 'test', ...args]);
const printed = () => JSON.parse(log.mock.calls.flat().join('\n'));

test('prints the data alone on stdout and a partial result on stderr', async () => {
  await run('deposium_documents', '--args', '{"operation":"count"}');
  expect(callTool).toHaveBeenCalledWith(
    'deposium_documents',
    { operation: 'count' },
    { spinner: false }
  );
  expect(printed()).toEqual({ documents: 2 });
  expect(error.mock.calls.flat().join(' ')).toContain('Partial result');
});

test('--raw keeps the complete answer; arguments are optional', async () => {
  await run('deposium_documents', '--raw');
  expect(callTool.mock.calls[0][1]).toEqual({});
  expect(printed()).toEqual(content);
});

test('@file reads the arguments from a file', async () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'deposium-call-'));
  try {
    const file = path.join(folder, 'args.json');
    writeFileSync(file, '{"query":"l\'eau"}');
    await run('deposium_search', '-a', `@${file}`);
    expect(callTool.mock.calls[0][1]).toEqual({ query: "l'eau" });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test.each(['[1]', '"text"', 'null', '{bad'])('%s is refused before any request', async (args) => {
  await run('deposium_search', '-a', args);
  expect(callTool).not.toHaveBeenCalled();
  expect(exit).toHaveBeenCalledWith(1);
});

test('a tool that fails exits 1', async () => {
  callTool.mockResolvedValue({ content: 'Access denied', isError: true });
  await run('deposium_search');
  expect(exit).toHaveBeenCalledWith(1);
});
