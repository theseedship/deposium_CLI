import { Command } from 'commander';
import chalk from 'chalk';
import { formatOutput } from '../utils/formatter';
import {
  initializeCommand,
  resolveSpace,
  runMcpTool,
  withErrorHandling,
} from '../utils/command-helpers';
import { searchRequest } from '../utils/document-tools';
import { tr } from '../utils/i18n';
import { parseIntOrThrow } from '../utils/parsers';

export const searchCommand = new Command('search')
  .description('Search the documents of a space')
  .argument('<query>', 'Search query text')
  .option('-s, --space <id>', 'Space ID or name')
  .option('-k, --top-k <number>', 'Number of results', '10')
  .option('--vector', 'Search by meaning only')
  .option('--fts', 'Search by keywords only')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (query: string, options) => {
      if (options.vector && options.fts) throw new Error(tr('Choose either --vector or --fts.'));
      const format = options.format.toLowerCase();
      const limit = parseIntOrThrow(options.topK, '--top-k');
      const { config, client } = await initializeCommand({ machineReadable: format === 'json' });
      const { spaceId } = await resolveSpace(client, options, config);
      const progress = !options.silent && format !== 'json';
      if (progress) console.log(chalk.bold(tr('\n🔍 Searching Deposium...\n')));

      const mode = options.fts ? 'keyword' : options.vector ? 'semantic' : 'hybrid';
      const content = await runMcpTool(client, ...searchRequest(query, spaceId, { limit, mode }), {
        label: 'Search',
        spinner: progress,
      });
      formatOutput(content, format);
    })
  );
