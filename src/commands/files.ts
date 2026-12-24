import { Command } from 'commander';
import chalk from 'chalk';
import inquirer from 'inquirer';
import { formatOutput } from '../utils/formatter';
import { initializeCommand, withErrorHandling } from '../utils/command-helpers';
import { getErrorMessage } from '../utils/errors';
import { parseOptionalInt } from '../utils/parsers';
import { terminalData, terminalText } from '../utils/terminal-text';
import { spaceIdOf } from '../utils/space-ref';
import { tr } from '../utils/i18n';
import type { MCPDocument } from '../client/types';
import { filesStatusCommand } from './files-status';
import { filesUploadCommand } from './files-upload';
import { printFormats } from '../utils/upload-report';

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

/** An empty variable or `..` would make another address: a script would believe it worked. */
function documentId(id: string): string {
  if (!/^[\w-]+$/.test(id)) throw new Error(tr('Not a document ID: "{0}"', terminalText(id)));
  return id;
}

export const filesCommand = new Command('files').description(
  'Manage documents and files (upload, status, list, show, check, rm)'
);

filesCommand.addCommand(filesUploadCommand);
filesCommand.addCommand(filesStatusCommand);

filesCommand
  .command('formats')
  .description('Show which file formats can be sent, and what to do with the others')
  .action(printFormats);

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
        const heading = options.space
          ? tr('\n📄 Listing the documents of {0}...\n', chalk.cyan(options.space))
          : tr('\n📄 Listing documents...\n');
        console.log(chalk.bold(heading));
      }

      const result = await client.listDocuments({
        spaceId: options.space ? await spaceIdOf(client, options.space) : undefined,
        limit: parseOptionalInt(options.limit, '--limit'),
        offset: parseOptionalInt(options.offset, '--offset'),
      });

      if (result.items.length === 0 && format !== 'json') {
        console.log(chalk.yellow(tr('No documents found.')));
        return;
      }

      if (!options.silent && format !== 'json') {
        const total = result.pagination?.total ?? result.items.length;
        console.log(chalk.gray(tr('Showing {0} of {1} document(s)\n', result.items.length, total)));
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
        console.log(chalk.bold(tr('\n📄 Fetching document {0}...\n', chalk.cyan(id))));
      }

      const doc = await client.getDocument(documentId(id));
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
        console.log(chalk.bold(tr('\n🔍 Checking document {0}...\n', chalk.cyan(id))));
      }

      const doc = await client.getDocument(documentId(id));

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

// files.rm — Delete documents (with confirmation prompt)
filesCommand
  .command('rm')
  .alias('delete')
  .description('Delete documents by ID')
  .argument('<ids...>', 'Document IDs (numeric)')
  .option('-y, --yes', 'Skip confirmation prompt')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (ids: string[], options) => {
      ids.forEach(documentId); // All of them, before the first deletion.
      const { client } = await initializeCommand();

      if (!options.yes) {
        // Fetch the documents so the user sees what they're about to delete
        console.log(chalk.bold(tr('\n📄 About to delete:')));
        for (const id of ids) {
          const doc = terminalData(await client.getDocument(id));
          console.log(`  ${doc.id}  ${doc.file_name}  (${doc.size} bytes, ${doc.mime_type})`);
        }
        const { confirmed } = await inquirer.prompt([
          {
            type: 'confirm',
            name: 'confirmed',
            message: chalk.red(tr('Delete {0} document(s)? This cannot be undone.', ids.length)),
            default: false,
          },
        ]);

        if (!confirmed) {
          console.log(chalk.gray(tr('Cancelled.')));
          return;
        }
      }

      const failed: string[] = [];
      for (const id of ids) {
        try {
          await client.deleteDocument(id);
          if (!options.silent) console.log(chalk.green(tr('✅ Document {0} deleted', id)));
        } catch (error) {
          failed.push(id);
          console.error(chalk.red(tr('❌ Document {0}: {1}', id, getErrorMessage(error))));
        }
      }
      if (failed.length) throw new Error(tr('Not deleted: {0}', failed.join(', ')));
    })
  );
