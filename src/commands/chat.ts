import { Command } from 'commander';
import chalk from 'chalk';
import { getErrorMessage } from '../utils/command-helpers';
import { tr } from '../utils/i18n';

const VALID_ON_AMBIGUOUS = ['prompt', 'fail', 'dump', 'pick-first'] as const;
type OnAmbiguousMode = (typeof VALID_ON_AMBIGUOUS)[number];

export const ON_AMBIGUOUS_HELP =
  `HITL policy when the server pauses for input — one of: ${VALID_ON_AMBIGUOUS.join('|')}. ` +
  `Defaults to 'prompt' in a TTY, 'fail' otherwise.`;

/** The policy asked for, or nothing when the option was not given. Exits on an unknown one. */
export function parseOnAmbiguous(value: string | undefined): OnAmbiguousMode | undefined {
  if (!value) return undefined;
  if (!VALID_ON_AMBIGUOUS.includes(value as OnAmbiguousMode)) {
    console.error(
      chalk.red(
        `❌ Invalid --on-ambiguous value: '${value}'. ` +
          `Must be one of: ${VALID_ON_AMBIGUOUS.join(', ')}`
      )
    );
    process.exit(2);
  }
  return value as OnAmbiguousMode;
}

export const chatCommand = new Command('chat')
  .description('Start AI chat mode (continuous conversation)')
  .option('-s, --space <id>', 'Space ID or name')
  .option('--verbose', 'Show all verification notes after the answer')
  .option('--direct', 'Bypass the Deposium app, connect directly to MCP server (dev only)')
  .option('--on-ambiguous <mode>', ON_AMBIGUOUS_HELP)
  .action(
    async (options: {
      direct?: boolean;
      onAmbiguous?: string;
      verbose?: boolean;
      space?: string;
    }) => {
      const onAmbiguous = parseOnAmbiguous(options.onAmbiguous);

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
