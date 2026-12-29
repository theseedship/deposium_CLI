import { tr } from './i18n';
import chalk from 'chalk';
import type { ChatActivity } from './chat-activity';
import { terminalText } from './terminal-text';
import { renderMarkdownText } from './formatter';
import { rowsOf } from './terminal-rows';
import { markdownBlocks } from './markdown-blocks';

/** Every form of a reference the server writes: `[📄 CITATION 7]`, `【CITATION : 7】`, … */
const CITATION = /[[【]\s*(?:📄\s*)?CITATION\s*:?\s*(\d+(?:\s*,\s*\d+)*)\s*[\]】]/giu;

/** `afterPrefix`: the text follows « AI: » on its line. */
function formatted(answer: string, afterPrefix: boolean): string {
  const text = renderMarkdownText(answer.replace(CITATION, '[$1]')).trimEnd();
  // A table or a list starts on its own line, or its first line would be shifted.
  return afterPrefix && text.includes('\n') ? `\n${text}` : text;
}

/**
 * The part of a live answer that can still be erased and written again. When it gets
 * close to the height of the terminal, its finished blocks are formatted for good.
 */
function createDraft() {
  let shown = '';
  let prefixed = true; // `shown` starts on the line of « AI: »
  let width = 0;
  let interrupted = false;
  let tall = false;

  /** A resized terminal may have moved the lines, another message may sit below. */
  const canErase = (): boolean =>
    !interrupted &&
    Boolean(process.stdout.rows) &&
    width > 0 &&
    process.stdout.columns === width &&
    process.env.TERM !== 'dumb';
  const rows = (text: string, fromPrefix: boolean) =>
    rowsOf((fromPrefix ? tr('AI: ') : '') + text, width);
  /** What left the screen cannot be reached. */
  const reachable = (text: string, fromPrefix = prefixed) =>
    rows(text, fromPrefix) < process.stdout.rows;
  const erasure = (text: string, fromPrefix: boolean): string => {
    const count = rows(text, fromPrefix);
    return count > 1 ? `\r\x1b[${count - 1}A\x1b[J` : '\r\x1b[J';
  };

  /** Format what is finished: every block at the end, all but the last while it streams. */
  const settle = (final: boolean) => {
    if (!shown || !canErase()) return;
    const blocks = markdownBlocks(shown);
    const end = final ? blocks.length : blocks.length - 1;
    if (end === 0) return;
    // A block too tall for the screen stays as it is, with what is above it.
    let start = 0;
    while (start < end && !reachable(blocks.slice(start).join(''), prefixed && start === 0))
      start++;
    const tail = blocks.slice(end).join('');
    const done = blocks.slice(start, end).join('');
    const afterPrefix = prefixed && start === 0;
    const text = done && formatted(done, afterPrefix);
    if (text !== done) {
      const prefix = afterPrefix ? chalk.green(tr('AI: ')) : '';
      const gap = tail ? `\n\n${tail}` : '';
      process.stdout.write(erasure(done + tail, afterPrefix) + prefix + text + gap);
    }
    shown = tail;
    prefixed = false;
  };

  const writeLine = (line: string) => {
    if (!tall && canErase() && !reachable(shown + line)) settle(false);
    shown += line;
    process.stdout.write(line);
    if (!canErase()) return;
    tall ||= !reachable(shown);
    // The lexer only runs at the end of a line, and close to the bottom.
    if (line.endsWith('\n') && (tall || rows(shown, prefixed) >= process.stdout.rows - 2)) {
      settle(false);
      tall = !reachable(shown);
    }
  };

  return {
    /** A new answer starts here. */
    open() {
      shown = '';
      prefixed = true;
      tall = false;
      interrupted = false;
      width = process.stdout.columns ?? 0;
    },
    write(text: string) {
      for (const line of text.split(/(?<=\n)/)) writeLine(line);
    },
    finish() {
      settle(true);
      shown = '';
    },
    drop() {
      shown = '';
    },
    interrupt() {
      interrupted = true;
    },
    /** Erase the whole answer, only if all of it can still be. */
    erase(): boolean {
      if (!prefixed || !canErase() || !reachable(shown)) return false;
      process.stdout.write(erasure(shown, true));
      return true;
    },
  };
}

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
  const draft = createDraft();
  const begin = () => {
    activity.stop();
    if (!started) {
      process.stdout.write(chalk.green(tr('\nAI: ')));
      draft.open();
    }
    started = true;
  };
  return {
    /** Write the answer kept until now. Call it before printing anything after it. */
    finish() {
      if (live) draft.finish();
      if (!held) return;
      begin();
      process.stdout.write(terminalText(held));
      held = '';
    },
    /** Forget a draft that the server withdrew. */
    discard() {
      held = '';
      draft.drop();
    },
    /** Another message was printed below the answer: erasing would now take it too. */
    interrupt() {
      draft.interrupt();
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
      draft.write(terminalText(token));
    },
    replace(previous: string, answer: string) {
      if (!live) {
        held = answer;
        return;
      }
      activity.stop();
      if (!started) begin();
      else {
        if (!process.stdout.rows) {
          // Unknown height, so nothing was settled: go up the lines of the draft.
          process.stdout.write('\r\x1b[K');
          for (let i = 0; i < (previous.match(/\n/g) ?? []).length; i++)
            process.stdout.write('\x1b[F\x1b[K');
        } else if (!draft.erase()) {
          // Part of the old text may be out of reach: say that it no longer counts.
          const notice = tr('\n\n⚠️  The answer below replaces the text above.');
          process.stdout.write(chalk.yellow(notice) + '\n');
        }
        process.stdout.write(chalk.green(tr('AI: ')));
        draft.open();
      }
      draft.write(terminalText(answer));
    },
  };
}
