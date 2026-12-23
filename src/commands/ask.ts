import { Command } from 'commander';
import type { MCPClient } from '../client/mcp-client';
import type { SSECitation } from '../client/types';
import { approveStoredKeyFor } from '../utils/auth';
import { initializeCommand, resolveSpace, withErrorHandling } from '../utils/command-helpers';
import { getChatServer, type ChatServer } from '../utils/config';
import { getLanguage, tr } from '../utils/i18n';

export interface AskResult {
  answer: string;
  sources: SSECitation[];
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
  return { answer, sources, space_id: spaceId };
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
        console.log(JSON.stringify(await askQuestion(client, server, question, spaceId), null, 2));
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
