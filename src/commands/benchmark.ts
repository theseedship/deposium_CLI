import { Command } from 'commander';
import chalk from 'chalk';
import { formatOutput, safeParseJSON, parseAPIResponse } from '../utils/formatter';
import {
  commandProgress,
  initializeCommand,
  isJson,
  withErrorHandling,
  getErrorMessage,
  resolveSpace,
  runMcpTool,
} from '../utils/command-helpers';
import { mcpErrorMessage, toolAnswer } from '../utils/mcp-content';
import { parseIntOrThrow } from '../utils/parsers';
import { jsonText, terminalData } from '../utils/terminal-text';

/** OpenBench category information */
interface BenchmarkCategory {
  name: string;
  description: string;
  benchmarks: string[];
}

/** Response from openbench_list */
interface BenchmarkListResponse {
  categories: Record<string, BenchmarkCategory>;
  providers: string[];
  default_provider: string;
  default_model: string;
}

/** Response from openbench_run and openbench_corpus_eval */
interface BenchmarkRunResponse {
  score: number;
  category: string;
  provider: string;
  model: string;
  samples_evaluated: number;
  duration_seconds?: number;
  timestamp: string;
  metrics?: Record<string, unknown>;
  errors?: string[];
}

/** The data of the tool, out of its MCP envelope and safe to print. */
const readAnswer = <T>(content: unknown): T =>
  terminalData(parseAPIResponse<T>(toolAnswer(content)));

function readScore(content: unknown): BenchmarkRunResponse {
  const data = readAnswer<BenchmarkRunResponse | undefined>(content);
  if (typeof data?.score !== 'number') throw new Error('The server returned no score.');
  return data;
}

export const benchmarkCommand = new Command('benchmark')
  .alias('bench')
  .description('OpenBench LLM benchmarking and evaluation');

/** Display corpus evaluation results in table format */
function displayCorpusEvalResults(
  data: BenchmarkRunResponse,
  options: { tenant: string; space: string }
): void {
  const scoreColor = data.score >= 0.8 ? 'green' : data.score >= 0.6 ? 'yellow' : 'red';
  const scorePercent = (data.score * 100).toFixed(1);

  console.log(chalk.bold('\n📊 Corpus Evaluation Results\n'));
  console.log(`  ${chalk.cyan('Score:')} ${chalk[scoreColor](`${scorePercent}%`)}`);
  console.log(`  ${chalk.cyan('Tenant:')} ${data.metrics?.tenant_id ?? options.tenant}`);
  console.log(`  ${chalk.cyan('Space:')} ${data.metrics?.space_id ?? options.space}`);
  console.log(`  ${chalk.cyan('Samples:')} ${data.samples_evaluated}`);
  console.log(`  ${chalk.cyan('Duration:')} ${data.duration_seconds?.toFixed(2) ?? 'N/A'}s`);

  if (!data.metrics) return;

  console.log(chalk.bold('\n📈 Quality Metrics:'));
  const { tenant_id: _tenantId, space_id: _spaceId, ...otherMetrics } = data.metrics;
  for (const [key, value] of Object.entries(otherMetrics)) {
    const display =
      typeof value === 'number' ? (value as number).toFixed(3) : JSON.stringify(value);
    console.log(`  ${chalk.gray(key)}: ${display}`);
  }
}

// benchmark list - List available benchmarks
benchmarkCommand
  .command('list')
  .description('List available OpenBench categories and providers')
  .option('--details', 'Include detailed information', true)
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const { client } = await initializeCommand({ machineReadable: isJson(options) });

      if (commandProgress(options)) {
        console.log(chalk.bold('\n📋 Available OpenBench Categories\n'));
      }

      const content = await runMcpTool(
        client,
        'openbench_list',
        {
          include_details: options.details,
        },
        // Original site said "Failed to list benchmarks:" — helper rewords
        // to the canonical "❌ <label> failed:" shape used everywhere else.
        { label: 'Benchmark listing', spinner: commandProgress(options) }
      );

      // Parse and display categories nicely
      const data = readAnswer<BenchmarkListResponse>(content);

      if (options.format === 'table' && data?.categories) {
        console.log(chalk.cyan('Categories:'));
        for (const [key, category] of Object.entries(data.categories)) {
          console.log(`  ${chalk.yellow(key)}: ${category.name}`);
          console.log(`    ${chalk.gray(category.description)}`);
          if (category.benchmarks) {
            console.log(`    Benchmarks: ${chalk.green(category.benchmarks.join(', '))}`);
          }
        }
        console.log(`\n${chalk.cyan('Providers:')} ${data.providers?.join(', ') || 'N/A'}`);
        console.log(`${chalk.cyan('Default:')} ${data.default_provider}/${data.default_model}`);
      } else {
        formatOutput(content, options.format);
      }
    })
  );

