import { afterEach, expect, test, vi } from 'vitest';

const { client, init } = vi.hoisted(() => {
  const client = { callTool: vi.fn() };
  return { client, init: vi.fn().mockResolvedValue({ client }) };
});
vi.mock('../../utils/command-helpers', async (original) => ({
  ...(await original<typeof import('../../utils/command-helpers')>()),
  initializeCommand: init,
}));
import { compoundCommand } from '../../commands/compound';

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

test.each(['analyze', 'research'])(
  'compound %s JSON is parseable and does not start a spinner',
  async (operation) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const answer = { success: true, answer: 'Fixture answer' };
    const content = [{ type: 'text', text: JSON.stringify(answer) }];
    client.callTool.mockResolvedValue({ content, isError: false });
    await compoundCommand.parseAsync([
      'node',
      'test',
      operation,
      'fixture question',
      '--format',
      'json',
    ]);
    expect(JSON.parse(log.mock.calls.flat().join('\n'))).toEqual(answer);
    expect(init).toHaveBeenCalledWith({ machineReadable: true });
    expect(client.callTool).toHaveBeenCalledWith(`compound_${operation}`, expect.any(Object), {
      spinner: false,
    });
  }
);

test.each([
  { flags: [], enable_code: false },
  { flags: ['--code'], enable_code: true },
])('compound analyze $flags sends enable_code=$enable_code', async ({ flags, enable_code }) => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  client.callTool.mockResolvedValue({ content: 'ok', isError: false });
  await compoundCommand.parseAsync(['node', 'test', 'analyze', 'q', '--format', 'json', ...flags]);
  expect(client.callTool.mock.calls[0][1]).toMatchObject({ enable_code });
});
