import { Command } from 'commander';
import chalk from 'chalk';
import { formatOutput } from '../utils/formatter';
import {
  commandProgress,
  initializeCommand,
  replacedCommand,
  withErrorHandling,
  resolveSpace,
  runMcpTool,
} from '../utils/command-helpers';
import {
  corpusCounts,
  corpusEvaluation,
  corpusEvaluationRequest,
  corpusFreshness,
  corpusStatsRequest,
} from '../utils/document-tools';
import { tr } from '../utils/i18n';
import { parseFloatOrThrow } from '../utils/parsers';
import { terminalText } from '../utils/terminal-text';

/** Scores first, then what the judge wrote. `--format json` has the method and its limits. */
function printEvaluation(evaluation: Record<string, unknown>): void {
  const basis = evaluation.evaluation_basis as
    { evaluated_documents?: number; query?: string } | undefined;
  const analysis = evaluation.detailed_analysis as Record<string, string[]> | undefined;
  formatOutput({
    overall_quality: evaluation.overall_quality,
    relevance_score: evaluation.relevance_score,
    context_precision: evaluation.context_precision,
    judged_extracts: basis?.evaluated_documents ?? null,
    judged_for: basis?.query ?? null,
  });
  const sections: Array<[string, unknown]> = [
    ['Strengths', analysis?.strengths],
    ['Weaknesses', analysis?.weaknesses],
    ['Recommendations', evaluation.recommendations],
  ];
  for (const [title, items] of sections) {
    if (!Array.isArray(items) || items.length === 0) continue;
    console.log(chalk.bold(tr(title)));
    for (const item of items) console.log(`  - ${terminalText(String(item))}`);
  }
  console.log(
    chalk.gray(tr('\nA model judged a few extracts for one automatic query, not the whole space.'))
  );
}

export const corpusCommand = new Command('corpus')
  .description('Corpus statistics and evaluation')
  .addCommand(
    new Command('stats')
      .description('Count the documents of a space and check they are indexed')
      .option('-s, --space <id>', 'Space ID or name')
      .option('-f, --format <type>', 'Output format (json|table)', 'table')
      .action(
        withErrorHandling(async (options) => {
          const progress = commandProgress(options);
          const { config, client } = await initializeCommand({ machineReadable: !progress });
          const { spaceId } = await resolveSpace(client, options, config);
          if (progress) console.log(chalk.bold(tr('\n📊 Fetching Corpus Statistics...\n')));

          const content = await runMcpTool(client, ...corpusStatsRequest(spaceId), {
            label: 'Stats',
            spinner: progress,
          });
          formatOutput(corpusCounts(content), options.format);
        })
      )
  )
  .addCommand(
    new Command('evaluate')
      .description('Let a model judge a few extracts of a space')
      .option('-s, --space <id>', 'Space ID or name')
      .option('-f, --format <type>', 'Output format (json|table)', 'table')
      .action(
        withErrorHandling(async (options) => {
          const progress = commandProgress(options);
          const { config, client } = await initializeCommand({ machineReadable: !progress });
          const { spaceId } = await resolveSpace(client, options, config);
          if (progress) console.log(chalk.bold(tr('\n🎯 Evaluating Corpus Quality...\n')));

          const content = await runMcpTool(client, ...corpusEvaluationRequest(spaceId), {
            label: 'Evaluation',
            spinner: progress,
          });
          const evaluation = corpusEvaluation(content);
          if (progress) printEvaluation(evaluation);
          else formatOutput(evaluation, options.format);
        })
      )
  )
  .addCommand(
    new Command('freshness')
      .description('Show when the files of a space were added')
      .option('-s, --space <id>', 'Space ID or name')
      .option('-f, --format <type>', 'Output format (json|table)', 'table')
      .action(
        withErrorHandling(async (options) => {
          const progress = commandProgress(options);
          const { config, client } = await initializeCommand({ machineReadable: !progress });
          const { spaceId } = await resolveSpace(client, options, config);
          formatOutput(await corpusFreshness(client, spaceId), options.format);
        })
      )
  )
  .addCommand(
    new Command('monitor')
      .description('Monitor corpus quality with anomaly detection')
      .option('-t, --tenant <id>', 'Tenant ID')
      .option('-s, --space <id>', 'Space ID or name')
      .option(
        '--action <action>',
        // Backend `corpusMonitorSchema.action` is required. Default to
        // `status` — the safe read-only query. `start`/`stop` mutate
        // the monitor and should be explicit.
        'Monitor action (start|stop|status)',
        'status'
      )
      .option(
        '--threshold <number>',
        // Backend key is `alert_threshold`, not `threshold`.
        'Alert threshold 0-1',
        '0.7'
      )
      .option('-f, --format <type>', 'Output format (json|table)', 'table')
      .action(
        withErrorHandling(async (options) => {
          const { config, client } = await initializeCommand({
            machineReadable: options.format?.toLowerCase() === 'json',
          });
          const { tenantId, spaceId } = await resolveSpace(client, options, config);

          if (commandProgress(options))
            console.log(chalk.bold(tr('\n🔍 Monitoring corpus quality...\n')));

          const content = await runMcpTool(
            client,
            'corpus_monitor',
            {
              tenant_id: tenantId,
              space_id: spaceId,
              action: options.action,
              alert_threshold: parseFloatOrThrow(options.threshold, '--threshold'),
            },
            { label: 'Monitoring', spinner: commandProgress(options) }
          );

          formatOutput(content, options.format);
        })
      ),
    { hidden: true }
  )
  .addCommand(replacedCommand('improve', 'corpus improve is replaced by corpus evaluate.'), {
    hidden: true,
  })
  .addCommand(
    replacedCommand(
      'eval-snapshot',
      'corpus eval-snapshot only counted RSS feeds. Use corpus stats or corpus evaluate.'
    ).alias('realtime-eval'),
    { hidden: true }
  )
  .addCommand(
    replacedCommand(
      'drift',
      'corpus drift is removed: the server returned a fixed score and measured nothing.'
    ),
    { hidden: true }
  );
