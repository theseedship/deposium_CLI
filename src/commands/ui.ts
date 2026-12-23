import { Command } from 'commander';
import chalk from 'chalk';
import { formatOutput } from '../utils/formatter';
import {
  commandProgress,
  initializeCommand,
  resolveSpace,
  withErrorHandling,
  runMcpTool,
} from '../utils/command-helpers';
import { parseIntOrThrow } from '../utils/parsers';

export const uiCommand = new Command('ui').description(
  'Fetch MCP app resources for a compatible UI host (not a terminal dashboard)'
);

// ui.show_dashboard - Interactive HTML dashboard
uiCommand
  .command('dashboard')
  .description('Fetch the HTML dashboard resource (requires an MCP app host)')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const { client } = await initializeCommand({
        machineReadable: options.format?.toLowerCase() === 'json',
      });

      if (commandProgress(options)) console.log(chalk.bold('\n🎨 Fetching dashboard...\n'));

      const content = await runMcpTool(
        client,
        'ui_show_dashboard',
        {},
        { label: 'Dashboard', spinner: commandProgress(options) }
      );

      formatOutput(content, options.format, { raw: true });
    })
  );

// ui.show_search - Visual search interface
uiCommand
  .command('search-ui')
  .description('Fetch the visual search resource (requires an MCP app host)')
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

      if (commandProgress(options)) console.log(chalk.bold('\n🔍 Fetching search interface...\n'));

      const content = await runMcpTool(
        client,
        'ui_show_search',
        { tenant_id: tenantId, space_id: spaceId },
        { label: 'Search UI', spinner: commandProgress(options) }
      );

      formatOutput(content, options.format, { raw: true });
    })
  );

// ui.show_health - Real-time health monitor
uiCommand
  .command('health-monitor')
  .description('Fetch the health monitor resource (requires an MCP app host)')
  .option('--refresh <seconds>', 'Refresh interval in seconds', '5')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const { client } = await initializeCommand({
        machineReadable: options.format?.toLowerCase() === 'json',
      });

      if (commandProgress(options)) console.log(chalk.bold('\n💚 Fetching health monitor...\n'));

      const content = await runMcpTool(
        client,
        'ui_show_health',
        {
          refresh_interval: parseIntOrThrow(options.refresh, '--refresh') * 1000,
        },
        { label: 'Health monitor', spinner: commandProgress(options) }
      );

      formatOutput(content, options.format, { raw: true });
    })
  );

// ui.show_tools - MCP tools explorer
uiCommand
  .command('tools-explorer')
  .description('Fetch the tools explorer resource (requires an MCP app host)')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const { client } = await initializeCommand({
        machineReadable: options.format?.toLowerCase() === 'json',
      });

      if (commandProgress(options)) console.log(chalk.bold('\n🛠️  Fetching tools explorer...\n'));

      const content = await runMcpTool(
        client,
        'ui_show_tools',
        {},
        { label: 'Tools explorer', spinner: commandProgress(options) }
      );

      formatOutput(content, options.format, { raw: true });
    })
  );

// ui.show_embeddings - Embeddings queue monitor
uiCommand
  .command('embeddings-monitor')
  .description('Fetch the embeddings monitor resource (requires an MCP app host)')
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

      if (commandProgress(options))
        console.log(chalk.bold('\n⚡ Fetching embeddings monitor...\n'));

      const content = await runMcpTool(
        client,
        'ui_show_embeddings',
        { tenant_id: tenantId, space_id: spaceId },
        { label: 'Embeddings monitor', spinner: commandProgress(options) }
      );

      formatOutput(content, options.format, { raw: true });
    })
  );
