#!/usr/bin/env node

import './utils/debug-env'; // First: `debug` reads DEBUG when it is loaded
import { Command } from 'commander';
import chalk from 'chalk';
import { askCommand } from './commands/ask';
import { callCommand } from './commands/call';
import { chatCommand } from './commands/chat';
import { searchCommand } from './commands/search';
import { graphCommand } from './commands/graph';
import { corpusCommand } from './commands/corpus';
import { compoundCommand } from './commands/compound';
import { configCommand } from './commands/config';
import { healthCommand } from './commands/health';
import { authCommand } from './commands/auth';
import { intelligenceCommand } from './commands/intelligence';
import { leanragCommand } from './commands/leanrag';
import { mcpCommand } from './commands/mcp';
import { mermaidCommand } from './commands/mermaid';
import { evaluateCommand } from './commands/evaluate';
import { dspyCommand } from './commands/dspy';
import { uiCommand } from './commands/ui';
import { logsCommand } from './commands/logs';
import { queryHistoryCommand } from './commands/query-history';
import { duckdbCommand } from './commands/duckdb';
import { toolsCommand } from './commands/tools';
import { uploadBatchCommand } from './commands/upload-batch';
import { benchmarkCommand } from './commands/benchmark';
import { spaceCommand } from './commands/space';
import { filesCommand } from './commands/files';
import { apiKeysCommand } from './commands/api-keys';
import { validateCommand } from './commands/validate';
import { temporalAssertionCommand } from './commands/temporal-assertion';
import { runPreflight } from './utils/cli-preflight';
import { getErrorMessage } from './utils/command-helpers';
import pkg from '../package.json';
import { forwardStartupUpdateSignal, offerStartupUpdate } from './utils/startup-update';
import { configureDefaultAction } from './utils/cli-default-action';
import { settingsCommand } from './commands/settings';
import { getSavedPreferences } from './utils/config';
import { initializeLanguage, readLanguageOption, tr } from './utils/i18n';
import { configureLanguageHelp } from './utils/cli-language-help';
import { localizePrompts } from './utils/prompt-language';

// ============================================================================
// Graceful Shutdown Handlers
// ============================================================================

let isShuttingDown = false;

/**
 * Handle graceful shutdown on SIGTERM/SIGINT
 * Ensures clean exit without orphaned processes or connections
 */
function handleShutdown(signal: NodeJS.Signals): void {
  if (forwardStartupUpdateSignal(signal)) return;
  if (isShuttingDown) {
    // Force exit if already shutting down (user pressed Ctrl+C twice)
    console.log(chalk.red(tr('\nForce exit...')));
    process.exit(1);
  }

  isShuttingDown = true;
  console.log(chalk.yellow(tr('\n\n🛑 Received {0}, shutting down gracefully...', signal)));

  // Give a short time for cleanup, then exit
  setTimeout(() => {
    console.log(chalk.gray(tr('Cleanup complete. Goodbye!')));
    process.exit(0);
  }, 100);
}

// Register signal handlers
process.on('SIGTERM', () => handleShutdown('SIGTERM'));
process.on('SIGINT', () => handleShutdown('SIGINT'));

// Handle uncaught errors gracefully
process.on('uncaughtException', (error: Error) => {
  console.error(chalk.red(tr('\n❌ Unexpected error:')), getErrorMessage(error));
  if (process.env.DEBUG) {
    console.error(chalk.gray(error.stack ?? ''));
  }
  process.exit(1);
});

process.on('unhandledRejection', (reason: unknown) => {
  const message = getErrorMessage(reason);
  console.error(chalk.red(tr('\n❌ Unhandled promise rejection:')), message);
  if (process.env.DEBUG && reason instanceof Error) {
    console.error(chalk.gray(reason.stack ?? ''));
  }
  process.exit(1);
});

// ============================================================================
// CLI Setup
// ============================================================================

const program = new Command();

