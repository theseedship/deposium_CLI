import { readChatMessage } from './utils/chat-input';
import { tr } from './utils/i18n';
import inquirer from 'inquirer';
import chalk from 'chalk';
import { MCPClient } from './client/mcp-client';
import type {
  AgentResumePayload,
  ChatPromptContext,
  ChatStreamOptions,
  SSECitation,
  SSEChatPrompt,
  SSEVerification,
} from './client/mcp-client';
import { getChatServer, getConfig, getMcpDirectUrl } from './utils/config';
import { createTitleBox } from './utils/formatter';
import { ChatHistory } from './utils/chat-history';
import { getErrorMessage, initializeCommand } from './utils/command-helpers';
import { printChatSources, printChatVerification } from './utils/chat-output';
import { parseChatCommand, selectChatScope } from './utils/chat-scope';
import { executeChatCommand } from './utils/chat-commands';
import { createChatActivity, type ChatActivity } from './utils/chat-activity';
import { createChatRenderer } from './utils/chat-renderer';
import type { ChatTurnDetails } from './utils/chat-output';
import { getLanguage } from './utils/i18n';
import { approveStoredKeyFor } from './utils/auth';
import { jsonText, terminalData, terminalText } from './utils/terminal-text';

/**
 * `--on-ambiguous` policy — what the CLI does when the server emits a
 * `chat_prompt` HITL pause.
 *
 * Stateful modes (`resume-file`, `fail-with-token`) that need
 * persistence across process restarts are not yet implemented.
 */
export type OnAmbiguousMode = 'prompt' | 'fail' | 'dump' | 'pick-first';

export interface ChatOptions {
  space?: string;
  /** Show every verification diagnostic rather than a compact summary. */
  verbose?: boolean;
  /** Bypass the Deposium app and connect directly to MCP server (dev only) */
  direct?: boolean;
  /**
   * HITL policy. Defaults to `prompt` when stdin is a TTY, `fail` otherwise
   * (so scripts and pipes don't silently hang).
   */
  onAmbiguous?: OnAmbiguousMode;
}

/**
 * Resolve the effective --on-ambiguous mode. Explicit flag wins; otherwise
 * default is TTY-aware (prompt interactive, fail non-interactive).
 */
export function resolveOnAmbiguousMode(explicit?: OnAmbiguousMode): OnAmbiguousMode {
  if (explicit) return explicit;
  return process.stdin.isTTY ? 'prompt' : 'fail';
}

