import { Command } from 'commander';
import type { MCPClient } from '../client/mcp-client';
import type { SSECitation, SSEVerification } from '../client/types';
import { approveStoredKeyFor } from '../utils/auth';
import { summarizeVerification, type VerificationSummary } from '../utils/chat-output';
import { initializeCommand, resolveSpace, withErrorHandling } from '../utils/command-helpers';
import { getChatServer, type ChatServer } from '../utils/config';
import { getLanguage, tr } from '../utils/i18n';
import { jsonText } from '../utils/terminal-text';

export interface AskResult {
  answer: string;
  sources: SSECitation[];
  /** Absent when the server did not check the answer. */
  verification?: VerificationSummary;
  space_id: string;
}

/** Ask one question and collect the answer. Throws unless the server finished one. */
export async function askQuestion(
  client: Pick<MCPClient, 'chatStream'>,
  server: ChatServer,
  question: string,
  spaceId: string
): Promise<AskResult> {
  const sources: SSECitation[] = [];
  const verifications: SSEVerification[] = [];
  let answer = '';
  let done = false;
  let failure: string | undefined;
  await client.chatStream(server.url, question, {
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
    onChatPrompt: () => {
      failure ??= tr(
        'The server needs a choice to answer. Make the question more precise, or use chat.'
      );
    },
    onDone: () => {
      done = true;
    },
    onError: (error) => {
      failure ??= error.message ?? error.error ?? 'Stream error';
    },
  });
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
  .action(
    withErrorHandling(async (question: string, options) => {
      const json = options.format.toLowerCase() === 'json';
      const { client, config } = await initializeCommand({ machineReadable: json });
      const { spaceId } = await resolveSpace(client, options, config);
      const server = getChatServer(config);
      // The stream may go to another server than the one initializeCommand checked.
      await approveStoredKeyFor(server.url, { machineReadable: json });
      if (json) {
        const result = await askQuestion(client, server, question, spaceId);
        console.log(jsonText(result));
        if (result.verification?.needs_review)
          console.error(tr('⚠️  The server advises to check this answer: see "verification".'));
        return;
      }
      const { runChatTurn } = await import('../chat.js');
      const answer = await runChatTurn({
        client,
        streamUrl: server.url,
        directMcp: false,
        viaApp: server.viaApp,
        message: question,
        conversationHistory: [],
        spaceIds: [spaceId],
        onAmbiguous: process.stdin.isTTY ? 'prompt' : 'fail',
        verbose: options.verbose,
        oneShot: true,
      });
      if (!answer) process.exitCode = 1;
    })
  );
