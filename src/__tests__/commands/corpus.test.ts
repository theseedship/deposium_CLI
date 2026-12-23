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

  it('registers all 7 subcommands', () => {
    const names = corpusCommand.commands.map((c) => c.name());
    expect(names).toEqual(
      expect.arrayContaining([
        'stats',
        'evaluate',
        'improve',
        // M8: renamed from 'realtime-eval' (which was misleading — the call is
        // a one-shot snapshot, not a poll/stream). 'realtime-eval' kept as
        // alias for back-compat.
        'eval-snapshot',
        'monitor',
        'freshness',
        'drift',
      ])
    );
  });

  it('M8: realtime-eval kept as alias of eval-snapshot', () => {
    const snapshot = corpusCommand.commands.find((c) => c.name() === 'eval-snapshot');
    expect(snapshot).toBeDefined();
    expect(snapshot?.aliases()).toContain('realtime-eval');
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
