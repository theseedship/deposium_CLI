/**
 * Reading the knowledge graph through `deposium_graph`, the tool MCP clients use.
 *
 * The internal `graph_*` tools do not follow sharing: they answer an empty graph for a
 * space shared with the caller, and only accept entity IDs.
 *
 * @module utils/graph-tools
 */

import chalk from 'chalk';
import type { ToolRequest } from './document-tools';
import { tr } from './i18n';
import { formatRows } from './table';
import { terminalText } from './terminal-text';

export type GraphOperation =
  'search' | 'neighbors' | 'path' | 'causal_chain' | 'closeness' | 'betweenness' | 'components';

/** Entities are given by name or ID. */
export function graphRequest(
  operation: GraphOperation,
  spaceId: string,
  args: Record<string, unknown> = {}
): ToolRequest {
  return ['deposium_graph', { operation, ...args, spaces: [spaceId] }];
}

interface Entity {
  id: string;
  name?: string;
  label?: string;
  type?: string;
  degree?: number;
  properties?: { name?: string; degree?: number };
}
interface Relation {
  source: string;
  target: string;
  type?: string;
  predicate?: string;
  properties?: { traversed_reversed?: boolean };
}
interface Resolution {
  input: string;
  status: string;
  resolved_id?: string;
  resolved_name?: string;
  candidates?: number;
  ambiguous?: boolean;
  alternatives?: Entity[];
}
interface Route {
  nodes: Entity[];
  edges: Relation[];
}
interface Ranking {
  centrality_scores: Array<{
    rank: number;
    node_id: string;
    node_name?: string;
    node_type?: string;
    degree?: number;
    closeness?: number;
    betweenness?: number;
  }>;
}
interface GraphAnswer {
  operation?: GraphOperation;
  entities?: Entity[];
  neighborhood?: {
    resolution?: Resolution;
    relations_returned?: number;
    relations_available?: number;
  };
  layers?: Array<{ nodes: Entity[] }>;
  relationships?: Relation[];
  paths?: Route[];
  status?: string;
  no_path_reason?: string;
  search?: { max_hops?: number; shortest_paths_total?: number };
  resolution?: { source?: Resolution; target?: Resolution };
  causal_chains?: { paths?: Route[] };
  graph_closeness?: Ranking;
  graph_betweenness?: Ranking;
  connected_components?: {
    components: Array<{ size: number; relations: number; members?: Entity[] }>;
    omitted_components?: number;
  };
}

/** What to print: routes as lines, everything else as one table, then what to know about it. */
export interface GraphView {
  lines: string[];
  rows: Array<Record<string, unknown>>;
  notes: string[];
}

const nameOf = (entity: Entity) =>
  entity.name ?? entity.label ?? entity.properties?.name ?? entity.id;

function resolutions(answer: GraphAnswer): Resolution[] {
  return [
    answer.neighborhood?.resolution,
    answer.resolution?.source,
    answer.resolution?.target,
  ].filter((resolution): resolution is Resolution => resolution !== undefined);
}

/** An unknown entity is an error, so that it never looks like an entity without relations. */
export function checkEntitiesFound(answer: unknown): void {
  const missing = resolutions((answer ?? {}) as GraphAnswer).find(
    ({ status }) => status === 'not_found'
  );
  if (missing)
    throw new Error(
      tr('No entity matches "{0}". Use graph search to find its name.', terminalText(missing.input))
    );
}

/** Several entities can carry the same name: say which one was read. */
function ambiguityNotes(answer: GraphAnswer): string[] {
  return resolutions(answer)
    .filter(({ ambiguous }) => ambiguous)
    .map(({ input, candidates, resolved_id, alternatives }) =>
      tr(
        '"{0}" matches {1} entities. This is {2}; for another one, use its ID: {3}',
        input,
        candidates ?? '',
        resolved_id ?? '',
        (alternatives ?? []).map(({ id }) => id).join(', ')
      )
    );
}

/** `A —[causes]→ B ←[uses]— C`: arrows follow the stored direction of each relation. */
function routeLine({ nodes, edges }: Route): string {
  return nodes.reduce((line, node, index) => {
    if (index === 0) return nameOf(node);
    const edge = edges[index - 1];
    const type = edge?.type ?? edge?.predicate ?? '';
    const reversed = edge?.properties?.traversed_reversed ?? edge?.source !== nodes[index - 1].id;
    return `${line} ${reversed ? `←[${type}]—` : `—[${type}]→`} ${nameOf(node)}`;
  }, '');
}

