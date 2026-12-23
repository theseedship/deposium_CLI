import { Command } from 'commander';
import chalk from 'chalk';
import { getErrorMessage } from '../utils/command-helpers';
import { tr } from '../utils/i18n';

const VALID_ON_AMBIGUOUS = ['prompt', 'fail', 'dump', 'pick-first'] as const;
type OnAmbiguousMode = (typeof VALID_ON_AMBIGUOUS)[number];

export const chatCommand = new Command('chat')
  .description('Start AI chat mode (continuous conversation)')
  .option('-s, --space <id>', 'Space ID or name')
  .option('--verbose', 'Show all verification notes after the answer')
  .option('--direct', 'Bypass the Deposium app, connect directly to MCP server (dev only)')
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

      const { startChat } = await import('../chat.js');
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