export async function startChat(options: ChatOptions = {}): Promise<void> {
  console.log(createTitleBox(tr('AI CHAT'), tr('Streaming conversation with Deposium AI')));
  console.log(chalk.gray(tr('Commands: /help | /space | /clear | /history | /exit\n')));

  // Resolve URLs + print mode banner FIRST, BEFORE any prompt that
  // could come out of initializeCommand → ensureAuthenticated. If the
  // user has no stored API key, they get prompted; we want them to
  // see which server they're authenticating against
  // before typing their secret.
  const config = getConfig();
  const onAmbiguous = resolveOnAmbiguousMode(options.onAmbiguous);

  let streamUrl: string;
  let directMcp = false;
  let viaApp = false;

  if (options.direct) {
    streamUrl = getMcpDirectUrl(config);
    directMcp = true;
    console.warn(
      chalk.yellow(tr('⚠️  --direct mode: bypassing the Deposium app (no credit or plan checks)\n'))
    );
    console.log(chalk.gray(tr('MCP direct: {0}\n', streamUrl)));
  } else {
    ({ url: streamUrl, viaApp } = getChatServer(config));
    console.log(chalk.gray(tr('Chat gateway: {0}', streamUrl) + '\n'));
  }

  console.log(chalk.gray(tr('HITL policy: --on-ambiguous={0}\n', onAmbiguous)));

  // NOW bootstrap (auth + MCPClient). May prompt if the API key is
  // missing — the user already saw the mode banner above so they
  // know what they're authenticating against.
  const { client } = await initializeCommand();
  // The stream may go to another server than the one initializeCommand checked.
  await approveStoredKeyFor(streamUrl);

  let scope = await selectChatScope(client, {
    space: options.space,
    initialSpace: config.defaultSpace,
  });
  console.log(chalk.cyan(tr('Space: {0}\n', scope.label)));

  const chatHistory = new ChatHistory(10);
  const details: ChatTurnDetails = { citations: [], verifications: [] };

  while (true) {
    const message = await readChatMessage();

    const trimmedMessage = message.trim();

    const local = parseChatCommand(trimmedMessage);
    if (local) {
      try {
        const result = await executeChatCommand(local, {
          client,
          history: chatHistory,
          scope,
          details,
        });
        scope = result.scope;
        if (result.exit) break;
      } catch (error: unknown) {
        console.error(chalk.red(tr('\n❌ Error:')), getErrorMessage(error));
      }
      continue;
    }

    if (!trimmedMessage) {
      continue;
    }

    details.citations = [];
    details.verifications = [];
    const conversationHistory = chatHistory.toConversationHistory(6);
    chatHistory.addUserMessage(trimmedMessage);

    try {
      const fullResponse = await runChatTurn({
        client,
        streamUrl,
        directMcp,
        viaApp,
        message: trimmedMessage,
        conversationHistory,
        spaceIds: scope.spaceIds,
        onAmbiguous,
        verbose: options.verbose,
        onDetails: (result) => Object.assign(details, result),
      });

      if (!fullResponse) {
        chatHistory.removeLastMessage();
        continue;
      }
      chatHistory.addAssistantMessage(fullResponse);

      const exchanges = Math.floor(chatHistory.getMessages().length / 2);
      console.log(chalk.gray(tr('\n💭 {0} exchange{1}\n', exchanges, exchanges !== 1 ? 's' : '')));
    } catch (error: unknown) {
      process.stdout.write('\n');
      console.error(chalk.red(tr('\n❌ Error:')), getErrorMessage(error));
      chatHistory.removeLastMessage();
    }
  }
}

// ============================================================================
// One chat turn = initial stream + resume loop for every HITL pause.
// Exported for unit testing.
// ============================================================================

export interface RunChatTurnArgs {
  spaceIds?: string[];
  verbose?: boolean;
  client: MCPClient;
  /** Base URL the SSE stream + resume both target: the Deposium app when
   *  `viaApp=true`, direct MCP when `directMcp=true`, else an Edge gateway. */
  streamUrl: string;
  directMcp: boolean;
  viaApp?: boolean;
  message: string;
  conversationHistory: Array<{ role: 'user' | 'assistant'; content: string }>;
  onAmbiguous: OnAmbiguousMode;
  /** Override inquirer for tests. */
  prompter?: (prompt: SSEChatPrompt) => Promise<AgentResumePayload>;
  activity?: ChatActivity;
  onDetails?: (details: ChatTurnDetails) => void;
  /**
   * One question outside a conversation: do not advertise its slash commands, and return
   * an answer only when the server finished it, so that a script never accepts a cut one.
   */
  oneShot?: boolean;
}

/** The answer if the server finished one, else nothing, with the reason unless already shown. */
function finishedAnswer(answer: string, completed: boolean, reasonShown: boolean): string {
  if (completed && answer.trim()) return answer;
  if (!reasonShown) console.error(chalk.red(tr('The server did not finish an answer.')));
  return '';
}

