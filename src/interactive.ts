import { tr } from './utils/i18n';
import inquirer from 'inquirer';
import { menuPageSize } from './utils/menu-layout';
import chalk from 'chalk';
import { MCPClient } from './client/mcp-client';
import { formatOutput } from './utils/formatter';
import { ChatHistory } from './utils/chat-history';
import { startChat } from './chat';
import { initializeCommand, getErrorMessage, warnIfPartial } from './utils/command-helpers';
import { selectChatScope } from './utils/chat-scope';
import { mcpErrorMessage, toolAnswer } from './utils/mcp-content';
import { corpusCounts, corpusStatsRequest, searchRequest } from './utils/document-tools';
import { checkEntitiesFound, graphRequest, printGraph } from './utils/graph-tools';
import { runCompoundAnalysis } from './utils/compound-analysis';
import type { DeposiumConfig } from './utils/config';
import { openSettings } from './utils/settings';
import { verifiedCliContext, printCliContext } from './utils/preferences';
import { browseToolCatalogue } from './utils/tool-catalogue';
import { openHome } from './utils/home';
import { openKeys } from './utils/menu-keys';
import { pickFolder } from './utils/pick-folder';
import { readFilesState } from './utils/upload-wait';
import { uploadFiles } from './commands/files-upload';
import { printFilesState } from './commands/files-status';

/** Public terminal operations. Internal routers and database administration are not menu actions. */
export const MAIN_OPERATIONS = [
  {
    group: 'Documents',
    name: 'Ask — questions about the documents of a space',
    value: 'chat',
    icon: '💬',
  },
  { group: 'Documents', name: 'Search — find passages in a space', value: 'search', icon: '🔎' },
  {
    group: 'Documents',
    name: 'Import — send files or a whole folder',
    value: 'import',
    icon: '📤',
  },
  { group: 'Documents', name: 'My files — are they indexed?', value: 'files', icon: '📄' },
  { group: 'Account', name: 'API key — what it can do, change, revoke', value: 'keys', icon: '🔑' },
  {
    group: 'Account',
    name: 'Settings — language and default space',
    value: 'settings',
    icon: '🔧',
  },
  {
    group: 'More',
    name: 'Explore — statistics, relations, general AI',
    value: 'advanced',
    icon: '🧭',
  },
  { group: 'More', name: 'Exit', value: 'exit', icon: '👋' },
];

function mainChoices(): Array<
  { name: string; value: string } | InstanceType<typeof inquirer.Separator>
> {
  return MAIN_OPERATIONS.flatMap(({ group, name, value, icon }, index) => [
    ...(group === MAIN_OPERATIONS[index - 1]?.group
      ? []
      : [new inquirer.Separator(chalk.gray(`── ${tr(group)}`))]),
    { value, name: `${icon}  ${tr(name)}` },
  ]);
}

/** Select an authorized named space, using the configured default only as a picker preference.
 * Throws on catalogue failure or an inaccessible explicit selection; never broadens scope.
 */
export async function interactiveScope(client: MCPClient, config: DeposiumConfig) {
  const selected = await selectChatScope(
    client,
    {
      initialSpace: config.defaultSpace === 'default' ? undefined : config.defaultSpace,
      promptMessage: tr('Choose an accessible space:'),
    },
    true
  );
  console.log(chalk.cyan(tr('Space: {0}', selected.label)));
  // The authenticated server resolves the tenant; an ID is never fabricated here.
  return { space_id: selected.spaceIds[0], label: selected.label };
}

async function input(message: string): Promise<string> {
  const answer = await inquirer.prompt<{ value: string }>([
    {
      type: 'input',
      name: 'value',
      message,
      validate: (value: string) => value.trim().length > 0 || tr('Enter a value.'),
    },
  ]);
  return answer.value;
}

async function readTool(client: MCPClient, tool: string, args: Record<string, unknown>) {
  const result = await client.callTool(tool, args, { spinner: true });
  if (result.isError) throw new Error(mcpErrorMessage(result.content));
  warnIfPartial(result.content);
  return result.content;
}

async function showTool(client: MCPClient, tool: string, args: Record<string, unknown>) {
  formatOutput(await readTool(client, tool, args));
}

/** Keep only successful exchanges and send previous conversation as optional text. */
export async function interactiveCompound(client: MCPClient, history: ChatHistory, query: string) {
  formatOutput(await runCompoundAnalysis(client, history, query), 'markdown');
}

/** Let the user inspect, clear or decline prior Compound context before another request. */
export async function prepareCompoundHistory(history: ChatHistory): Promise<boolean> {
  while (!history.isEmpty()) {
    const { context } = await inquirer.prompt<{ context: string }>([
      {
        type: 'select',
        name: 'context',
        pageSize: menuPageSize(4),
        loop: false,
        message: tr('Compound conversation context:'),
        choices: [
          { name: tr('Start a new context (clear previous exchanges)'), value: 'clear' },
          { name: tr('Continue with previous exchanges'), value: 'continue' },
          { name: tr('View previous exchanges'), value: 'view' },
          { name: tr('Back without sending a question'), value: 'back' },
        ],
      },
    ]);
    if (context === 'back') return false;
    if (context === 'continue') return true;
    if (context === 'clear') history.clear();
    else history.display();
  }
  return true;
}

