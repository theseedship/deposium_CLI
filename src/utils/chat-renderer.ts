import { tr } from './i18n';
import chalk from 'chalk';
import type { ChatActivity } from './chat-activity';
import { terminalText } from './terminal-text';

/**
 * Own the response prefix and stop terminal activity before any answer is written.
 *
 * A file or a pipe keeps everything it receives: nothing can be erased there, so the
 * answer is written once, when it is final.
 */
export function createChatRenderer(activity: ChatActivity) {
  const live = Boolean(process.stdout.isTTY);
  let held = '';
  let started = false;
  const begin = () => {
    activity.stop();
    if (!started) process.stdout.write(chalk.green(tr('\nAI: ')));
    started = true;
  };
  return {
    /** Write the answer kept until now. Call it before printing anything after it. */
    finish() {
      if (!held) return;
      begin();
      process.stdout.write(terminalText(held));
      held = '';
    },
    /** Forget a draft that the server withdrew. */
    discard() {
      held = '';
    },
    waiting(phase?: string) {
      started = false;
      activity.start(phase);
    },
    phase(label: string) {
      if (!started) activity.phase(label);
    },
    token(token: string) {
      if (!live) {
        held += token;
        return;
      }
      begin();
      process.stdout.write(terminalText(token));
    },
    replace(previous: string, answer: string) {
      if (!live) {
        held = answer;
        return;
      }
      activity.stop();
      if (started) {
        // Preserve the existing multiline-draft replacement contract. Soft wrapping
        // is not counted as a newline; full terminal reflow remains separate work.
        process.stdout.write('\r\x1b[K');
        for (let i = 0; i < (previous.match(/\n/g) ?? []).length; i++)
          process.stdout.write('\x1b[F\x1b[K');
        process.stdout.write(chalk.green(tr('AI: ')) + terminalText(answer));
      } else {
        begin();
        process.stdout.write(terminalText(answer));
      }
    },
  };
}
