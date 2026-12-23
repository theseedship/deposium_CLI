/**
 * Outbound tool-call contract tests.
 *
 * Root-cause fix from the 2026-07-05 CLI/backend drift audit: prior
 * command tests only asserted mock-call shape with `expect.objectContaining({…})`,
 * which lets extra keys pass silently and misses when a required key
 * (per the backend Zod schema) is missing. That masked 10+ silent
 * bugs across `evaluate`, `corpus`, `files`, and `search` for months.
 *
 * These tests assert the EXACT outbound payload keys per tool against
 * the current backend `input-schemas.ts` contracts (deposium_MCPs).
 * A rename or key-drop on either side surfaces here as a test failure
 * instead of a user-facing silent no-op.
 *
 * Add a new case here every time you wire a command to a new MCP tool.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockCallTool = vi.fn();
const mockGetDocument = vi.fn();

vi.mock('../../client/mcp-client', () => ({
  MCPClient: class MockMCPClient {
    callTool = mockCallTool;
    getDocument = mockGetDocument;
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

import { evaluateCommand } from '../../commands/evaluate';
import { corpusCommand } from '../../commands/corpus';
import { searchCommand } from '../../commands/search';
import { graphCommand } from '../../commands/graph';
import { leanragCommand } from '../../commands/leanrag';
import { mermaidCommand } from '../../commands/mermaid';
import { queryHistoryCommand } from '../../commands/query-history';
import { uiCommand } from '../../commands/ui';

/** Assert the exact payload — no extra keys, no missing keys. */
function expectExactPayload(toolName: string, payload: Record<string, unknown>): void {
  expect(mockCallTool).toHaveBeenCalledTimes(1);
  const [actualTool, actualPayload] = mockCallTool.mock.calls[0];
  expect(actualTool).toBe(toolName);
  expect(actualPayload).toEqual(payload);
}

describe('MCP tool contract — outbound payloads', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    mockCallTool.mockReset();
    mockCallTool.mockResolvedValue({ content: {}, isError: false });
    mockGetDocument.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  // ==========================================================================
  // evaluate
  // ==========================================================================

  it('eval metrics — camelCase userId/includeGlobal (evalMetricsSchema)', async () => {
    await evaluateCommand.parseAsync([
      'node',
      'test',
      'metrics',
      '--user-id',
      'u-42',
      '--include-global',
      '--silent',
    ]);
    expectExactPayload('eval_metrics', {
      userId: 'u-42',
      includeGlobal: true,
    });
  });

  it('eval dashboard — camelCase userId/timeRange (evalDashboardSchema)', async () => {
    await evaluateCommand.parseAsync([
      'node',
      'test',
      'dashboard',
      '--user-id',
      'u-42',
      '--time-range',
      '7d',
      '--silent',
    ]);
    expectExactPayload('eval_dashboard', {
      userId: 'u-42',
      timeRange: '7d',
    });
  });

  it('eval feedback — camelCase queryId/userId (evalFeedbackSchema)', async () => {
    await evaluateCommand.parseAsync([
      'node',
      'test',
      'feedback',
      '--query-id',
      'q-1',
      '--user-id',
      'u-42',
      '--score',
      '0.9',
      '--feedback',
      'good',
      '--silent',
    ]);
    expectExactPayload('eval_feedback', {
      queryId: 'q-1',
      userId: 'u-42',
      score: 0.9,
      feedback: 'good',
    });
  });

  it('eval code — targets evaluate_code (E2B), not analyze_code (Greptile)', async () => {
    await evaluateCommand.parseAsync([
      'node',
      'test',
      'code',
      'print("hi")',
      '--language',
      'python',
      '--timeout',
      '5000',
      '--silent',
    ]);
    expectExactPayload('evaluate_code', {
      code: 'print("hi")',
      language: 'python',
      timeout: 5000,
    });
  });

  // ==========================================================================
  // corpus
  // ==========================================================================

  it('corpus evaluate — metrics is an array, not singular (corpusEvaluateSchema)', async () => {
    await corpusCommand.parseAsync(['node', 'test', 'evaluate', '--metric', 'faithfulness']);
    expectExactPayload('corpus_evaluate', {
      tenant_id: 't1',
      space_id: '11111111-1111-4111-8111-111111111111',
      metrics: ['faithfulness'],
    });
  });

  it('corpus improve — improvement_type required, no `focus` (corpusImproveSchema)', async () => {
    await corpusCommand.parseAsync(['node', 'test', 'improve', '--type', 'add_missing_topics']);
    expectExactPayload('corpus_improve', {
      tenant_id: 't1',
      space_id: '11111111-1111-4111-8111-111111111111',
      improvement_type: 'add_missing_topics',
      evaluation_results: {},
    });
  });

  it('corpus monitor — action required, key is alert_threshold (corpusMonitorSchema)', async () => {
    await corpusCommand.parseAsync([
      'node',
      'test',
      'monitor',
      '--action',
      'start',
      '--threshold',
      '0.6',
    ]);
    expectExactPayload('corpus_monitor', {
      tenant_id: 't1',
      space_id: '11111111-1111-4111-8111-111111111111',
      action: 'start',
      alert_threshold: 0.6,
    });
  });

  it('corpus drift — sends baseline_date + sensitivity (corpusDriftSchema)', async () => {
    await corpusCommand.parseAsync([
      'node',
      'test',
      'drift',
      '--time-window',
      '30',
      '--sensitivity',
      'high',
    ]);
    expect(mockCallTool).toHaveBeenCalledTimes(1);
    const [tool, payload] = mockCallTool.mock.calls[0];
    expect(tool).toBe('corpus_drift');
    const p = payload as Record<string, unknown>;
    expect(p.tenant_id).toBe('t1');
    expect(p.space_id).toBe('11111111-1111-4111-8111-111111111111');
    expect(p.sensitivity).toBe('high');
    // baseline_date is derived from `now` and thus non-deterministic to
    // the millisecond — assert shape + rough range instead.
    expect(typeof p.baseline_date).toBe('string');
    expect(p.baseline_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // No stray `time_window_days` key.
    expect(p).not.toHaveProperty('time_window_days');
  });

  // ==========================================================================
  // search
  // ==========================================================================

  it.each([
    { flags: [], mode: 'hybrid' },
    { flags: ['--vector'], mode: 'semantic' },
    { flags: ['--fts'], mode: 'keyword' },
  ])('search $flags — deposium_search in $mode mode', async ({ flags, mode }) => {
    await searchCommand.parseAsync(['node', 'test', 'find things', ...flags, '--silent']);
    // Commander keeps a flag set by an earlier parse of the same command object.
    for (const flag of ['vector', 'fts']) searchCommand.setOptionValue(flag, undefined);
    expectExactPayload('deposium_search', {
      query: 'find things',
      spaces: ['11111111-1111-4111-8111-111111111111'],
      limit: 10,
      mode,
    });
  });
});

