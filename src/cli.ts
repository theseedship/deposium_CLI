#!/usr/bin/env node

import './utils/debug-env'; // First: `debug` reads DEBUG when it is loaded
import { Command } from 'commander';
import chalk from 'chalk';
import { searchCommand } from './commands/search';
import { graphCommand } from './commands/graph';
import { corpusCommand } from './commands/corpus';
import { compoundCommand } from './commands/compound';
import { configCommand } from './commands/config';
import { healthCommand } from './commands/health';
import { authCommand } from './commands/auth';
import { intelligenceCommand } from './commands/intelligence';
import { leanragCommand } from './commands/leanrag';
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
  .description('🚀 Deposium CLI\nDocument search, graph queries, and AI workflows via Deposium API')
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

// Commands
program.addCommand(authCommand);
program.addCommand(toolsCommand);
program.addCommand(searchCommand);
program.addCommand(graphCommand);
program.addCommand(corpusCommand);
program.addCommand(compoundCommand);
program.addCommand(configCommand);
program.addCommand(settingsCommand);
program.addCommand(healthCommand);
program.addCommand(intelligenceCommand);
program.addCommand(leanragCommand);
program.addCommand(mermaidCommand);
program.addCommand(evaluateCommand);
program.addCommand(dspyCommand);
program.addCommand(uiCommand);
program.addCommand(logsCommand, { hidden: true });
program.addCommand(queryHistoryCommand);
program.addCommand(duckdbCommand, { hidden: true });
program.addCommand(uploadBatchCommand);
program.addCommand(benchmarkCommand);
program.addCommand(spaceCommand);
program.addCommand(filesCommand);
program.addCommand(apiKeysCommand);
program.addCommand(validateCommand);
program.addCommand(temporalAssertionCommand);

// Interactive mode
async function openInteractiveMenu(): Promise<void> {
  const { startInteractive } = await import('./interactive.js');
  await startInteractive();
}

configureDefaultAction(program, openInteractiveMenu);

program
  .command('interactive')
  .alias('i')
  .description('Start interactive mode (REPL)')
  .action(openInteractiveMenu);

// Chat mode
const VALID_ON_AMBIGUOUS = ['prompt', 'fail', 'dump', 'pick-first'] as const;
type OnAmbiguousMode = (typeof VALID_ON_AMBIGUOUS)[number];

program
  .command('chat')
  .description('Start AI chat mode (continuous conversation)')
  .option('-s, --space <id>', 'Chat in one accessible space')
  .option('--verbose', 'Show all verification notes after the answer')
  .option('--direct', 'Bypass Edge Runtime, connect directly to MCP server (dev only)')
  .option(
    '--on-ambiguous <mode>',
    `HITL policy when the server pauses for input — one of: ${VALID_ON_AMBIGUOUS.join('|')}. ` +
      `Defaults to 'prompt' in a TTY, 'fail' otherwise.`
  )
  .action(
    async (options: {
      direct?: boolean;
      onAmbiguous?: string;
      verbose?: boolean;
      space?: string;
    }) => {
      let onAmbiguous: OnAmbiguousMode | undefined;
      if (options.onAmbiguous) {
        if (!VALID_ON_AMBIGUOUS.includes(options.onAmbiguous as OnAmbiguousMode)) {
          console.error(
            chalk.red(
              `❌ Invalid --on-ambiguous value: '${options.onAmbiguous}'. ` +
                `Must be one of: ${VALID_ON_AMBIGUOUS.join(', ')}`
            )
          );
          process.exit(2);
        }
        onAmbiguous = options.onAmbiguous as OnAmbiguousMode;
      }

      const { startChat } = await import('./chat.js');
      try {
        await startChat({
          direct: options.direct,
          onAmbiguous,
          verbose: options.verbose,
          space: options.space,
        });
      } catch (error: unknown) {
        console.error(chalk.red(tr('\n❌ Error:')), getErrorMessage(error));
        process.exitCode = 1;
      }
    }
  );

async function runCli(): Promise<void> {
  const args = process.argv.slice(2);
  initializeLanguage(getSavedPreferences().language);
  try {
    initializeLanguage(getSavedPreferences().language, readLanguageOption(args));
  } catch (error) {
    program.error(error instanceof Error ? error.message : tr('Unknown error'), { exitCode: 2 });
  }
  configureLanguageHelp(program);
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