// benchmark run - Run a standard benchmark
benchmarkCommand
  .command('run')
  .description('Run a standardized LLM benchmark')
  .option(
    '-c, --category <name>',
    'Benchmark category (knowledge|coding|math|reasoning|cybersecurity|search)',
    'search'
  )
  .option('-p, --provider <name>', 'LLM provider (groq|openai|anthropic)', 'groq')
  .option('-m, --model <name>', 'Model name', 'llama-3.1-8b-instant')
  .option('-n, --samples <number>', 'Maximum samples to evaluate', '100')
  .option('--no-cache', 'Disable result caching')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const { client } = await initializeCommand({ machineReadable: isJson(options) });

      if (commandProgress(options)) {
        console.log(chalk.bold('\n🏃 Running OpenBench Benchmark\n'));
        console.log(chalk.gray(`  Category: ${options.category}`));
        console.log(chalk.gray(`  Provider: ${options.provider}`));
        console.log(chalk.gray(`  Model: ${options.model}`));
        console.log(chalk.gray(`  Samples: ${options.samples}\n`));
      }

      const content = await runMcpTool(
        client,
        'openbench_run',
        {
          category: options.category,
          provider: options.provider,
          model: options.model,
          sample_limit: parseIntOrThrow(options.samples, '--samples'),
          use_cache: options.cache !== false,
        },
        { label: 'Benchmark', spinner: commandProgress(options) }
      );

      if (options.format === 'table') {
        const data = readScore(content);
        const scoreColor = data.score >= 0.8 ? 'green' : data.score >= 0.6 ? 'yellow' : 'red';
        const scorePercent = (data.score * 100).toFixed(1);

        console.log(chalk.bold('\n📊 Benchmark Results\n'));
        console.log(`  ${chalk.cyan('Score:')} ${chalk[scoreColor](`${scorePercent}%`)}`);
        console.log(`  ${chalk.cyan('Category:')} ${data.category}`);
        console.log(`  ${chalk.cyan('Provider:')} ${data.provider}`);
        console.log(`  ${chalk.cyan('Model:')} ${data.model}`);
        console.log(`  ${chalk.cyan('Samples:')} ${data.samples_evaluated}`);
        console.log(`  ${chalk.cyan('Duration:')} ${data.duration_seconds?.toFixed(2) ?? 'N/A'}s`);
        console.log(`  ${chalk.cyan('Timestamp:')} ${data.timestamp}`);

        if (data.metrics && Object.keys(data.metrics).length > 0) {
          console.log(chalk.bold('\n📈 Detailed Metrics:'));
          for (const [key, value] of Object.entries(data.metrics)) {
            console.log(`  ${chalk.gray(key)}: ${JSON.stringify(value)}`);
          }
        }

        if (data.errors && data.errors.length > 0) {
          console.log(chalk.bold('\n⚠️  Errors:'));
          data.errors.forEach((err: string) => console.log(`  ${chalk.yellow(err)}`));
        }
      } else {
        formatOutput(content, options.format);
      }
    })
  );

// benchmark corpus - Evaluate a custom corpus
benchmarkCommand
  .command('corpus')
  .description('Evaluate a Deposium corpus for search/retrieval quality')
  .option('-t, --tenant <id>', 'Tenant ID')
  .option('-s, --space <id>', 'Space ID or name')
  .option('-q, --queries <json>', 'Query-document pairs JSON file or inline JSON')
  .option('-p, --provider <name>', 'LLM provider', 'groq')
  .option('-m, --model <name>', 'Model name', 'llama-3.1-8b-instant')
  .option('-n, --samples <number>', 'Maximum samples', '100')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const { config, client } = await initializeCommand({ machineReadable: isJson(options) });
      const { tenantId, spaceId } = await resolveSpace(client, options, config);

      if (commandProgress(options)) {
        console.log(chalk.bold('\n🔬 Evaluating Corpus Quality\n'));
        console.log(chalk.gray(`  Tenant: ${tenantId}`));
        console.log(chalk.gray(`  Space: ${spaceId}\n`));
      }

      // Parse queries from JSON or file
      let queries: Array<{ query: string; relevant_docs: string[]; context?: string }> = [];

      if (options.queries) {
        try {
          queries = safeParseJSON<typeof queries>(options.queries, '--queries');
        } catch {
          // Inline JSON parse failed — fall back to treating --queries as a
          // file path. If `readFile` or its parse then fails, raise a clean
          // error that names the path WITHOUT echoing the file content.
          // (`safeParseJSON`'s default error includes up to 100 chars of the
          // input — fine for inline JSON the user typed, leaks for a file
          // they didn't mean to expose: `--queries=/etc/hosts` would have
          // spilled `/etc/hosts` to the terminal.)
          const fs = await import('fs/promises');
          const filePath = options.queries as string;
          let content: string;
          try {
            content = await fs.readFile(filePath, 'utf-8');
          } catch (readError) {
            throw new Error(
              `--queries: not valid inline JSON and could not be read as a file path ` +
                `(${filePath}): ${readError instanceof Error ? readError.message : String(readError)}`,
              { cause: readError }
            );
          }
          try {
            queries = JSON.parse(content) as typeof queries;
          } catch (parseError) {
            // V8's JSON.parse error message embeds a snippet of the
            // failing input (e.g. `Unexpected token 'S', "SECRET_TOK"...`)
            // — including it here would re-leak the file content the
            // outer try/catch was designed to suppress. Extract just the
            // position info if present; otherwise stay generic.
            const raw = parseError instanceof Error ? parseError.message : '';
            const position = raw.match(/at position \d+|line \d+ column \d+/i)?.[0];
            // eslint-disable-next-line preserve-caught-error -- The original cause includes private file content.
            throw new Error(
              `--queries: file ${filePath} does not contain valid JSON` +
                (position ? ` (${position})` : '')
            );
          }
        }
      } else {
        // Default example queries for demo
        queries = [
          {
            query: 'Example search query',
            relevant_docs: ['Expected relevant document content'],
          },
        ];
        console.error(
          chalk.yellow('⚠️  No queries provided, using example. Use --queries to specify.')
        );
      }

      const content = await runMcpTool(
        client,
        'openbench_corpus_eval',
        {
          tenant_id: tenantId,
          space_id: spaceId,
          queries,
          provider: options.provider,
          model: options.model,
          sample_limit: parseIntOrThrow(options.samples, '--samples'),
        },
        { label: 'Corpus evaluation', spinner: commandProgress(options) }
      );

      if (options.format !== 'table') {
        formatOutput(content, options.format);
      } else {
        displayCorpusEvalResults(readScore(content), {
          tenant: tenantId ?? 'resolved by server',
          space: spaceId,
        });
      }
    })
  );

