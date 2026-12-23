import type { Command } from 'commander';

/** Commander's own errors: the message, the suggestion ("Did you mean…") and exit code 1. */
interface CommanderErrors {
  unknownCommand(): never;
  unknownOption(flag: string): never;
}

/**
 * Open the menu for a bare terminal invocation; keep noninteractive callers on offline help.
 *
 * Call it after the last subcommand is defined. A program with an action takes a mistyped
 * command for an argument of that action ("too many arguments"), so the arguments are let
 * through here and reported as what they are, and `.command()` copies that setting.
 */
export function configureDefaultAction(program: Command, openMenu: () => Promise<void>): void {
  program
    .helpCommand(true) // Commander drops `help <command>` from a program with an action.
    .allowExcessArguments()
    .allowUnknownOption()
    .action(async () => {
      const [unknown] = program.args;
      if (unknown !== undefined) {
        const errors = program.allowUnknownOption(false) as unknown as CommanderErrors;
        if (unknown.startsWith('-')) errors.unknownOption(unknown);
        errors.unknownCommand();
      }
      if (
        process.stdin.isTTY &&
        process.stdout.isTTY &&
        !process.env.CI &&
        process.env.TERM !== 'dumb'
      ) {
        await openMenu();
      } else program.outputHelp();
    });
}
