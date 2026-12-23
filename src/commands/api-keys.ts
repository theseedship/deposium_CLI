import { Command } from 'commander';
import chalk from 'chalk';
import inquirer from 'inquirer';
import { formatOutput } from '../utils/formatter';
import {
  commandProgress,
  initializeCommand,
  isJson,
  withErrorHandling,
} from '../utils/command-helpers';
import type { MCPApiKeyCreated } from '../client/types';

/**
 * Show the one-time secret on stderr, whatever the format: stdout stays pure
 * JSON for `> out.json`, and interactive users always see the alert.
 */
function printNewSecret(created: MCPApiKeyCreated, label: string): void {
  if (!created.secret) {
    process.stderr.write(chalk.red('\n⚠️  The server did not return the secret of this key.\n\n'));
    return;
  }
  process.stderr.write(
    chalk.yellow.bold(`\n⚠️  Save ${label} NOW. It will not be shown again.\n`) +
      chalk.bold(`  ${created.secret}\n\n`)
  );
}

/** Tables truncate long values: never print a cut secret next to the full one. */
function withoutSecretUnlessJson(created: MCPApiKeyCreated, format: string): unknown {
  if (format.toLowerCase() === 'json') return created;
  const { secret: _secret, key: _key, ...rest } = created;
  return rest;
}

export const apiKeysCommand = new Command('api-keys').description(
  'Manage server-side API keys (list, create, delete, rotate, usage)'
);

// api-keys.list — List API keys
apiKeysCommand
  .command('list')
  .alias('ls')
  .description('List API keys on your account')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const { client } = await initializeCommand({ machineReadable: isJson(options) });

      if (commandProgress(options)) {
        console.log(chalk.bold('\n🔑 Listing API keys...\n'));
      }

      const keys = await client.listApiKeys();

      if (keys.length === 0 && !isJson(options)) {
        console.log(chalk.yellow('No API keys found.'));
        if (commandProgress(options)) {
          console.log(chalk.gray('Run `deposium api-keys create --name <n>` to create one.'));
        }
        return;
      }

      if (commandProgress(options)) {
        console.log(chalk.gray(`Found ${keys.length} key(s)\n`));
      }

      formatOutput(keys, options.format);
    })
  );

// api-keys.create — Create a new API key
apiKeysCommand
  .command('create')
  .alias('new')
  .description('Create a new API key (requires `api_access` feature on your plan)')
  .requiredOption('-n, --name <name>', 'Human-readable name for the key')
  .option(
    '-s, --scopes <list>',
    'Comma-separated scopes (e.g. read,write,execute,execute:network,admin). Default: read'
  )
  .option(
    '-t, --tier <tier>',
    'Rate-limit tier (free|pro|enterprise) — server may override based on plan'
  )
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'json')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const { client } = await initializeCommand({ machineReadable: isJson(options) });

      if (commandProgress(options)) {
        console.log(chalk.bold(`\n🔑 Creating API key ${chalk.cyan(options.name)}...\n`));
      }

      const created = await client.createApiKey({
        name: options.name,
        scopes: options.scopes ? options.scopes.split(',').map((s: string) => s.trim()) : undefined,
        rate_limit_tier: options.tier,
      });

      printNewSecret(created, 'this secret');
      if (!options.scopes) {
        process.stderr.write(
          chalk.yellow(
            'ℹ️  No --scopes given: this key is read-only and cannot upload or change anything.\n' +
              '   For a key that can write, use --scopes read,write.\n\n'
          )
        );
      }

      formatOutput(withoutSecretUnlessJson(created, options.format), options.format);
    })
  );

// api-keys.delete — Delete an API key
apiKeysCommand
  .command('delete')
  .alias('rm')
  .description('Delete an API key by ID')
  .argument('<id>', 'API key ID')
  .option('-y, --yes', 'Skip confirmation prompt')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (id: string, options) => {
      const { client } = await initializeCommand();

      if (!options.yes) {
        const { confirmed } = await inquirer.prompt([
          {
            type: 'confirm',
            name: 'confirmed',
            message: chalk.red(
              `Delete API key ${id}? Any application using it will stop working immediately.`
            ),
            default: false,
          },
        ]);

        if (!confirmed) {
          console.log(chalk.gray('Cancelled.'));
          return;
        }
      }

      await client.deleteApiKey(id);

      if (!options.silent) {
        console.log(chalk.green(`\n✅ API key ${id} deleted\n`));
      }
    })
  );

// api-keys.rotate — Rotate an API key
apiKeysCommand
  .command('rotate')
  .description('Rotate an API key — old secret is invalidated, new one issued')
  .argument('<id>', 'API key ID')
  .option('-y, --yes', 'Skip confirmation prompt')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'json')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (id: string, options) => {
      const { client } = await initializeCommand({ machineReadable: isJson(options) });

      if (!options.yes) {
        const { confirmed } = await inquirer.prompt([
          {
            type: 'confirm',
            name: 'confirmed',
            message: chalk.yellow(
              `Rotate API key ${id}? The current secret will stop working immediately.`
            ),
            default: false,
          },
        ]);

        if (!confirmed) {
          console.log(chalk.gray('Cancelled.'));
          return;
        }
      }

      const rotated = await client.rotateApiKey(id);

      printNewSecret(rotated, 'this NEW secret');

      formatOutput(withoutSecretUnlessJson(rotated, options.format), options.format);
    })
  );

// api-keys.usage — Get usage stats for a key
apiKeysCommand
  .command('usage')
  .description('Show usage statistics for an API key')
  .argument('<id>', 'API key ID')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'json')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (id: string, options) => {
      const { client } = await initializeCommand({ machineReadable: isJson(options) });

      if (commandProgress(options)) {
        console.log(chalk.bold(`\n📊 Fetching usage for ${chalk.cyan(id)}...\n`));
      }

      const usage = await client.getApiKeyUsage(id);
      formatOutput(usage, options.format);
    })
  );