// benchmark compare - Compare multiple models
benchmarkCommand
  .command('compare')
  .description('Compare benchmark results across multiple models')
  .option('-c, --category <name>', 'Benchmark category', 'search')
  .option('--models <list>', 'Comma-separated list of models', 'llama-3.1-8b-instant,gpt-4o-mini')
  .option('-n, --samples <number>', 'Samples per model', '50')
  .option('-f, --format <type>', 'Output format (json|table|markdown)', 'table')
  .option('--silent', 'Suppress progress messages')
  .action(
    withErrorHandling(async (options) => {
      const { client } = await initializeCommand({ machineReadable: isJson(options) });

      const models = options.models.split(',').map((m: string) => m.trim());

      if (commandProgress(options)) {
        console.log(chalk.bold('\n🔄 Comparing Models\n'));
        console.log(chalk.gray(`  Category: ${options.category}`));
        console.log(chalk.gray(`  Models: ${models.join(', ')}\n`));
      }

      const results: Array<{ model: string; score: number; duration: number }> = [];

      for (const model of models) {
        try {
          if (commandProgress(options)) {
            console.log(chalk.cyan(`  Running benchmark for ${model}...`));
          }

          // Determine provider from model name
          let provider = 'groq';
          if (model.includes('gpt')) provider = 'openai';
          if (model.includes('claude')) provider = 'anthropic';

          // NOT runMcpTool here — `compare` runs the benchmark for each
          // model in a loop and skips failures silently to keep the
          // remaining models' results visible. The helper would
          // process.exit(1) on the first failure and abort the comparison.
          const result = await client.callTool(
            'openbench_run',
            {
              category: options.category,
              provider,
              model,
              sample_limit: parseIntOrThrow(options.samples, '--samples'),
              use_cache: true,
            },
            { spinner: false }
          );

          if (result.isError) throw new Error(mcpErrorMessage(result.content));
          const data = readScore(result.content);
          results.push({ model, score: data.score, duration: data.duration_seconds ?? 0 });
        } catch (error: unknown) {
          console.error(chalk.yellow(`  ⚠️  ${model}: ${getErrorMessage(error)}`));
        }
      }

      // Sort by score and display comparison
      results.sort((a, b) => b.score - a.score);
      if (!results.length) process.exitCode = 1;

      if (isJson(options)) {
        console.log(jsonText(results));
        return;
      }

      console.log(chalk.bold('\n📊 Comparison Results\n'));
      console.log(
        '  ' +
          chalk.gray('Rank') +
          '  ' +
          chalk.gray('Model'.padEnd(30)) +
          '  ' +
          chalk.gray('Score') +
          '  ' +
          chalk.gray('Duration')
      );
      console.log('  ' + '-'.repeat(55));

      results.forEach((r, i) => {
        const rank = (i + 1).toString().padStart(2);
        const scoreColor = r.score >= 0.8 ? 'green' : r.score >= 0.6 ? 'yellow' : 'red';
        const scoreStr = (r.score * 100).toFixed(1) + '%';
        console.log(
          `  ${rank}.  ${r.model.padEnd(30)}  ${chalk[scoreColor](scoreStr.padStart(6))}  ${r.duration?.toFixed(2) || 'N/A'}s`
        );
      });
    })
  );