const VIEWS: Record<GraphOperation, (answer: GraphAnswer) => Partial<GraphView>> = {
  // One entity comes once per document, each with a part of its relations: list it once.
  search: ({ entities = [] }) => ({
    rows: entities
      .filter(({ id }, index) => entities.findIndex((other) => other.id === id) === index)
      .map((entity) => ({
        [tr('Name')]: nameOf(entity),
        [tr('Type')]: entity.type,
        ID: entity.id,
      })),
    notes: entities.length >= 20 ? [tr('The server returns at most 20 entities.')] : [],
  }),
  neighbors: ({ layers = [], relationships = [], neighborhood }) => {
    const names = new Map(
      layers.flatMap(({ nodes }) => nodes).map((node) => [node.id, nameOf(node)])
    );
    const { relations_returned: shown = 0, relations_available: total = 0 } = neighborhood ?? {};
    return {
      rows: relationships.map((relation) => ({
        [tr('From')]: names.get(relation.source) ?? relation.source,
        [tr('Relation')]: relation.predicate ?? relation.type,
        [tr('To')]: names.get(relation.target) ?? relation.target,
      })),
      notes: total > shown ? [tr('{0} of {1} relations shown.', shown, total)] : [],
    };
  },
  path: ({ paths = [], status, no_path_reason: reason, search }) => {
    if (paths.length > 0) {
      const total = search?.shortest_paths_total ?? paths.length;
      return {
        lines: paths.map(routeLine),
        notes:
          total > paths.length ? [tr('{0} of {1} shortest paths shown.', paths.length, total)] : [],
      };
    }
    if (status === 'partial')
      return { notes: [tr('The search ran out of time before it found a path.')] };
    if (reason === 'beyond_max_hops')
      return {
        notes: [tr('No path within {0} hops. Try a larger --max-hops.', search?.max_hops ?? '')],
      };
    return { notes: [tr('These entities are not connected.')] };
  },
  causal_chain: ({ causal_chains: chains }) => {
    const paths = chains?.paths ?? [];
    return {
      lines: paths.map(routeLine),
      notes: paths.length === 0 ? [tr('No chain starts from this entity.')] : [],
    };
  },
  closeness: ({ graph_closeness: ranking }) => ({ rows: rankingRows(ranking, 'closeness') }),
  betweenness: ({ graph_betweenness: ranking }) => ({ rows: rankingRows(ranking, 'betweenness') }),
  components: ({ connected_components: found }) => ({
    rows: (found?.components ?? []).map(({ size, relations, members = [] }) => ({
      [tr('Entities')]: size,
      [tr('Relations')]: relations,
      [tr('Main entities')]: members.slice(0, 4).map(nameOf).join(', '),
    })),
    notes: found?.omitted_components
      ? [tr('{0} smaller groups are not shown.', found.omitted_components)]
      : [],
  }),
};

function rankingRows(ranking: Ranking | undefined, measure: 'closeness' | 'betweenness') {
  return (ranking?.centrality_scores ?? []).map((score) => ({
    '#': score.rank,
    [tr('Name')]: score.node_name ?? score.node_id,
    [tr('Type')]: score.node_type,
    [tr('Score')]: score[measure]?.toFixed(4),
    [tr('Relations')]: score.degree,
    ID: score.node_id,
  }));
}

export function graphView(operation: GraphOperation, answer: unknown): GraphView {
  const data = (answer ?? {}) as GraphAnswer;
  const { lines = [], rows = [], notes = [] } = VIEWS[operation](data);
  // Several stored relations can spell the same route.
  return { lines: [...new Set(lines)], rows, notes: [...ambiguityNotes(data), ...notes] };
}

/** Print an answer for people. `--format json` prints the data as the server gives it. */
export function printGraph(operation: GraphOperation, answer: unknown): void {
  const { lines, rows, notes } = graphView(operation, answer);
  for (const line of lines) console.log(terminalText(line));
  if (rows.length > 0) formatRows(rows);
  else if (lines.length === 0 && notes.length === 0) console.log(tr('No results found.'));
  for (const note of notes) console.log(chalk.gray(terminalText(note)));
}
