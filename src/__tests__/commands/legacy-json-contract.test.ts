import { afterEach, expect, test, vi } from 'vitest';
import type { Command } from 'commander';

const { client, init } = vi.hoisted(() => {
  const client = { callTool: vi.fn() };
  return {
    client,
    init: vi.fn().mockResolvedValue({
      client,
      config: { defaultSpace: '11111111-1111-4111-8111-111111111111' },
    }),
  };
});
vi.mock('../../utils/command-helpers', async (original) => ({
  ...(await original<typeof import('../../utils/command-helpers')>()),
  initializeCommand: init,
}));
import { benchmarkCommand } from '../../commands/benchmark';
import { corpusCommand } from '../../commands/corpus';
import { graphCommand } from '../../commands/graph';
import { intelligenceCommand } from '../../commands/intelligence';
import { dspyCommand } from '../../commands/dspy';
import { leanragCommand } from '../../commands/leanrag';
import { mermaidCommand } from '../../commands/mermaid';
import { evaluateCommand } from '../../commands/evaluate';
import { uiCommand } from '../../commands/ui';
import { logsCommand } from '../../commands/logs';
import { queryHistoryCommand } from '../../commands/query-history';

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function resetOptions(command: Command): void {
  for (const option of command.options)
    command.setOptionValue(option.attributeName(), option.defaultValue);
  command.commands.forEach(resetOptions);
}

const cases: Array<[Command, string[]]> = [
  [corpusCommand, ['stats']],
  [corpusCommand, ['evaluate']],
  [corpusCommand, ['monitor']],
  [graphCommand, ['search', 'fixture']],
  [graphCommand, ['neighbors', 'fixture']],
  [graphCommand, ['path', 'a', 'b']],
  [graphCommand, ['chain', 'fixture']],
  [graphCommand, ['rank']],
  [graphCommand, ['components']],
  [benchmarkCommand, ['list']],
  [benchmarkCommand, ['run', '--category', 'search']],
  [benchmarkCommand, ['corpus', '--queries', '[]']],
  [intelligenceCommand, ['analyze', 'fixture']],
  [intelligenceCommand, ['suggest', 'fixture']],
  [intelligenceCommand, ['summarize', '[]']],
  [intelligenceCommand, ['elicit', 'fixture']],
  [dspyCommand, ['analyze', 'fixture']],
  [leanragCommand, ['retrieve', 'fixture']],
  [leanragCommand, ['aggregate']],
  [leanragCommand, ['analyze']],
  [mermaidCommand, ['parse']],
  [mermaidCommand, ['generate', 'flowchart', '--data', '{}']],
  [mermaidCommand, ['query', 'fixture']],
  [evaluateCommand, ['metrics', '--user-id', 'fixture-user']],
  [evaluateCommand, ['dashboard']],
  [
    evaluateCommand,
    [
      'feedback',
      '--query-id',
      'fixture-query',
      '--user-id',
      'fixture-user',
      '--score',
      '0.5',
      '--feedback',
      'fixture',
    ],
  ],
  [evaluateCommand, ['code', 'fixture']],
  [evaluateCommand, ['graph']],
  [evaluateCommand, ['quality', 'fixture', '--test-cases', '[]']],
  [uiCommand, ['dashboard']],
  [uiCommand, ['search-ui']],
  [uiCommand, ['health-monitor']],
  [uiCommand, ['tools-explorer']],
  [uiCommand, ['embeddings-monitor']],
  [queryHistoryCommand, ['log', 'fixture']],
  [queryHistoryCommand, ['export']],
  [queryHistoryCommand, ['retrieve']],
  [queryHistoryCommand, ['stats']],
];

test.each(
  cases.map(([command, args]) => ({ name: `${command.name()} ${args[0]}`, command, args }))
)(
  '$name returns only JSON and never requests interactive authentication or a spinner',
  async ({ command, args }) => {
    resetOptions(command);
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const answer = {
      fixture: true,
      diagnostic: { physical_documents: 3 },
      evaluation: { overall_quality: 'good' },
    };
    const content = [{ type: 'text', text: JSON.stringify(answer) }];
    client.callTool.mockResolvedValue({ content, isError: false });
    await command.parseAsync(['node', 'test', ...args, '--format', 'json']);
    expect(error).not.toHaveBeenCalled();
    expect(JSON.parse(output.mock.calls.flat().join('\n'))).toEqual(
      command === corpusCommand && args[0] === 'stats'
        ? expect.objectContaining({ total_documents: 3 })
        : command === corpusCommand && args[0] === 'evaluate'
          ? answer.evaluation
          : command === uiCommand
            ? content // The resource is the result: it keeps its envelope.
            : answer
    );
    expect(init).toHaveBeenCalledWith({ machineReadable: true });
    expect(client.callTool).toHaveBeenCalledWith(expect.any(String), expect.any(Object), {
      spinner: false,
    });
  }
);

test('benchmark compare returns only the results as JSON', async () => {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  client.callTool.mockRejectedValue(new Error('model unavailable'));
  await benchmarkCommand.parseAsync(['node', 'test', 'compare', '--format', 'json']);
  expect(JSON.parse(output.mock.calls.flat().join('\n'))).toEqual([]);
});

test('clearing logs without confirmation fails before authentication or backend execution', async () => {
  resetOptions(logsCommand);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
  await logsCommand.parseAsync(['node', 'test', 'clear', '--format', 'json']);
  expect(init).not.toHaveBeenCalled();
  expect(client.callTool).not.toHaveBeenCalled();
  expect(output).not.toHaveBeenCalled();
  expect(exit).toHaveBeenCalledWith(1);
});

test.each([{ confirmation: [] }, { confirmation: ['--confirm'] }])(
  'internal cleanup refuses explicitly before auth, including %j',
  async ({ confirmation }) => {
    resetOptions(queryHistoryCommand);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const output = vi.spyOn(console, 'log').mockImplementation(() => {});
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    await queryHistoryCommand.parseAsync([
      'node',
      'test',
      'cleanup',
      ...confirmation,
      '--format',
      'json',
    ]);
    expect(init).not.toHaveBeenCalled();
    expect(client.callTool).not.toHaveBeenCalled();
    expect(output).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(1);
  }
);
