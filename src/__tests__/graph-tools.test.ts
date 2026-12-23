import { expect, test } from 'vitest';
import { graphView } from '../utils/graph-tools';

const node = (id: string) => ({ id, label: id.toUpperCase(), type: 'agent' });

test('a path reads from start to end, each arrow in the direction of its relation', () => {
  const answer = {
    paths: [
      {
        nodes: [node('a'), node('b'), node('c')],
        edges: [
          { source: 'a', target: 'b', type: 'causes', properties: { traversed_reversed: false } },
          { source: 'b', target: 'c', type: 'uses', properties: { traversed_reversed: true } },
        ],
      },
    ],
    status: 'found',
    search: { shortest_paths_total: 4 },
  };
  const view = graphView('path', answer);
  expect(view.lines).toEqual(['A —[causes]→ B ←[uses]— C']);
  expect(view.notes).toEqual(['1 of 4 shortest paths shown.']);
});

test.each([
  [{ status: 'no_path', no_path_reason: 'not_connected' }, 'These entities are not connected.'],
  [
    { status: 'no_path', no_path_reason: 'beyond_max_hops', search: { max_hops: 2 } },
    'No path within 2 hops. Try a larger --max-hops.',
  ],
  [{ status: 'partial' }, 'The search ran out of time before it found a path.'],
])('no path says why: %j', (answer, note) => {
  expect(graphView('path', { paths: [], ...answer })).toEqual({
    lines: [],
    rows: [],
    notes: [note],
  });
});

test('a chain follows the stored direction when the server does not give it', () => {
  const paths = [
    { nodes: [node('a'), node('b')], edges: [{ source: 'b', target: 'a', type: 'drives' }] },
  ];
  expect(graphView('causal_chain', { causal_chains: { paths } }).lines).toEqual(['A ←[drives]— B']);
  expect(graphView('causal_chain', { causal_chains: { paths: [] } }).notes).toHaveLength(1);
});

test('what the server repeats once per document is printed once, in its order', () => {
  const entities = [node('b'), node('a'), { ...node('b'), properties: { degree: 1 } }];
  expect(graphView('search', { entities }).rows.map((row) => row.ID)).toEqual(['b', 'a']);
  const path = {
    nodes: [node('a'), node('b')],
    edges: [{ source: 'a', target: 'b', type: 'uses' }],
  };
  expect(graphView('causal_chain', { causal_chains: { paths: [path, path] } }).lines).toEqual([
    'A —[uses]→ B',
  ]);
});

test('rankings and groups become readable rows', () => {
  const score = { rank: 1, node_id: 'a', node_name: 'Ada', node_type: 'agent', degree: 3 };
  expect(
    graphView('betweenness', {
      graph_betweenness: { centrality_scores: [{ ...score, betweenness: 0.00969 }] },
    }).rows
  ).toEqual([{ '#': 1, Name: 'Ada', Type: 'agent', Score: '0.0097', Relations: 3, ID: 'a' }]);
  const view = graphView('components', {
    connected_components: {
      components: [{ size: 2, relations: 1, members: [{ id: 'a', name: 'Ada' }, { id: 'b' }] }],
      omitted_components: 4,
    },
  });
  expect(view.rows).toEqual([{ Entities: 2, Relations: 1, 'Main entities': 'Ada, b' }]);
  expect(view.notes).toEqual(['4 smaller groups are not shown.']);
});

test('an answer without the expected fields prints nothing rather than failing', () => {
  for (const operation of ['search', 'neighbors', 'closeness', 'components'] as const)
    expect(graphView(operation, undefined)).toEqual({ lines: [], rows: [], notes: [] });
});
