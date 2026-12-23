import { Command } from 'commander';
import chalk from 'chalk';
import { formatOutput } from '../utils/formatter';
import { getConfig } from '../utils/config';
import {
  commandProgress,
  initializeCommand,
  withErrorHandling,
  runMcpTool,
} from '../utils/command-helpers';
import { parseIntOrThrow, parseOptionalInt } from '../utils/parsers';

export const queryHistoryCommand = new Command('query-history')
  .alias('qh')
  .description('Query history tracking and analytics');

/** Only sent when chosen: the server fills in the tenant of the API key. */
function tenantOf(options: { tenant?: string }): string | undefined {
  const tenant = options.tenant ?? getConfig().defaultTenant;
  return tenant === 'default' ? undefined : tenant;
}

/** ISO date of the start of a range such as `24h` or `7d`. */
function startOf(range: string): string {
  const match = /^(\d+)([hd])$/.exec(range);
  if (!match) throw new Error(`Invalid --time-range: '${range}'. Use for example 24h or 7d.`);
  const hours = Number(match[1]) * (match[2] === 'd' ? 24 : 1);
  return new Date(Date.now() - hours * 3_600_000).toISOString();
}

// query.log - Log a query
queryHistoryCommand
  .command('log')
  .description('Log a query to history')
  .argument('<query>', 'Query text')
  .option('-t, --tenant <id>', 'Tenant ID')
  .option('--tool <name>', 'Tool that ran the query', 'manual')
  .option('--results <number>', 'Number of results returned')
  .option('--latency <ms>', 'Query latency in milliseconds', '0')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (query: string, options) => {
      const { client } = await initializeCommand({
        machineReadable: options.format?.toLowerCase() === 'json',
      });

      const results = parseOptionalInt(options.results, '--results');

      if (commandProgress(options)) console.log(chalk.bold('\n📝 Logging query...\n'));

      const content = await runMcpTool(
        client,
        'query_log',
        {
          tenant_id: tenantOf(options),
          tool_name: options.tool,
          query_params: { query },
          execution_time_ms: parseIntOrThrow(options.latency, '--latency'),
          ...(results === undefined ? {} : { metadata: { results } }),
        },
        { label: 'Query log', spinner: commandProgress(options) }
      );

      formatOutput(content, options.format);
    })
  );

// query.export - Export query history
queryHistoryCommand
  .command('export')
  .description('Export query history to a Parquet file on the server and show its location')
  .option('-t, --tenant <id>', 'Tenant ID')
  .option('--include-results', 'Include the query results')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--time-range <range>', 'Time range, e.g. 24h or 7d', '24h')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const { client } = await initializeCommand({
        machineReadable: options.format?.toLowerCase() === 'json',
      });

      if (commandProgress(options)) console.log(chalk.bold('\n💾 Exporting query history...\n'));

      const content = await runMcpTool(
        client,
        'query_export',
        {
          tenant_id: tenantOf(options),
          start_date: startOf(options.timeRange),
          include_results: options.includeResults ?? false,
        },
        { label: 'Export', spinner: commandProgress(options) }
      );

      formatOutput(content, options.format);
    })
  );

// query.retrieve - Retrieve query history
queryHistoryCommand
  .command('retrieve')
  .description('Retrieve query history')
  .option('-t, --tenant <id>', 'Tenant ID')
  .option('--limit <number>', 'Number of queries', '50')
  .option('--time-range <range>', 'Only recent queries, e.g. 24h or 7d')
  .option('--query-type <type>', 'Filter by query type')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const { client } = await initializeCommand({
        machineReadable: options.format?.toLowerCase() === 'json',
      });

      if (commandProgress(options)) console.log(chalk.bold('\n📜 Retrieving query history...\n'));

      const content = await runMcpTool(
        client,
        'query_retrieve',
        {
          tenant_id: tenantOf(options),
          limit: parseIntOrThrow(options.limit, '--limit'),
          start_date: options.timeRange ? startOf(options.timeRange) : undefined,
          query_type: options.queryType,
        },
        { label: 'Retrieve', spinner: commandProgress(options) }
      );

      formatOutput(content, options.format);
    })
  );

// query.stats - Query statistics
queryHistoryCommand
  .command('stats')
  .description('Get query history statistics')
  .option('-t, --tenant <id>', 'Tenant ID')
  .option('--period <period>', 'Aggregation period (hour|day|week|month)', 'day')
  .option('--group-by <fields>', 'Comma-separated fields (user|tool|type|status)')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const { client } = await initializeCommand({
        machineReadable: options.format?.toLowerCase() === 'json',
      });

      if (commandProgress(options)) console.log(chalk.bold('\n📊 Fetching query statistics...\n'));

      const content = await runMcpTool(
        client,
        'query_stats',
        {
          tenant_id: tenantOf(options),
          period: options.period,
          group_by: options.groupBy?.split(',').map((field: string) => field.trim()),
        },
        { label: 'Stats', spinner: commandProgress(options) }
      );

      formatOutput(content, options.format);
    })
  );

// query.cleanup - Cleanup old queries
queryHistoryCommand
  .command('cleanup', { hidden: true })
  .description('Server-internal query retention (unavailable to public CLI callers)')
  .option('--older-than <days>', 'Delete queries older than N days', '90')
  .option('--confirm', 'Skip confirmation prompt')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async () => {
      throw new Error(
        'query_cleanup is a server-internal operation, unavailable to public CLI callers. No history was changed.'
      );
    })
  );
