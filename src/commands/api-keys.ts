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
import type { MCPClient } from '../client/mcp-client';
import type { MCPApiKeyCreated } from '../client/types';
import { shortDate, timeAgo } from '../utils/dates';
import { tr } from '../utils/i18n';
import { keysLike, keyState, rightsLabel, type AccountKey } from '../utils/key-rights';
import { menuPageSize } from '../utils/menu-layout';
import { terminalText } from '../utils/terminal-text';

/**
 * Show the one-time secret on stderr, whatever the format: stdout stays pure
 * JSON for `> out.json`, and interactive users always see the alert.
 */
function printNewSecret(created: MCPApiKeyCreated, label: string): void {
  if (!created.secret) {
    process.stderr.write(
      chalk.red(tr('\n⚠️  The server did not return the secret of this key.\n\n'))
    );
    return;
  }
  process.stderr.write(
    chalk.yellow.bold(tr('\n⚠️  Save {0} NOW. It will not be shown again.\n', tr(label))) +
      chalk.bold(`  ${created.secret}\n\n`)
  );
}

/** Tables truncate long values: never print a cut secret next to the full one. */
function withoutSecretUnlessJson(created: MCPApiKeyCreated, format: string): unknown {
  if (format.toLowerCase() === 'json') return created;
  const { secret: _secret, key: _key, ...rest } = created;
  return rest;
}

const stateLabel = (key: AccountKey): string =>
  ({ active: tr('active'), revoked: tr('revoked'), expired: tr('expired') })[keyState(key)];

/** The keys of the account with what each may do; `●` marks the one in use. */
export function printKeys(keys: AccountKey[], apiKey: string, all = false): void {
  const alike = keysLike(apiKey, keys);
  const inUse = alike.length === 1 ? alike[0].id : undefined;
  const shown = all ? keys : keys.filter((key) => keyState(key) === 'active');
  formatOutput(
    shown.map((key) => ({
      ' ': key.id === inUse ? '●' : '',
      [tr('Name')]: terminalText(key.name),
      [tr('Rights')]: rightsLabel(key.scopes ?? []),
      ...(all && { [tr('State')]: stateLabel(key) }),
      [tr('Last use')]: timeAgo(key.last_used_at),
      [tr('Expires')]: key.expires_at ? shortDate(key.expires_at) : tr('never'),
      ID: key.id,
    })),
    'table'
  );
  if (inUse) console.log(chalk.gray(tr('● the key used here')));
  if (alike.length > 1)
    console.log(chalk.gray(tr('The key used here is one of these {0}.', alike.length)));
  if (shown.length < keys.length)
    console.log(
      chalk.gray(tr('{0} revoked or expired key(s) not shown: --all', keys.length - shown.length))
    );
}

/** By ID, or by name when only one active key has it. */
export function findKey(keys: AccountKey[], reference: string): AccountKey {
  const byId = keys.find((key) => key.id === reference);
  if (byId) return byId;
  const named = keys.filter((key) => key.name === reference && keyState(key) === 'active');
  if (named.length === 1) return named[0];
  throw new Error(
    named.length
      ? tr('{0} active keys have this name. Give the ID: deposium api-keys list', named.length)
      : tr('Key not found: {0}. See yours: deposium api-keys list', reference)
  );
}

async function chooseKey(keys: AccountKey[]): Promise<AccountKey | undefined> {
  const active = keys.filter((key) => keyState(key) === 'active');
  const { id } = await inquirer.prompt<{ id: string }>([
    {
      type: 'select',
      name: 'id',
      loop: false,
      pageSize: menuPageSize(active.length + 1, 'catalogue'),
      message: tr('Which key do you want to revoke?'),
      choices: [
        ...active.map((key) => ({
          value: key.id,
          name: `${terminalText(key.name)} — ${rightsLabel(key.scopes ?? [])}, ${tr('last use: {0}', timeAgo(key.last_used_at))}`,
        })),
        { value: '', name: tr('Back') },
      ],
    },
  ]);
  return active.find((key) => key.id === id);
}

/** Revoke a key after showing which one it is. Without a reference, choose it in a list. */
export async function revokeKey(
  client: MCPClient,
  apiKey: string,
  reference?: string,
  options: { yes?: boolean; silent?: boolean } = {}
): Promise<void> {
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  if (reference === undefined && !interactive)
    throw new Error(tr('Give the ID or the name of the key: deposium api-keys list'));
  const keys: AccountKey[] = await client.listApiKeys();
  const key = reference === undefined ? await chooseKey(keys) : findKey(keys, reference);
  if (!key) return;
  const name = terminalText(key.name);
  if (keyState(key) === 'revoked') {
    console.log(chalk.yellow(tr('This key is already revoked: {0}', name)));
    return;
  }

  const alike = keysLike(apiKey, keys);
  const mine = alike.some(({ id }) => id === key.id);
  if (!options.yes) {
    if (mine)
      console.log(
        chalk.yellow(
          alike.length === 1
            ? tr('⚠️  This is the key used here: the CLI will need another one.')
            : tr('⚠️  This may be the key used here.')
        )
      );
    const { confirmed } = await inquirer.prompt([
      {
        type: 'confirm',
        name: 'confirmed',
        message: chalk.red(
          tr('Revoke "{0}"? Every application that uses it stops working at once.', name)
        ),
        default: false,
      },
    ]);
    if (!confirmed) {
      console.log(chalk.gray(tr('Cancelled.')));
      return;
    }
  }
  await client.deleteApiKey(key.id);
  if (options.silent) return;
  console.log(chalk.green(tr('\n✅ Key revoked: {0}\n', name)));
  if (mine) console.log(chalk.gray(tr('To use another key: {0}\n', 'deposium auth login')));
}

export const apiKeysCommand = new Command('api-keys').description(
  'See, create and revoke your API keys, with what each one may do'
);

// api-keys.list — List API keys
apiKeysCommand
  .command('list')
  .alias('ls')
  .description('List your keys: rights, last use, and the one used here')
  .option('-a, --all', 'Show revoked and expired keys too')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const { client, config } = await initializeCommand({ machineReadable: isJson(options) });

      const keys = await client.listApiKeys();

      if (keys.length === 0 && !isJson(options)) {
        console.log(chalk.yellow(tr('No API keys found.')));
        if (commandProgress(options)) {
          console.log(chalk.gray(tr('Run `deposium api-keys create --name <n>` to create one.')));
        }
        return;
      }

      if (options.format.toLowerCase() === 'table')
        printKeys(keys, config.apiKey ?? '', options.all === true);
      else formatOutput(keys, options.format);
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
        console.log(chalk.bold(tr('\n🔑 Creating API key {0}...\n', chalk.cyan(options.name))));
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

// api-keys.revoke — End a key. `delete` is its former name.
apiKeysCommand
  .command('revoke')
  .aliases(['delete', 'rm'])
  .description('Revoke a key by ID or name; without one, choose it in a list')
  .argument('[key]', 'Key ID or name')
  .option('-y, --yes', 'Skip confirmation prompt')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (key: string | undefined, options) => {
      const { client, config } = await initializeCommand();
      await revokeKey(client, config.apiKey ?? '', key, options);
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
              tr('Rotate API key {0}? The current secret will stop working immediately.', id)
            ),
            default: false,
          },
        ]);

        if (!confirmed) {
          console.log(chalk.gray(tr('Cancelled.')));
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
        console.log(chalk.bold(tr('\n📊 Fetching usage for {0}...\n', chalk.cyan(id))));
      }

      const usage = await client.getApiKeyUsage(id);
      formatOutput(usage, options.format);
    })
  );
