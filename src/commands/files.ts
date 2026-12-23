import { Command } from 'commander';
import chalk from 'chalk';
import inquirer from 'inquirer';
import { formatOutput } from '../utils/formatter';
import { initializeCommand, withErrorHandling } from '../utils/command-helpers';
import { parseOptionalInt } from '../utils/parsers';
import { terminalData } from '../utils/terminal-text';
import { spaceIdOf } from '../utils/space-ref';
import { tr } from '../utils/i18n';
import type { MCPDocument } from '../client/types';

/** The fields people read; `--format json` keeps them all. */
function fileRow(file: MCPDocument): Record<string, unknown> {
  return {
    ID: file.id,
    [tr('Name')]: file.file_name,
    [tr('Type')]: file.doc_type,
    [tr('Pages')]: file.num_pages,
    [tr('Status')]: file.doc_status,
    [tr('Added')]: file.created_at?.slice(0, 10),
  };
}

export const filesCommand = new Command('files').description(
  'Manage documents and files (list, show, check, rm)'
);

// files.list — List documents (optionally filtered by space)
filesCommand
  .command('list')
  .alias('ls')
  .description('List your uploads, or accessible documents in an explicit space')
  .option('-s, --space <id>', 'Space ID or name')
  .option('--limit <number>', 'Page size (server default 50)')
  .option('--offset <number>', 'Pagination offset', '0')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const format = options.format.toLowerCase();
      const { client } = await initializeCommand({ machineReadable: format === 'json' });

      if (!options.silent && format !== 'json') {
        const filter = options.space ? ` for space ${chalk.cyan(options.space)}` : '';
        console.log(chalk.bold(`\n📄 Listing documents${filter}...\n`));
      }

      const result = await client.listDocuments({
        spaceId: options.space ? await spaceIdOf(client, options.space) : undefined,
        limit: parseOptionalInt(options.limit, '--limit'),
        offset: parseOptionalInt(options.offset, '--offset'),
      });

      if (result.items.length === 0 && format !== 'json') {
        console.log(chalk.yellow('No documents found.'));
        return;
      }

      if (!options.silent && format !== 'json') {
        const total = result.pagination?.total ?? result.items.length;
        console.log(chalk.gray(`Showing ${result.items.length} of ${total} document(s)\n`));
      }

      formatOutput(format === 'json' ? result.items : result.items.map(fileRow), format);
    })
  );

// files.show — Show details of a specific document
filesCommand
  .command('show')
  .alias('info')
  .description('Show details of a specific document by ID')
  .argument('<id>', 'Document ID (numeric)')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (id: string, options) => {
      const format = options.format.toLowerCase();
      const { client } = await initializeCommand({ machineReadable: format === 'json' });

      if (!options.silent && format !== 'json') {
        console.log(chalk.bold(`\n📄 Fetching document ${chalk.cyan(id)}...\n`));
      }

      const doc = await client.getDocument(id);
      formatOutput(doc, format);
    })
  );

// files.check — Show ingestion/integrity fields (doc_status, num_pages, …)
//
// v1.4.3 called the `check_file` MCP tool with `document_id`. That tool
// is a Greptile code-security scanner requiring `filePath` — every call
// 400'd. Reuse `client.getDocument`, which surfaces the same integrity
// signals the advertised behavior implies (`doc_status`, `search_enabled`,
// `num_pages`, `mime_type`).
filesCommand
  .command('check')
  .alias('validate')
  .description('Show document integrity summary (status, indexation, pages)')
  .argument('<id>', 'Document ID (numeric)')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'json')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (id: string, options) => {
      const format = options.format.toLowerCase();
      const { client } = await initializeCommand({ machineReadable: format === 'json' });

      if (!options.silent && format !== 'json') {
        console.log(chalk.bold(`\n🔍 Checking document ${chalk.cyan(id)}...\n`));
      }

      const doc = await client.getDocument(id);

      const summary = {
        id: doc.id,
        file_name: doc.file_name,
        doc_status: doc.doc_status,
        search_enabled: doc.search_enabled,
        num_pages: doc.num_pages,
        mime_type: doc.mime_type,
        size: doc.size,
      };

      formatOutput(summary, format);
    })
  );

// files.rm — Delete a document (with confirmation prompt)
filesCommand
  .command('rm')
  .alias('delete')
  .description('Delete a document by ID')
  .argument('<id>', 'Document ID (numeric)')
  .option('-y, --yes', 'Skip confirmation prompt')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (id: string, options) => {
      const { client } = await initializeCommand();

      if (!options.yes) {
        // Fetch the document so the user sees what they're about to delete
        const doc = terminalData(await client.getDocument(id));
        console.log(chalk.bold('\n📄 About to delete:'));
        console.log(`  ID:        ${doc.id}`);
        console.log(`  File name: ${doc.file_name}`);
        console.log(`  Size:      ${doc.size} bytes`);
        console.log(`  Type:      ${doc.doc_type} (${doc.mime_type})`);
        console.log('');

        const { confirmed } = await inquirer.prompt([
          {
            type: 'confirm',
            name: 'confirmed',
            message: chalk.red(`Delete document #${id}? This cannot be undone.`),
            default: false,
          },
        ]);

        if (!confirmed) {
          console.log(chalk.gray('Cancelled.'));
          return;
        }
      }

      await client.deleteDocument(id);

      if (!options.silent) {
        console.log(chalk.green(`\n✅ Document ${id} deleted\n`));
      }
    })
  );