/** Drive one turn with HITL, canonical answer handling, activity cleanup and scoped inspection data. */
export async function runChatTurn(args: RunChatTurnArgs): Promise<string> {
  const citations: SSECitation[] = [];
  const verifications: SSEVerification[] = [];
  let fullResponse = '';
  let completed = false;
  let hadStreamError = false;
  let streamDone = false;
  const activity = args.activity ?? createChatActivity();
  const screen = createChatRenderer(activity);
  // Suppressed = true when the backend blocked the answer via Guardian
  // (`answer_blocked` or `verification.action === 'blocked'`). Callers
  // must NOT persist the streamed draft to chat history in that case;
  // return an empty string so the outer loop drops the assistant slot.
  let suppressResponse = false;
  const showAnswer = (): void => (suppressResponse ? screen.discard() : screen.finish());
  // Queue rather than single-slot so multiple chat_prompts in one
  // stream are drained in order instead of silently overwritten.
  const pendingPrompts: SSEChatPrompt[] = [];

  const streamOpts: ChatStreamOptions & { directMcp: boolean; viaApp?: boolean } = {
    directMcp: args.directMcp,
    viaApp: args.viaApp,
    spaceIds: args.spaceIds,
    conversationHistory: args.conversationHistory,
    language: getLanguage(),
    onToken: (token) => {
      if (typeof token !== 'string' || !token) return;
      screen.token(token);
      fullResponse += token;
    },
    onMetadata: () => screen.phase(tr('Processing request')),
    onToolCall: () => screen.phase(tr('Working with tools')),
    onCitation: (c) => citations.push(c),
    onDone: () => {
      streamDone = true;
    },
    onChatPrompt: (prompt) => {
      activity.stop();
      pendingPrompts.push(prompt);
    },
    // The cleaned final answer arrived (chart-JSON stripped, mermaid
    // normalized, tables repaired, Guardian/evidence swaps applied).
    // Replace both the on-screen draft AND the stored response with
    // `final_answer` verbatim — same field `persist-run.ts` treats as
    // authoritative. This is what stops chart-JSON dumps and un-swapped
    // Guardian text from being displayed and fed back next turn.
    onAnswerReplace: (data) => {
      screen.replace(fullResponse, data.final_answer);
      fullResponse = data.final_answer;
    },
    onVerification: (v) => {
      verifications.push(v);
      if (v.action === 'blocked') {
        suppressResponse = true;
      }
    },
    onAnswerBlocked: (data) => {
      activity.stop();
      screen.discard();
      suppressResponse = true;
      console.log(chalk.red(tr('\n🚫 Answer blocked: {0}', terminalText(data.reason))));
      if (data.fallback_answer) {
        console.log(chalk.gray(tr('Fallback:')));
        console.log(terminalText(data.fallback_answer));
        // The fallback IS a safe answer the server explicitly offered
        // — persist it in place of the blocked draft.
        fullResponse = data.fallback_answer;
        suppressResponse = false;
      } else {
        // No fallback — the turn produced nothing usable.
        fullResponse = '';
      }
    },
    onError: (err) => {
      hadStreamError = true;
      activity.stop();
      screen.interrupt();
      console.error(chalk.red('\n❌ ' + terminalText(err.message ?? err.error ?? 'Stream error')));
    },
  };

  try {
    screen.waiting();
    await args.client.chatStream(args.streamUrl, args.message, streamOpts);

    // Resume loop — server may emit multiple chat_prompts in sequence
    // (e.g. disambiguate → confirm step action → done). Branch on whether
    // the gate carries a `correlation_id`:
    //
    //   present → agent-step gate (intent-disambiguate). Resume via
    //             `resumeAgent` { correlation_id, response }.
    //   absent  → inline chat gate (scope, source, exhaustive-confirm,
    //             clarification, S4, S5). Resume by re-POSTing the SAME
    //             message to `chatStream` with `chatPromptContext`, which
    //             the backend parses to continue the paused pipeline.
    //
    // The resume goes to the same server as the stream, so the app checks
    // the key, the plan and the rate limit on resume too.
    while (pendingPrompts.length > 0) {
      const prompt = pendingPrompts.shift() as SSEChatPrompt;

      showAnswer();
      process.stdout.write('\n');
      activity.stop();
      const decision = await handleChatPrompt(prompt, args.onAmbiguous, args.prompter);

      process.stdout.write(chalk.gray(resumingLine(decision)));
      screen.waiting('Resuming request');
      // Each resume is a new stream; an earlier gate stream cannot attest
      // completion of its successor. EOF alone is not an answer receipt.
      streamDone = false;

      await resumeChatPrompt(args, prompt, decision, streamOpts);
    }

    activity.stop();
    showAnswer();
    process.stdout.write('\n');

    completed = streamDone && !hadStreamError;
    if (completed) printChatSources(citations);

    // If Guardian blocked without a fallback, return empty: `startChat` then
    // drops the turn from history rather than persisting an unverified draft.
    const answer = suppressResponse ? '' : fullResponse;
    const reasonShown = hadStreamError || suppressResponse;
    return args.oneShot ? finishedAnswer(answer, completed, reasonShown) : answer;
  } finally {
    activity.stop();
    showAnswer();
    // Verification signals must survive a stream or HITL-resume failure.
    printChatVerification(verifications, args.verbose, !args.oneShot);
    args.onDetails?.({ citations: completed && !suppressResponse ? citations : [], verifications });
  }
}

