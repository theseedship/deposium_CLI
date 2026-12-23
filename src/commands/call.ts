import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import { initializeCommand, runMcpTool, withErrorHandling } from '../utils/command-helpers';
import { formatOutput, safeParseJSON } from '../utils/formatter';

/** `-` reads standard input and `@file` a file, so scripts need no shell quoting. */
function readArguments(input: string): Record<string, unknown> {
  const text =
    input === '-'
      ? readFileSync(0, 'utf8')
      : input.startsWith('@')
        ? readFileSync(input.slice(1), 'utf8')
        : input;
  const parsed = safeParseJSON(text, '--args');
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error('--args must be a JSON object.');
  return parsed as Record<string, unknown>;
}

export const callCommand = new Command('call')
  .description('Call one MCP tool and print its result as JSON (see deposium tools)')
  .argument('<tool>', 'Tool name, for example deposium_search')
  .option('-a, --args <json>', 'Tool arguments: JSON, @file, or - for standard input', '{}')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'json')
  .option('--raw', 'Print the complete MCP answer, with its content blocks and resources')
  .action(
    withErrorHandling(async (tool: string, options) => {
      const args = readArguments(options.args);
      const { client } = await initializeCommand({ machineReadable: true });
      const content = await runMcpTool(client, tool, args, { label: tool, spinner: false });
      formatOutput(content, options.raw ? 'json' : options.format, { raw: options.raw });
    })
  );
