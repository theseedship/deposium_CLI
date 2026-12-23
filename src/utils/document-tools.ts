/**
 * Reading documents through the tools MCP clients use (`deposium_*`).
 *
 * Their internal counterparts do not follow sharing: `search_hub` refuses a space shared
 * with the caller, and `corpus_stats` answers 0 there and counts extracts as documents.
 *
 * @module utils/document-tools
 */

import type { MCPClient } from '../client/mcp-client';
import { tr } from './i18n';
import { decodeMcpContent } from './mcp-content';

export type SearchMode = 'hybrid' | 'semantic' | 'keyword';

/** Name and arguments of a tool call, ready for `callTool(...request)`. */
export type ToolRequest = [tool: string, args: Record<string, unknown>];

export function searchRequest(
  query: string,
  spaceId: string,
  options: { limit?: number; mode?: SearchMode } = {}
): ToolRequest {
  const { limit = 10, mode = 'hybrid' } = options;
  return ['deposium_search', { query, spaces: [spaceId], limit, mode }];
}

export function corpusStatsRequest(spaceId: string): ToolRequest {
  return [
    'deposium_analyze',
    { target: 'corpus', diagnostic_only: true, include_stats: true, spaces: [spaceId] },
  ];
}

/** Keep the measured counts, without the server's notes on its older counters. */
export function corpusCounts(content: unknown): Record<string, unknown> {
  const [answer] = decodeMcpContent(content).values as Array<{
    diagnostic?: Record<string, unknown>;
  }>;
  const found = answer?.diagnostic;
  if (typeof found?.physical_documents !== 'number')
    throw new Error(tr('The server did not return the document count of this space.'));
  return {
    total_documents: found.physical_documents,
    indexed_documents: found.stored_known_parent_count ?? null,
    indexed_passages: found.indexed_units ?? null,
    connector_files: found.connector_files ?? null,
    index_status: found.index_status ?? 'unknown',
  };
}

export function corpusEvaluationRequest(spaceId: string): ToolRequest {
  return ['deposium_analyze', { target: 'corpus', include_stats: true, spaces: [spaceId] }];
}

/** The judgment alone. Its older document counters contradict `corpus stats`. */
export function corpusEvaluation(content: unknown): Record<string, unknown> {
  const [answer] = decodeMcpContent(content).values as Array<{
    evaluation?: Record<string, unknown>;
  }>;
  if (!answer?.evaluation)
    throw new Error(tr('The server did not return an evaluation of this space.'));
  const { corpus_stats: _counters, ...evaluation } = answer.evaluation;
  return evaluation;
}

const DAY = 24 * 60 * 60 * 1000;
const PAGE = 100;

/** When the files of a space were added to Deposium, from the file list itself. */
export async function corpusFreshness(
  client: Pick<MCPClient, 'listDocuments'>,
  spaceId: string,
  now = Date.now()
): Promise<Record<string, unknown>> {
  const added: number[] = [];
  let files = 0;
  for (;;) {
    const { items, pagination } = await client.listDocuments({
      spaceId,
      limit: PAGE,
      offset: files,
    });
    files += items.length;
    added.push(...items.map((file) => Date.parse(file.created_at)).filter(Number.isFinite));
    const more = pagination ? files < pagination.total : items.length === PAGE;
    if (items.length === 0 || !more) break;
  }
  added.sort((a, b) => a - b);
  const day = (time?: number) =>
    time === undefined ? null : new Date(time).toISOString().slice(0, 10);
  // An even count has two middle dates: the median is halfway between them.
  const middle = (added.length - 1) / 2;
  const median =
    added.length === 0 ? undefined : (added[Math.floor(middle)] + added[Math.ceil(middle)]) / 2;
  return {
    files,
    oldest_added: day(added[0]),
    newest_added: day(added.at(-1)),
    median_age_days: median === undefined ? null : Math.floor((now - median) / DAY),
    added_last_30_days: added.filter((time) => now - time <= 30 * DAY).length,
  };
}
