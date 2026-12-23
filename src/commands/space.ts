import { Command } from 'commander';
import chalk from 'chalk';
import { formatOutput } from '../utils/formatter';
import {
  getErrorMessage,
  initializeCommand,
  withErrorHandling,
  runMcpTool,
} from '../utils/command-helpers';
import { findSpace } from '../utils/space-ref';
import { tr } from '../utils/i18n';
import type { MCPSpace } from '../client/types';

/** The fields people read; `--format json` keeps them all. */
function spaceRow(space: MCPSpace): Record<string, unknown> {
  return {
    [tr('Name')]: space.name,
    [tr('Files')]: space.fileCount,
    [tr('Role')]: space.userRole,
    ID: space.id,
  };
}

export const spaceCommand = new Command('space').description(
  'Manage workspaces (list, show, create)'
);

// space.list — List all spaces accessible to the authenticated user
spaceCommand
  .command('list')
  .alias('ls')
  .description('List all spaces accessible to your API key')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const format = options.format.toLowerCase();
      const progress = !options.silent && format !== 'json';
      const { client } = await initializeCommand({ machineReadable: format === 'json' });

      if (progress) {
        console.log(chalk.bold('\n📂 Fetching spaces...\n'));
      }

      const spaces = await client.listSpaces();

      if (spaces.length === 0) {
        if (format === 'json') formatOutput([], 'json');
        else console.log(chalk.yellow('No spaces found.'));
        return;
      }

      if (progress) {
        console.log(chalk.gray(`Found ${spaces.length} space${spaces.length > 1 ? 's' : ''}\n`));
      }

      formatOutput(format === 'json' ? spaces : spaces.map(spaceRow), format);
    })
  );

// space.show — Show details of a specific space
spaceCommand
  .command('show')
  .alias('info')
  .description('Show details of a specific space')
  .argument('<space>', 'Space ID or name')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (reference: string, options) => {
      const format = options.format.toLowerCase();
      const progress = !options.silent && format !== 'json';
      const { client } = await initializeCommand({ machineReadable: format === 'json' });

      if (progress) {
        console.log(chalk.bold(`\n📂 Fetching space ${chalk.cyan(reference)}...\n`));
      }

      // Server doesn't expose GET /api/spaces/:id, so we filter the list.
      const spaces = await client.listSpaces();
      let space: MCPSpace;
      try {
        space = findSpace(spaces, reference);
      } catch (error) {
        if (format === 'json')
          formatOutput({ error: 'SPACE_NOT_FOUND', message: getErrorMessage(error) }, 'json');
        throw error;
      }
      const summary = {
        ...spaceRow(space),
        [tr('Description')]: space.description,
        [tr('Owner')]: space.ownerName,
        [tr('Created')]: space.createdAt?.slice(0, 10),
      };
      formatOutput(format === 'json' ? space : summary, format);
    })
  );

// space.create — Create a new space via the deposium_admin macro tool
spaceCommand
  .command('create')
  .alias('new')
  .description('Create a new space')
  .argument('<name>', 'Space name')
  .option('-d, --description <text>', 'Space description')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (name: string, options) => {
      const format = options.format.toLowerCase();
      const progress = !options.silent && format !== 'json';
      const { client } = await initializeCommand({ machineReadable: format === 'json' });

      if (progress) {
        console.log(chalk.bold(`\n📂 Creating space ${chalk.cyan(name)}...\n`));
      }

      const content = await runMcpTool(
        client,
        'deposium_admin',
        {
          operation: 'create_space',
          name,
          description: options.description,
        },
        { label: 'Create', spinner: progress }
      );

      // `formatOutput` renders the created entity below — no need for a
      // second "Space created" banner above it (audit I5: cosmetic dedupe).
      formatOutput(content, options.format);
    })
  );