export const resumingLine = (decision: AgentResumePayload): string =>
  tr('↪ Resuming ({0})\n', describeDecision(decision));

/** Send the decision back to the server that asked. */
export async function resumeChatPrompt(
  turn: {
    client: Pick<MCPClient, 'chatStream' | 'resumeAgent'>;
    streamUrl: string;
    message: string;
  },
  prompt: SSEChatPrompt,
  decision: AgentResumePayload,
  streamOpts: ChatStreamOptions & { directMcp?: boolean; viaApp?: boolean }
): Promise<void> {
  const { client, streamUrl, message } = turn;
  if (prompt.correlation_id) {
    await client.resumeAgent(streamUrl, prompt.correlation_id, decision, streamOpts);
    return;
  }
  const context: ChatPromptContext = {
    original_query: message,
    selected_value: decision.value ?? decision.values ?? '',
    prompt_type: prompt.type,
  };
  await client.chatStream(streamUrl, message, {
    ...streamOpts,
    chatPromptContext: context,
    // Honor a decline of the inline exhaustive-confirm gate — see
    // resolveAnalysisEffort. undefined for every other inline gate.
    analysisEffort: resolveAnalysisEffort(prompt, decision),
  });
}

/** Why a turn stopped on a question, and how to run it again. */
function pausedMessage(prompt: SSEChatPrompt): string {
  if (prompt.waiting_for === 'exhaustive_confirm')
    return tr(
      'This question asks to read all the documents. Run again with --on-ambiguous pick-first for a quick search that does not read them all, or run it in a terminal to confirm the full reading.'
    );
  if (prompt.waiting_for === 'web_search_consent')
    return tr(
      'The server asks whether it may search the web. Run again with --on-ambiguous pick-first to stay in your documents, or run it in a terminal to choose.'
    );
  const waiting = prompt.waiting_for ?? prompt.type;
  const hint = (prompt.config?.options ?? []).map((o) => o.value).join('|');
  const trace = prompt.correlation_id ?? prompt.prompt_id;
  const lines = [
    tr(
      'The server needs a choice to continue. Run again with --on-ambiguous pick-first to take the default one, or run it in a terminal to choose.'
    ),
    waiting && `Agent paused: waiting_for=${waiting}${hint ? ` [${hint}]` : ''}`,
    trace && `Trace: ${trace}`,
  ];
  return terminalText(lines.filter(Boolean).join('\n'));
}

/**
 * Resolve the top-level `analysis_effort` to send when resuming an inline
 * HITL gate.
 *
 * The inline exhaustive-confirm gate (`waiting_for === 'exhaustive_confirm'`)
 * asks whether to run the multi-minute exhaustive analysis or a quick
 * search. Its `'cancel'` answer is NOT consumed on the backend's inline
 * resume path, so a decline that only rode in `chat_prompt_context` was
 * silently ignored and the exhaustive analysis ran anyway. The backend
 * DOES honor a top-level `analysis_effort` (`'quick'` → focused scope),
 * so map the decision to it: accept → `'complete'`, decline → `'quick'`.
 *
 * Returns `undefined` for every other gate — no effort override, so the
 * backend keeps its server-derived scope. Also returns `undefined` if the
 * backend has not yet been deployed with the `exhaustive_confirm`
 * `waiting_for` tag, so the CLI degrades to prior behavior rather than
 * regressing.
 *
 * Exported for unit testing.
 */