async function advanced(history: ChatHistory) {
  const { action } = await inquirer.prompt<{ action: string }>([
    {
      type: 'select',
      name: 'action',
      pageSize: menuPageSize(7),
      loop: false,
      message: tr('Advanced operation:'),
      choices: [
        { name: tr('Statistics — documents of a space and their state'), value: 'corpus' },
        { name: tr('Relations — what is linked to a name'), value: 'neighbors' },
        { name: tr('Groups — names linked together in a space'), value: 'components' },
        { name: tr('General AI — without your documents, with the web'), value: 'compound' },
        { name: tr('Server health'), value: 'health' },
        { name: tr('Tools for developers (MCP)'), value: 'tools' },
        { name: tr('All commands'), value: 'reference' },
        { name: tr('Back'), value: 'back' },
      ],
    },
  ]);
  if (action === 'back') return;
  if (action === 'reference') {
    console.log(tr('Run deposium <command> --help for arguments and prerequisites.'));
    console.log('https://docs.deposium.ai/cli/');
    return;
  }
  const { client, config } = await initializeCommand();
  if (action === 'compound') {
    if (!(await prepareCompoundHistory(history))) return;
    console.log(
      tr(
        'This operation does not select or search one of your document spaces. To summarize your files, return to Chat. General AI may use server reasoning and web tools.'
      )
    );
    await interactiveCompound(client, history, await input(tr('Question:')));
  } else if (action === 'components' || action === 'neighbors') {
    const scope = await interactiveScope(client, config);
    const operation = action === 'neighbors' ? 'neighbors' : 'components';
    const args =
      operation === 'neighbors'
        ? { start_entity: await input(tr('Name of the entity:')), max_hops: 1 }
        : {};
    const answer = toolAnswer(
      await readTool(client, ...graphRequest(operation, scope.space_id, args))
    );
    checkEntitiesFound(answer);
    printGraph(operation, answer);
  } else if (action === 'corpus') {
    const scope = await interactiveScope(client, config);
    const content = await readTool(client, ...corpusStatsRequest(scope.space_id));
    formatOutput(corpusCounts(content));
  } else if (action === 'health') {
    formatOutput(await client.health(), 'table');
    printCliContext(await verifiedCliContext(client, config));
  } else if (action === 'tools') await browseToolCatalogue(client);
}

/** Choose a folder, see what will be sent and its price, confirm, follow the progress. */
async function importFiles(client: MCPClient, config: DeposiumConfig): Promise<void> {
  const source = await pickFolder();
  if (!source) return;
  const scope = await interactiveScope(client, config);
  await uploadFiles(
    // As it is: a folder may be called "reports [2026]".
    [source],
    { confirm: true, wait: true, spaceName: scope.label, format: 'text' },
    scope.space_id
  );
  process.exitCode = 0;
}

async function showFiles(client: MCPClient): Promise<void> {
  const { items } = await client.listDocuments({ limit: 20 });
  if (!items.length) return console.log(chalk.yellow(tr('No document yet. Choose "Import".')));
  const state = await readFilesState(
    client,
    items.map(({ id }) => String(id))
  );
  printFilesState(state.files, 'table');
}

export async function startInteractive(version = ''): Promise<void> {
  await openHome(version);
  const history = new ChatHistory(10);
  while (true) {
    const { command } = await inquirer.prompt<{ command: string }>([
      {
        type: 'select',
        name: 'command',
        pageSize: menuPageSize(MAIN_OPERATIONS.length + 3),
        loop: false,
        message: tr('Select an operation:'),
        choices: mainChoices(),
      },
    ]);
    if (command === 'exit') return;
    try {
      if (command === 'settings') {
        await openSettings();
        continue;
      }
      if (command === 'keys') {
        await openKeys();
        continue;
      }
      if (command === 'chat') {
        await startChat();
        continue;
      }
      if (command === 'advanced') {
        await advanced(history);
        continue;
      }
      const { client, config } = await initializeCommand();
      if (command === 'search') {
        const scope = await interactiveScope(client, config);
        const query = await input(tr('Search for:'));
        await showTool(client, ...searchRequest(query, scope.space_id));
      } else if (command === 'import') await importFiles(client, config);
      else if (command === 'files') await showFiles(client);
    } catch (error) {
      console.error(chalk.red(tr('Operation failed:')), getErrorMessage(error));
      console.error(
        tr(
          'Check the selected space, authentication and permissions. Use deposium <command> --help for requirements.'
        )
      );
    }
  }
}
