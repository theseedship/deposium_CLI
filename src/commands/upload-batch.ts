/**
 * `upload-batch`: the former name of `files upload`, kept for scripts.
 *
 * @module commands/upload-batch
 */
import { Command, Option } from 'commander';
import { withErrorHandling } from '../utils/command-helpers';
import { uploadFiles, type UploadOptions } from './files-upload';

export const uploadBatchCommand = new Command('upload-batch')
  .description('Former name of "files upload"')
  .argument('<pattern>', 'Glob pattern for files (e.g., "./docs/*.pdf")')
  .option('-s, --space <id>', 'Space ID or name')
  .addOption(new Option('--space-id <id>', 'Target space ID').hideHelp())
  .option('--folder-id <id>', 'Target folder ID within the space')
  .option('--dry-run', 'Show the files and the price without sending')
  .option('-y, --yes', 'Skip confirmation prompt')
  .action(
    withErrorHandling(async (pattern: string, options: UploadOptions & { spaceId?: string }) => {
      // As before, no default space here: a script must not change destination.
      await uploadFiles([pattern], options, options.space ?? options.spaceId);
    })
  );