export function resolveAnalysisEffort(
  prompt: SSEChatPrompt,
  decision: AgentResumePayload
): 'quick' | 'complete' | undefined {
  if (prompt.waiting_for !== 'exhaustive_confirm') return undefined;
  return decision.value === 'approve' ? 'complete' : 'quick';
}

/**
 * Dispatch a `chat_prompt` according to the --on-ambiguous policy.
 * Returns the resume payload; may throw (`fail`) or exit the process (`dump`).
 */
export async function handleChatPrompt(
  prompt: SSEChatPrompt,
  mode: OnAmbiguousMode,
  prompter?: (p: SSEChatPrompt) => Promise<AgentResumePayload>
): Promise<AgentResumePayload> {
  if (mode === 'fail') throw new Error(pausedMessage(prompt));

  if (mode === 'dump') {
    // Use write+callback rather than console.log+process.exit because
    // process.exit is synchronous and Node may terminate before the
    // kernel pipe buffer flushes — truncating the JSON for downstream
    // `| jq` consumers on slow pipes or CI runners.
    process.stdout.write(jsonText({ chat_prompt: prompt }) + '\n', () => {
      process.exit(0);
    });
    // Unreachable in practice, but keeps the type system happy and
    // satisfies the "this function never returns" contract.
    return new Promise(() => {});
  }

  if (mode === 'pick-first') {
    return autoPickFirst(prompt);
  }

  // prompt mode (default, interactive)
  return (prompter ?? inquirerPrompt)(prompt);
}

/**
 * `--on-ambiguous=pick-first` decision resolver.
 *
 * The name is retained for back-compat; the semantics have shifted:
 * we now prefer the backend's `default_choice.value` (the safe
 * server-declared default) over `options[0]`. This flips the previous
 * behavior on confirm-before-action gates, where `options[0]` was
 * `approve` — actively unsafe for unattended runs, which the server
 * defaults to `skip`.
 */
function autoPickFirst(prompt: SSEChatPrompt): AgentResumePayload {
  // Server-declared safe default wins for every gate type.
  if (prompt.default_choice?.value) {
    return { value: prompt.default_choice.value };
  }

  if (prompt.type === 'choice') {
    const first = prompt.config?.options?.[0];
    if (!first) {
      const trace = prompt.correlation_id ?? `inline-gate (${prompt.prompt_id})`;
      throw new Error(
        `--on-ambiguous=pick-first: chat_prompt type=choice has no options. ` + `Trace: ${trace}`
      );
    }
    return { value: first.value };
  }
  if (prompt.type === 'confirm') {
    // No `default_choice` on the wire → err on the side of NOT taking
    // the action. The v1.4.3 hardcoded `approve` was the opposite of
    // the server's own safety contract (which defaults to `skip`).
    return { value: 'skip' };
  }
  throw new Error(
    `--on-ambiguous=pick-first cannot auto-select for type=${prompt.type} ` +
      `(no default_choice, no options). Use --on-ambiguous=prompt (interactive) ` +
      `or --on-ambiguous=dump (inspect payload).`
  );
}

/** What the server wrote, made safe to print. Values sent back stay untouched. */
function optionLabel(option: { value: string; label?: string; description?: string }): string {
  const { value, label: text, description } = terminalData(option);
  const label = text || value; // The prompt library prints the raw value otherwise.
  return description ? `${label}  ${chalk.gray(`— ${description}`)}` : label;
}

