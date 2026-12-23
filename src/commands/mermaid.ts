import { Command } from 'commander';
import chalk from 'chalk';
import { formatOutput, safeParseJSON } from '../utils/formatter';
import {
  commandProgress,
  initializeCommand,
  withErrorHandling,
  resolveSpace,
  runMcpTool,
} from '../utils/command-helpers';
import { parseIntOrThrow, parseOptionalInt } from '../utils/parsers';

export const mermaidCommand = new Command('mermaid').description(
  'Extract, generate, and query Mermaid diagrams'
);

// mermaid.parse - Extract diagrams
mermaidCommand
  .command('parse')
  .description('Extract Mermaid diagrams from documents')
  .option('-t, --tenant <id>', 'Tenant ID')
  .option('-s, --space <id>', 'Space ID or name')
  .option('--doc-id <id>', 'Specific document ID to parse')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'markdown')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const { config, client } = await initializeCommand({
        machineReadable: options.format?.toLowerCase() === 'json',
      });
      const { tenantId, spaceId } = await resolveSpace(client, options, config);

      if (commandProgress(options)) console.log(chalk.bold('\n🔍 Parsing Mermaid diagrams...\n'));

      const content = await runMcpTool(
        client,
        'mermaid_parse',
        {
          tenant_id: tenantId,
          space_id: spaceId,
          doc_id: parseOptionalInt(options.docId, '--doc-id'),
        },
        { label: 'Parse', spinner: commandProgress(options) }
      );

      formatOutput(content, options.format);
    })
  );

// mermaid.generate - Generate diagrams
mermaidCommand
  .command('generate')
  .description('Generate Mermaid diagram from data')
  .argument('<type>', 'Diagram type (graph|flowchart|sequence|gantt|state|er|journey)')
  .requiredOption('--data <json>', 'Data JSON for diagram generation')
  .option('--title <text>', 'Diagram title')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'markdown')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (type: string, options) => {
      const { client } = await initializeCommand({
        machineReadable: options.format?.toLowerCase() === 'json',
      });

      if (commandProgress(options)) console.log(chalk.bold('\n🎨 Generating Mermaid diagram...\n'));

      const data = safeParseJSON<Record<string, unknown>>(options.data, '--data');

      const content = await runMcpTool(
        client,
        'mermaid_generate',
        {
          diagram_type: type,
          data,
          ...(options.title ? { options: { title: options.title } } : {}),
        },
        { label: 'Generation', spinner: commandProgress(options) }
      );

      formatOutput(content, options.format);
    })
  );

// mermaid.query - Query by diagram content
mermaidCommand
  .command('query')
  .description('Query documents by diagram content')
  .argument('<query>', 'Query text to search in diagrams')
  .option('-t, --tenant <id>', 'Tenant ID')
  .option('-s, --space <id>', 'Space ID or name')
  .option('--diagram-type <type>', 'Filter by diagram type')
  .option('-k, --top-k <number>', 'Number of results', '10')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (query: string, options) => {
      const { config, client } = await initializeCommand({
        machineReadable: options.format?.toLowerCase() === 'json',
      });
      const { tenantId, spaceId } = await resolveSpace(client, options, config);

      if (commandProgress(options)) console.log(chalk.bold('\n🔎 Querying diagrams...\n'));

      const content = await runMcpTool(
        client,
        'mermaid_query',
        {
          tenant_id: tenantId,
          space_id: spaceId,
          pattern: query,
          diagram_type: options.diagramType,
          limit: parseIntOrThrow(options.topK, '--top-k'),
        },
        { label: 'Query', spinner: commandProgress(options) }
      );

      formatOutput(content, options.format);
    })
  );
