import { Command, Option } from 'commander';
import {
  commandProgress,
  initializeCommand,
  replacedCommand,
  resolveSpace,
  runMcpTool,
  withErrorHandling,
} from '../utils/command-helpers';
import { formatOutput } from '../utils/formatter';
import {
  checkEntitiesFound,
  graphRequest,
  printGraph,
  type GraphOperation,
} from '../utils/graph-tools';
import { toolAnswer } from '../utils/mcp-content';
import { parseIntInRange } from '../utils/parsers';

interface GraphOptions {
  space?: string;
  format: string;
}

async function runGraph(
  operation: GraphOperation,
  args: Record<string, unknown>,
  options: GraphOptions
): Promise<void> {
  const progress = commandProgress(options);
  const { config, client } = await initializeCommand({ machineReadable: !progress });
  const { spaceId } = await resolveSpace(client, options, config);
  const content = await runMcpTool(client, ...graphRequest(operation, spaceId, args), {
    label: 'Graph',
    spinner: progress,
  });
  const answer = toolAnswer(content);
  checkEntitiesFound(answer);
  if (progress) printGraph(operation, answer);
  else formatOutput(content, options.format);
}

/** Options every graph command takes. */
const graphSubcommand = (name: string, description: string) =>
  new Command(name)
    .description(description)
    .option('-s, --space <id>', 'Space ID or name')
    .option('-f, --format <type>', 'Output format (json|table)', 'table');

const relationTypes = (value?: string) => {
  const types = value
    ?.split(',')
    .map((type) => type.trim())
    .filter(Boolean);
  return types?.length ? { predicates: types } : {};
};

export const graphCommand = new Command('graph')
  .description('Explore the entities and relations found in the documents')
  .addCommand(
    graphSubcommand('search', 'Find entities by name')
      .argument('<text>', 'Part of the name of the entity')
      .action(
        withErrorHandling((text: string, options) => runGraph('search', { query: text }, options))
      )
  )
  .addCommand(
    graphSubcommand('neighbors', 'List the relations around an entity')
      .alias('khop')
      .argument('<entity>', 'Name or ID of an entity')
      .option('-k, --hops <number>', 'Distance from the entity (1-3)', '1')
      .option('--type <types>', 'Only these relation types, separated by commas')
      .action(
        withErrorHandling((entity: string, options) =>
          runGraph(
            'neighbors',
            {
              start_entity: entity,
              max_hops: parseIntInRange(options.hops, '--hops', 1, 3),
              ...relationTypes(options.type),
            },
            options
          )
        )
      )
  )
  .addCommand(
    graphSubcommand('path', 'Find the shortest paths between two entities')
      .alias('variable-path')
      .argument('<from>', 'Name or ID of an entity')
      .argument('<to>', 'Name or ID of an entity')
      .option('--max-hops <number>', 'Longest path searched (1-10)', '5')
      .action(
        withErrorHandling((from: string, to: string, options) =>
          runGraph(
            'path',
            {
              start_entity: from,
              end_entity: to,
              max_hops: parseIntInRange(options.maxHops, '--max-hops', 1, 10),
            },
            options
          )
        )
      )
  )
  .addCommand(
    graphSubcommand('chain', 'Follow causes and effects from an entity')
      .argument('<entity>', 'Name or ID of an entity')
      .option('--max-hops <number>', 'Longest chain (1-10)', '3')
      .option('--type <types>', 'Follow only these relation types, separated by commas')
      .action(
        withErrorHandling((entity: string, options) =>
          runGraph(
            'causal_chain',
            {
              start_entity: entity,
              max_hops: parseIntInRange(options.maxHops, '--max-hops', 1, 10),
              ...relationTypes(options.type),
            },
            options
          )
        )
      )
  )
  .addCommand(
    graphSubcommand('rank', 'Rank the most central entities')
      .addOption(
        new Option('--by <measure>', 'closeness: near all others; betweenness: links groups')
          .choices(['closeness', 'betweenness'])
          .default('closeness')
      )
      .option('--limit <number>', 'Entities listed (1-100)', '10')
      .action(
        withErrorHandling((options) =>
          runGraph(
            options.by,
            { limit: parseIntInRange(options.limit, '--limit', 1, 100) },
            options
          )
        )
      )
  )
  .addCommand(
    graphSubcommand('components', 'List the groups of entities linked together')
      .option('--limit <number>', 'Groups listed (1-100)', '20')
      .action(
        withErrorHandling((options) =>
          runGraph(
            'components',
            { limit: parseIntInRange(options.limit, '--limit', 1, 100) },
            options
          )
        )
      )
  )
  .addCommand(
    replacedCommand('analyze', 'graph analyze is replaced by graph rank and graph neighbors.'),
    { hidden: true }
  )
  .addCommand(
    replacedCommand('multihop', 'graph multihop is replaced by graph chain and graph path.'),
    { hidden: true }
  );