async function inquirerPrompt(prompt: SSEChatPrompt): Promise<AgentResumePayload> {
  if (prompt.type === 'choice') {
    const options = prompt.config?.options ?? [];
    if (options.length === 0) {
      throw new Error(`chat_prompt type=choice has no options; cannot render picker`);
    }
    const { choice } = await inquirer.prompt([
      {
        type: 'select',
        name: 'choice',
        message: terminalText(prompt.title ?? prompt.message ?? 'Choose an option:'),
        choices: options.map((o) => ({
          name: optionLabel(o),
          value: o.value,
        })),
      },
    ]);
    return { value: choice };
  }

  if (prompt.type === 'confirm') {
    // Confirm gates put their body in `config.message` (backend
    // `hitl-gates.ts:197-235`); fall back to the top-level `message`
    // for gates that don't write to `config`.
    const body = prompt.config?.message ?? prompt.message ?? prompt.title ?? 'Continue?';
    const { ok } = await inquirer.prompt([
      {
        type: 'confirm',
        name: 'ok',
        message: terminalText(body),
        // Match the server's declared safe default rather than always
        // starting on `Yes` — for confirm-before-action gates the
        // default is `skip`, so `Yes` (approve) reads as pressing
        // Enter to run the action.
        default: prompt.default_choice?.value ? prompt.default_choice.value === 'approve' : true,
      },
    ]);
    // Preserve explicit interactive decline: when the user picks `No`,
    // they never want us to send `approve`. Use the server-declared
    // safe default only when it's ITSELF a non-approving value
    // (skip / cancel / abort); otherwise fall back to `abort`. A
    // `default_choice.value === 'approve'` server hint applies to
    // Enter-to-accept, not to an explicit rejection.
    const serverDefault = prompt.default_choice?.value;
    const declineValue = serverDefault && serverDefault !== 'approve' ? serverDefault : 'abort';
    return { value: ok ? 'approve' : declineValue };
  }

  if (prompt.type === 'form') {
    // Form gates carry `config.fields` — a mix of text/select fields.
    // Reuse the per-field pattern from `validate-hitl-form.ts`.
    const fields = prompt.config?.fields ?? [];
    if (fields.length === 0) {
      throw new Error(`chat_prompt type=form has no fields (${prompt.prompt_id}); cannot render`);
    }
    const collected: Record<string, string> = {};
    if (prompt.title) console.log(chalk.bold(`\n${terminalText(prompt.title)}`));
    if (prompt.message) console.log(chalk.gray(terminalText(prompt.message)));
    for (const field of fields) {
      const label = terminalText(field.label);
      if (field.type === 'text') {
        const { value } = await inquirer.prompt([
          {
            type: 'input',
            name: 'value',
            message: label,
            // Shown as is, and sent when the user presses Enter.
            default: terminalText(field.default ?? field.placeholder) || undefined,
            validate: (input: string) => {
              if (field.required && input.trim().length === 0) {
                return `${label} is required.`;
              }
              return true;
            },
          },
        ]);
        collected[field.name] = value;
      } else if (field.type === 'select') {
        const options = field.options ?? [];
        if (options.length === 0) {
          throw new Error(`form field '${field.name}' is a select with no options`);
        }
        const { value } = await inquirer.prompt([
          {
            type: 'select',
            name: 'value',
            message: label,
            choices: options.map((o) => ({
              name: optionLabel(o),
              value: o.value,
            })),
            default: field.default,
          },
        ]);
        collected[field.name] = value;
      } else {
        // Exhaustive check — the type union only lists text/select
        // today, but a new field kind added server-side would land
        // here without a matching branch.
        const unknown = field as { type: string };
        throw new Error(`Unsupported form field type: ${unknown.type}`);
      }
    }
    return { values: collected };
  }

  // Exhaustive over the SSEChatPrompt.type union.
  const exhaustive: never = prompt.type;
  throw new Error(`Unhandled chat_prompt type: ${String(exhaustive)}`);
}

function describeDecision(decision: AgentResumePayload): string {
  if (decision.value) return `value=${terminalText(decision.value)}`;
  if (decision.values) return `values=${terminalText(Object.keys(decision.values).join(','))}`;
  return 'empty';
}
