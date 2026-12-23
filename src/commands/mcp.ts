import chalk from 'chalk';
import { Command } from 'commander';
import { askMcpServer, runMcpBridge, type McpServerConnection } from '../client/mcp-bridge';
import { approveStoredKeyFor } from '../utils/auth';
import { initializeCommand, withErrorHandling } from '../utils/command-helpers';
import { enforceUrlSecurity, getMcpServerUrl } from '../utils/config';
import { tr } from '../utils/i18n';
import { terminalText } from '../utils/terminal-text';

import pkg from '../../package.json';

async function connect(
  options: { url?: string },
  machineReadable: boolean
): Promise<McpServerConnection> {
  const { baseUrl, apiKey } = await initializeCommand({ machineReadable });
  const url = options.url ?? getMcpServerUrl(baseUrl);
  if (!url) {
    throw new Error(
      tr('Add --url <address>: the MCP server that goes with {0} is not known.', baseUrl)
    );
  }
  enforceUrlSecurity(url);
  await approveStoredKeyFor(url, { machineReadable });
  return { url, apiKey, userAgent: `${pkg.name}/${pkg.version} (mcp)` };
}

/** In a terminal nobody speaks the protocol: check the connection and explain the setup. */
async function explainSetup(options: { url?: string }): Promise<void> {
  const server = await connect(options, false);
  // This request needs a valid key; `initialize` and `tools/list` are public.
  for await (const { error } of askMcpServer(server, {
    jsonrpc: '2.0',
    id: 1,
    method: 'resources/list',
  })) {
    if (error) throw new Error(terminalText(error.message));
  }
  const args = ['mcp', ...(options.url ? ['--url', options.url] : [])];
  console.log(chalk.green(tr('\n✅ {0} accepts your key.', server.url)));
  console.log(tr('\nYour assistant starts this command itself. Claude Code:'));
  console.log(chalk.cyan(`\n  claude mcp add deposium -- deposium ${args.join(' ')}`));
  console.log(tr('\nClaude Desktop, Cursor and others, in their MCP configuration file:\n'));
  console.log(
    chalk.cyan(JSON.stringify({ mcpServers: { deposium: { command: 'deposium', args } } }, null, 2))
  );
  console.log(
    chalk.gray(
      tr(
        '\nThe assistant can do everything your key allows. For a read-only assistant, create a key with\ndeposium api-keys create --name assistant --scopes read, and give it as DEPOSIUM_API_KEY in "env".\n'
      )
    )
  );
}

export const mcpCommand = new Command('mcp')
  .description('Connect an AI assistant to Deposium with your saved key')
  .option('--url <address>', 'MCP server address, for a self-hosted Deposium')
  .action(
    withErrorHandling(async (options: { url?: string }) => {
      if (process.stdin.isTTY) return explainSetup(options);
      // Standard output carries the protocol: any other text there breaks the client.
      console.log = console.error;
      await runMcpBridge(await connect(options, true), process.stdin, process.stdout);
    })
  );
