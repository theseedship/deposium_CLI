/**
 * Reading documents through the tools MCP clients use (`deposium_*`).
 *
 * Their internal counterparts do not follow sharing: `search_hub` refuses a space shared
 * with the caller, and `corpus_stats` answers 0 there and counts extracts as documents.
 *
 * @module utils/document-tools
 */

import { tr } from './i18n';
import { decodeMcpContent } from './mcp-content';

export type SearchMode = 'hybrid' | 'semantic' | 'keyword';

/** Name and arguments of a tool call, ready for `callTool(...request)`. */
type ToolRequest = [tool: string, args: Record<string, unknown>];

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
