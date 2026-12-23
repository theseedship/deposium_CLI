import { Command } from 'commander';
import chalk from 'chalk';
import { formatOutput, parseAPIResponse } from '../utils/formatter';
import {
  commandProgress,
  initializeCommand,
  withErrorHandling,
  resolveSpace,
  runMcpTool,
} from '../utils/command-helpers';
import { parseIntOrThrow, parseOptionalInt } from '../utils/parsers';

export const leanragCommand = new Command('leanrag').description(
  'Optimized LeanRAG retrieval and analysis'
);

// leanrag.retrieve - Optimized retrieval
leanragCommand
  .command('retrieve')
  .description('Optimized LeanRAG retrieval with ranking')
  .argument('<query>', 'Search query text')
  .option('-t, --tenant <id>', 'Tenant ID')
  .option('-s, --space <id>', 'Space ID or name')
  .option('-k, --top-k <number>', 'Maximum number of anchor entities', '10')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (query: string, options) => {
      const { config, client } = await initializeCommand({
        machineReadable: options.format?.toLowerCase() === 'json',
      });
      const { tenantId, spaceId } = await resolveSpace(client, options, config);

      if (commandProgress(options)) console.log(chalk.bold('\n🎯 LeanRAG retrieval...\n'));

      const content = await runMcpTool(
        client,
        'leanrag_retrieve',
        {
          tenant_id: tenantId,
          space_id: spaceId,
          query,
          max_anchors: parseIntOrThrow(options.topK, '--top-k'),
        },
        { label: 'Retrieval', spinner: commandProgress(options) }
      );

      formatOutput(content, options.format);
    })
  );

// leanrag.aggregate - Build semantic clusters
leanragCommand
  .command('aggregate')
  .description('Group the entities of a space into semantic clusters')
  .option('-t, --tenant <id>', 'Tenant ID')
  .option('-s, --space <id>', 'Space ID or name')
  .option('--min-cluster-size <number>', 'Minimum entities per cluster')
  .option('--force-rebuild', 'Rebuild existing clusters')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const { config, client } = await initializeCommand({
        machineReadable: options.format?.toLowerCase() === 'json',
      });
      const { tenantId, spaceId } = await resolveSpace(client, options, config);

      if (commandProgress(options)) console.log(chalk.bold('\n📊 Building clusters...\n'));

      const content = await runMcpTool(
        client,
        'leanrag_aggregate',
        {
          tenant_id: tenantId,
          space_id: spaceId,
          min_cluster_size: parseOptionalInt(options.minClusterSize, '--min-cluster-size'),
          force_rebuild: options.forceRebuild ?? false,
        },
        { label: 'Aggregation', spinner: commandProgress(options) }
      );

      formatOutput(content, options.format);
    })
  );

// leanrag.analyze - LeanRAG analysis
leanragCommand
  .command('analyze')
  .description('Analyze the LeanRAG index of a space')
  .option('-t, --tenant <id>', 'Tenant ID')
  .option('-s, --space <id>', 'Space ID or name')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const { config, client } = await initializeCommand({
        machineReadable: options.format?.toLowerCase() === 'json',
      });
      const { tenantId, spaceId } = await resolveSpace(client, options, config);

      if (commandProgress(options)) console.log(chalk.bold('\n🔬 LeanRAG analysis...\n'));

      const content = await runMcpTool(
        client,
        'leanrag_analyze',
        {
          tenant_id: tenantId,
          space_id: spaceId,
        },
        { label: 'Analysis', spinner: commandProgress(options) }
      );

      formatOutput(content, options.format);
    })
  );