// Checked against the server schemas (deposium_MCPs) on 2026-12-23.
describe('MCP tool contract — tools realigned in 1.10.0', () => {
  const scope = { tenant_id: 't1', space_id: '11111111-1111-4111-8111-111111111111' };
  const iso = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/);

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    mockCallTool.mockReset();
    mockCallTool.mockResolvedValue({ content: {}, isError: false });
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([
    [
      graphCommand,
      'analyze n1 --type importance',
      'graph_analyze',
      { ...scope, node_id: 'n1', analysis_type: 'importance' },
    ],
    [
      leanragCommand,
      'retrieve q -k 5',
      'leanrag_retrieve',
      { ...scope, query: 'q', max_anchors: 5 },
    ],
    [
      leanragCommand,
      'aggregate --min-cluster-size 3',
      'leanrag_aggregate',
      { ...scope, min_cluster_size: 3, force_rebuild: false },
    ],
    [leanragCommand, 'analyze', 'leanrag_analyze', scope],
    [
      mermaidCommand,
      'generate er --data {} --title T',
      'mermaid_generate',
      { diagram_type: 'er', data: {}, options: { title: 'T' } },
    ],
    [mermaidCommand, 'query login -k 5', 'mermaid_query', { ...scope, pattern: 'login', limit: 5 }],
    [
      corpusCommand,
      'eval-snapshot --interval 60',
      'corpus_realtime_eval',
      { ...scope, evaluation_interval: 60 },
    ],
    [
      corpusCommand,
      'freshness --no-check-sources',
      'corpus_freshness',
      { ...scope, check_sources: false },
    ],
    [evaluateCommand, 'graph', 'evaluate_graph', scope],
    [
      evaluateCommand,
      'quality x --test-cases []',
      'evaluate_quality',
      { code: 'x', test_cases: [] },
    ],
    [uiCommand, 'search-ui', 'ui_show_search', scope],
    [uiCommand, 'embeddings-monitor', 'ui_show_embeddings', scope],
    [uiCommand, 'health-monitor --refresh 5', 'ui_show_health', { refresh_interval: 5000 }],
    [
      queryHistoryCommand,
      'log q --latency 12 --results 3',
      'query_log',
      {
        tenant_id: 't1',
        tool_name: 'manual',
        query_params: { query: 'q' },
        execution_time_ms: 12,
        metadata: { results: 3 },
      },
    ],
    [
      queryHistoryCommand,
      'export --time-range 7d',
      'query_export',
      { tenant_id: 't1', start_date: iso, include_results: false },
    ],
    [
      queryHistoryCommand,
      'retrieve --query-type search',
      'query_retrieve',
      { tenant_id: 't1', limit: 50, query_type: 'search' },
    ],
    [
      queryHistoryCommand,
      'stats --group-by tool,status',
      'query_stats',
      { tenant_id: 't1', period: 'day', group_by: ['tool', 'status'] },
    ],
  ])('%#: %s %s', async (command, args, tool, payload) => {
    await command.parseAsync(['node', 'test', ...args.split(' ')]);
    expectExactPayload(tool, payload);
  });
});
