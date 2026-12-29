import { Command } from 'commander';
import type { OnAmbiguousMode } from '../chat';
import type { MCPClient } from '../client/mcp-client';
import type {
  ChatStreamOptions,
  SSECitation,
  SSEChatPrompt,
  SSEVerification,
} from '../client/types';
import { approveStoredKeyFor } from '../utils/auth';
import { summarizeVerification, type VerificationSummary } from '../utils/chat-output';
import { initializeCommand, resolveSpace, withErrorHandling } from '../utils/command-helpers';
import { getChatServer, type ChatServer } from '../utils/config';
import { getLanguage, tr } from '../utils/i18n';
import { jsonText } from '../utils/terminal-text';
import { ON_AMBIGUOUS_HELP, parseOnAmbiguous } from './chat';

export interface AskResult {
  answer: string;
  sources: SSECitation[];
  /** Absent when the server did not check the answer. */
  verification?: VerificationSummary;
  space_id: string;
}

/** Ask one question and collect the answer. Throws unless the server finished one. */
export async function askQuestion(
  client: Pick<MCPClient, 'chatStream' | 'resumeAgent'>,
  server: ChatServer,
  question: string,
  spaceId: string,
  onAmbiguous: OnAmbiguousMode = 'fail'
): Promise<AskResult> {
  const sources: SSECitation[] = [];
  const verifications: SSEVerification[] = [];
  let answer = '';
  let done = false;
  let failure: string | undefined;
  const prompts: SSEChatPrompt[] = [];
  const streamOptions: ChatStreamOptions & { viaApp: boolean } = {
    viaApp: server.viaApp,
    spaceIds: [spaceId],
    conversationHistory: [],
    language: getLanguage(),
    onToken: (token) => {
      if (typeof token === 'string') answer += token;
    },
    onCitation: (citation) => sources.push(citation),
    onAnswerReplace: (data) => {
      answer = data.final_answer;
    },
    onAnswerBlocked: (data) => {
      answer = data.fallback_answer ?? '';
      if (!answer) failure ??= tr('Answer blocked: {0}', data.reason);
    },
    onVerification: (data) => {
      verifications.push(data);
      if (data.action === 'blocked') failure ??= tr('Answer blocked by the verification step.');
    },
    onChatPrompt: (prompt) => prompts.push(prompt),
    onDone: () => {
      done = true;
    },
    onError: (error) => {
      failure ??= error.message ?? error.error ?? 'Stream error';
    },
  };
  await client.chatStream(server.url, question, streamOptions);
  while (prompts.length && !failure) {
    const { handleChatPrompt, resumeChatPrompt, resumingLine } = await import('../chat.js');
    const prompt = prompts.shift() as SSEChatPrompt;
    const decision = await handleChatPrompt(prompt, onAmbiguous);
    console.error(resumingLine(decision).trimEnd());
    // Only the stream that follows the decision can finish the answer. An agent goes on
    // from what it wrote; without a correlation ID the question is asked again from the start.
    if (!prompt.correlation_id) answer = '';
    done = false;
    const turn = { client, streamUrl: server.url, message: question };
    await resumeChatPrompt(turn, prompt, decision, streamOptions);
  }
  if (failure) throw new Error(failure);
  if (!done || !answer.trim()) throw new Error(tr('The server did not finish an answer.'));
  const verification = summarizeVerification(verifications);
  return { answer, sources, ...(verification && { verification }), space_id: spaceId };
}

export const askCommand = new Command('ask')
  .description('Ask one question about the documents of a space, with sources')
  .argument('<question>', 'Question to answer')
  .option('-s, --space <id>', 'Space ID or name')
  .option('-f, --format <type>', 'Output format (json|text)', 'text')
  .option('--verbose', 'Show all verification notes after the answer')
  .option('--on-ambiguous <mode>', ON_AMBIGUOUS_HELP)
  .action(
    withErrorHandling(async (question: string, options) => {
      const json = options.format.toLowerCase() === 'json';
      const onAmbiguous = parseOnAmbiguous(options.onAmbiguous);
      if (json && onAmbiguous === 'prompt')
        throw new Error(
          tr('--on-ambiguous prompt cannot be used with JSON: the question would corrupt it.')
        );
      const { client, config } = await initializeCommand({ machineReadable: json });
      const { spaceId } = await resolveSpace(client, options, config);
      const server = getChatServer(config);
      // The stream may go to another server than the one initializeCommand checked.
      await approveStoredKeyFor(server.url, { machineReadable: json });
      if (json) {
        const result = await askQuestion(client, server, question, spaceId, onAmbiguous);
        console.log(jsonText(result));
        if (result.verification?.needs_review)
          console.error(tr('⚠️  The server advises to check this answer: see "verification".'));
        return;
      }
      const { resolveOnAmbiguousMode, runChatTurn } = await import('../chat.js');
      const answer = await runChatTurn({
        client,
        streamUrl: server.url,
        directMcp: false,
        viaApp: server.viaApp,
        message: question,
        conversationHistory: [],
        spaceIds: [spaceId],
        onAmbiguous: resolveOnAmbiguousMode(onAmbiguous),
        verbose: options.verbose,
        oneShot: true,
      });
      if (!answer) process.exitCode = 1;
    })
  );
