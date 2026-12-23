/**
 * `graph` command: every operation goes through `deposium_graph`, which follows sharing.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockCallTool = vi.fn();

vi.mock('../../client/mcp-client', () => ({
  MCPClient: class MockMCPClient {
    callTool = mockCallTool;
  },
}));

vi.mock('../../utils/auth', () => ({
  ensureAuthenticated: vi.fn().mockResolvedValue('test-api-key'),
}));

vi.mock('../../utils/config', () => ({
  getConfig: vi
    .fn()
    .mockReturnValue({ defaultTenant: 't1', defaultSpace: '11111111-1111-4111-8111-111111111111' }),
  getBaseUrl: vi.fn().mockReturnValue('http://localhost:3003'),
  isInsecureMode: vi.fn().mockReturnValue(false),
}));

import { graphCommand } from '../../commands/graph';

describe('graph command', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  let exitSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    mockCallTool.mockClear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('configures parent command', () => {
    expect(graphCommand.name()).toBe('graph');
    expect(graphCommand.description()).toBeTruthy();
  });

  const SPACE = '11111111-1111-4111-8111-111111111111';
  const printed = () => vi.mocked(console.log).mock.calls.flat().join('\n');
  /** Run a command against the given answer of the server. */
  const run = async (args: string[], answer: unknown = {}) => {
    mockCallTool.mockResolvedValue({ content: answer, isError: false });
    await graphCommand.parseAsync(['node', 'test', ...args]);
  };

  it('shows the six operations of the server', () => {
    const help = graphCommand.createHelp();
    expect(help.visibleCommands(graphCommand).map((command) => command.name())).toEqual([
      'search',
      'neighbors',
      'path',
      'chain',
      'rank',
      'components',
      'help',
    ]);
  });

  it.each([
    [['search', 'Person'], { operation: 'search', query: 'Person' }],
    [
      ['neighbors', 'Ada', '-k', '2', '--type', 'causes, uses'],
      { operation: 'neighbors', start_entity: 'Ada', max_hops: 2, predicates: ['causes', 'uses'] },
    ],
    [['khop', 'Ada', '-k', '1'], { operation: 'neighbors', start_entity: 'Ada', max_hops: 1 }],
    [
      ['path', 'Ada', 'Bob', '--max-hops', '7'],
      { operation: 'path', start_entity: 'Ada', end_entity: 'Bob', max_hops: 7 },
    ],
    [
      ['variable-path', 'Ada', 'Bob', '--max-hops', '5'],
      { operation: 'path', start_entity: 'Ada', end_entity: 'Bob', max_hops: 5 },
    ],
    [['chain', 'Ada'], { operation: 'causal_chain', start_entity: 'Ada', max_hops: 3 }],
    [['rank', '--limit', '3'], { operation: 'closeness', limit: 3 }],
    [['rank', '--by', 'betweenness', '--limit', '10'], { operation: 'betweenness', limit: 10 }],
    [['components'], { operation: 'components', limit: 20 }],
  ])('%j reads the space through deposium_graph', async (args, payload) => {
    // Commander keeps option values between two parses of one command.
    const command = graphCommand.commands.find(
      (item) => item.name() === args[0] || item.aliases().includes(args[0])
    );
    if (args[0] === 'khop') command?.setOptionValue('type', undefined);
    await run(args);
    expect(mockCallTool).toHaveBeenCalledWith(
      'deposium_graph',
      { ...payload, spaces: [SPACE] },
      expect.any(Object)
    );
  });

  it.each([
    [['neighbors', 'Ada', '--hops', '4'], '--hops must be between 1 and 3'],
    [['path', 'Ada', 'Bob', '--max-hops', '11'], '--max-hops must be between 1 and 10'],
    [['components', '--limit', '0'], '--limit must be between 1 and 100'],
  ])('%j is refused instead of being silently reduced', async (args, message) => {
    await run(args);
    expect(consoleErrorSpy.mock.calls.flat().join(' ')).toContain(message);
    expect(mockCallTool).not.toHaveBeenCalled();
  });

  it.each([
    ['analyze n1 --type importance', 'graph rank'],
    ['multihop --source-pattern Ada', 'graph chain'],
  ])('%s names its replacement and calls no tool', async (args, message) => {
    await run(args.split(' '));
    expect(consoleErrorSpy.mock.calls.flat().join(' ')).toContain(message);
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(mockCallTool).not.toHaveBeenCalled();
  });

  it('an unknown entity is an error, not an entity without relations', async () => {
    await run(['neighbors', 'Zed', '-k', '1'], {
      operation: 'neighbors',
      neighborhood: { center: null, resolution: { input: 'Zed', status: 'not_found' } },
      relationships: [],
    });
    expect(consoleErrorSpy.mock.calls.flat().join(' ')).toContain('No entity matches "Zed"');
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('prints names, and says which entity was read and what is missing', async () => {
    await run(['neighbors', 'Ada', '-k', '1'], {
      operation: 'neighbors',
      neighborhood: {
        resolution: {
          input: 'Ada',
          status: 'resolved',
          resolved_id: 'agent|ada',
          candidates: 2,
          ambiguous: true,
          alternatives: [{ id: 'concept|ada' }],
        },
        relations_returned: 1,
        relations_available: 156,
      },
      layers: [
        { nodes: [{ id: 'agent|ada', name: 'Ada' }] },
        { nodes: [{ id: 'agent|bob', name: 'Bob' }] },
      ],
      relationships: [{ source: 'agent|bob', target: 'agent|ada', predicate: 'supports' }],
    });
    expect(printed()).toMatch(/Bob.*supports.*Ada/);
    expect(printed()).toContain('This is agent|ada; for another one, use its ID: concept|ada');
    expect(printed()).toContain('1 of 156 relations shown.');
  });

  it('handles isError gracefully', async () => {
    mockCallTool.mockResolvedValue({ content: 'failed', isError: true });
    await graphCommand.parseAsync(['node', 'test', 'search', 'X']);
    expect(consoleErrorSpy).toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('handles network errors gracefully', async () => {
    mockCallTool.mockRejectedValue(new Error('Network error'));
    await graphCommand.parseAsync(['node', 'test', 'search', 'X']);
    expect(consoleErrorSpy).toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
});