program
  .name('deposium')
  .description(
    'Send your documents to Deposium, search them and ask questions, from a terminal or a script'
  )
  .version(pkg.version)
  .option('--lang <language>', 'Use fr or en for this invocation without saving it')
  .option('--no-update', 'Skip the interactive startup update check')
  .option('--insecure', 'Allow insecure HTTP connections to non-localhost servers')
  .hook('preAction', async () => {
    // The command name is settled FIRST: `runPreflight` reads nothing at all for a command
    // that does not use the API, so the offline verifier never resolves a base URL (and
    // never trips over an http:// non-localhost one configured without --insecure).
    const globalOpts = program.opts<{ insecure?: boolean }>();
    runPreflight(program.args[0], { insecure: globalOpts.insecure });
  });

// Commands, in the order and groups that `deposium --help` shows
program.commandsGroup('Ask and search:');
program.addCommand(askCommand);
program.addCommand(chatCommand);
program.addCommand(searchCommand);

program.commandsGroup('Spaces and documents:');
program.addCommand(spaceCommand);
program.addCommand(filesCommand);
program.addCommand(uploadBatchCommand, { hidden: true });
program.addCommand(corpusCommand);

program.commandsGroup('Scripts and integrations:');
program.addCommand(callCommand);
program.addCommand(toolsCommand);
program.addCommand(mcpCommand);

program.commandsGroup('Explore:');
program.addCommand(graphCommand);
program.addCommand(mermaidCommand);
program.addCommand(compoundCommand);

// Still callable, but not for daily use: they show how the server works inside,
// or the server reserves them, or only an MCP app host can display the answer.
for (const command of [
  intelligenceCommand,
  evaluateCommand,
  queryHistoryCommand,
  validateCommand,
  temporalAssertionCommand,
  dspyCommand,
  leanragCommand,
  benchmarkCommand,
  uiCommand,
  logsCommand,
  duckdbCommand,
])
  program.addCommand(command, { hidden: true });
program.addHelpText('after', () =>
  tr(
    '\nStart here:\n  deposium                          Open the menu\n  deposium auth status              See what your key can do\n  deposium files upload ./folder    Send a folder: price first, then a confirmation\n\nDiagnostics, for support: intelligence, evaluate, query-history, validate, temporal-assertion'
  )
);

program.commandsGroup('Account and settings:');
program.addCommand(authCommand);
program.addCommand(apiKeysCommand);
program.addCommand(settingsCommand);
program.addCommand(configCommand);
program.addCommand(healthCommand);
program
  .command('interactive')
  .alias('i')
  .description('Open the menu, as deposium alone does')
  .action(openInteractiveMenu);

configureDefaultAction(program, openInteractiveMenu);

// Interactive mode
async function openInteractiveMenu(): Promise<void> {
  const { startInteractive } = await import('./interactive.js');
  await startInteractive(pkg.version);
}

async function runCli(): Promise<void> {
  const args = process.argv.slice(2);
  initializeLanguage(getSavedPreferences().language);
  try {
    initializeLanguage(getSavedPreferences().language, readLanguageOption(args));
  } catch (error) {
    program.error(error instanceof Error ? error.message : tr('Unknown error'), { exitCode: 2 });
  }
  configureLanguageHelp(program);
  localizePrompts();
  const updatedExitCode = await offerStartupUpdate(pkg.version, args);
  if (updatedExitCode !== undefined) {
    process.exitCode = updatedExitCode;
    return;
  }
  await program.parseAsync(process.argv);
}

// A prompt whose input ends (no terminal, closed pipe) never settles: Node then
// runs out of work and exits 0, as if the command had succeeded.
let finished = false;
process.once('beforeExit', () => {
  if (finished) return;
  console.error(
    chalk.red(
      tr(
        '\n❌ Input ended before the command finished. Run it in a terminal, or set DEPOSIUM_API_KEY for scripts.'
      )
    )
  );
  process.exitCode = 1;
});

void runCli().finally(() => {
  finished = true;
});
