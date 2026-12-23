/**
 * Integration tests for `corpus` command (stats, evaluate, improve, realtime-eval, monitor, freshness, drift).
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

import { corpusCommand } from '../../commands/corpus';

/** Shape of a `deposium_analyze` answer: the data, then the summary of the call. */
const STATS = [
  {
    type: 'text',
    text: JSON.stringify({
      total_documents: 46,
      diagnostic: {
        physical_documents: 13,
        stored_known_parent_count: 12,
        indexed_units: 78,
        connector_files: 0,
        index_status: 'complete',
      },
    }),
  },
  { type: 'text', text: JSON.stringify({ _deposium_meta: { success: true, partial: false } }) },
];

describe('corpus command', () => {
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
    expect(corpusCommand.name()).toBe('corpus');
    expect(corpusCommand.description()).toBeTruthy();
  });

  it('offers only what measures something', () => {
    const help = corpusCommand.createHelp();
    expect(help.visibleCommands(corpusCommand).map((command) => command.name())).toEqual([
      'stats',
      'evaluate',
      'freshness',
      'help',
    ]);
  });

  it.each([
    ['improve --type remove_duplicates', 'corpus evaluate'],
    ['eval-snapshot', 'corpus stats'],
    ['realtime-eval --interval 60', 'corpus stats'],
    ['drift --time-window 30', 'measured nothing'],
  ])('%s names what to use and calls no tool', async (args, message) => {
    await corpusCommand.parseAsync(['node', 'test', ...args.split(' ')]);
    expect(consoleErrorSpy.mock.calls.flat().join(' ')).toContain(message);
    expect(exitSpy).toHaveBeenCalledWith(1);
    expect(mockCallTool).not.toHaveBeenCalled();
  });

  describe('evaluate', () => {
    const evaluation = {
      overall_quality: 'poor',
      relevance_score: 0.4,
      context_precision: 0.5,
      detailed_analysis: { strengths: ['Clear text'], weaknesses: ['Few numbers'] },
      recommendations: ['Add tables'],
      evaluation_basis: { evaluated_documents: 5, query: 'Ada' },
    };
    const answer = { evaluation: { ...evaluation, corpus_stats: { total_documents: 46 } } };
    const run = (...args: string[]) =>
      corpusCommand.parseAsync(['node', 'test', 'evaluate', ...args]);
    const printed = () => vi.mocked(console.log).mock.calls.flat().join('\n');

    it('judges the space through the tool that follows sharing', async () => {
      mockCallTool.mockResolvedValue({ content: answer, isError: false });
      await run('--format', 'table');
      expect(mockCallTool).toHaveBeenCalledWith(
        'deposium_analyze',
        {
          target: 'corpus',
          include_stats: true,
          spaces: ['11111111-1111-4111-8111-111111111111'],
        },
        expect.any(Object)
      );
      for (const text of [
        'poor',
        '0.4',
        'Clear text',
        'Few numbers',
        'Add tables',
        'Ada',
        'a few extracts',
      ])
        expect(printed()).toContain(text);
    });

    it('leaves out the older document counts, which contradict corpus stats', async () => {
      mockCallTool.mockResolvedValue({ content: answer, isError: false });
      await run('--format', 'json');
      expect(JSON.parse(printed())).toEqual(evaluation);
    });

    it('fails when the server judged nothing', async () => {
      mockCallTool.mockResolvedValue({ content: { target: 'corpus' }, isError: false });
      await run('--format', 'table');
      expect(consoleErrorSpy.mock.calls.flat().join(' ')).toContain('evaluation');
      expect(exitSpy).toHaveBeenCalledWith(1);
    });
  });

  it('stats prints the measured counts of the space, not the older counters', async () => {
    mockCallTool.mockResolvedValue({ content: STATS, isError: false });
    await corpusCommand.parseAsync(['node', 'test', 'stats']);
    expect(mockCallTool).toHaveBeenCalledWith(
      'deposium_analyze',
      {
        target: 'corpus',
        diagnostic_only: true,
        include_stats: true,
        spaces: ['11111111-1111-4111-8111-111111111111'],
      },
      expect.any(Object)
    );
    const printed = vi.mocked(console.log).mock.calls.flat().join('\n');
    expect(printed).toContain('13');
    expect(printed).not.toContain('46');
  });

  it('stats fails instead of printing 0 when the server gives no document count', async () => {
    mockCallTool.mockResolvedValue({ content: { total_documents: 0 }, isError: false });
    await corpusCommand.parseAsync(['node', 'test', 'stats']);
    expect(consoleErrorSpy.mock.calls.flat().join(' ')).toContain('document count');
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('handles isError gracefully', async () => {
    mockCallTool.mockResolvedValue({ content: 'failed', isError: true });
    await corpusCommand.parseAsync(['node', 'test', 'stats']);
    expect(consoleErrorSpy).toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('handles network errors gracefully', async () => {
    mockCallTool.mockRejectedValue(new Error('Network error'));
    await corpusCommand.parseAsync(['node', 'test', 'stats']);
    expect(consoleErrorSpy).toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(1);
  });
  it('stats JSON remains parseable without a progress banner', async () => {
    mockCallTool.mockResolvedValue({ content: STATS, isError: false });
    await corpusCommand.parseAsync(['node', 'test', 'stats', '--format', 'JSON']);
    const calls = vi.mocked(console.log).mock.calls;
    expect(calls).toHaveLength(1);
    expect(JSON.parse(String(calls[0]?.[0]))).toEqual({
      total_documents: 13,
      indexed_documents: 12,
      indexed_passages: 78,
      connector_files: 0,
      index_status: 'complete',
    });
    expect(mockCallTool).toHaveBeenCalledWith('deposium_analyze', expect.any(Object), {
      spinner: false,
    });
  });
});
