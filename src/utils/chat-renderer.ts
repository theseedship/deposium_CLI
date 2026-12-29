import { tr } from './i18n';
import chalk from 'chalk';
import type { ChatActivity } from './chat-activity';
import { terminalText } from './terminal-text';
import { renderMarkdownText } from './formatter';
import { rowsOf } from './terminal-rows';
import { createBlockEnds, linkDefinitions, markdownBlocks } from './markdown-blocks';

/** Every form of a reference the server writes: `[📄 CITATION 7]`, `【CITATION : 7】`, … */
const CITATION = /[[【]\s*(?:📄\s*)?CITATION\s*:?\s*(\d+(?:\s*,\s*\d+)*)\s*[\]】]/giu;

/**
 * `afterPrefix`: the text follows « AI: » on its line. `links`: the addresses known from
 * other blocks of the answer.
 */
function formatted(answer: string, afterPrefix: boolean, links: Record<string, string>): string {
  const known = Object.entries(links).map(([name, href]) => `[${name}]: <${href}>\n`);
  const source = known.length ? `${known.join('')}\n${answer}` : answer;
  const text = renderMarkdownText(source.replace(CITATION, '[$1]')).trimEnd();
  // A table or a list starts on its own line, or its first line would be shifted.
  return afterPrefix && text.includes('\n') ? `\n${text}` : text;
}

/**
 * A block formatted before the address of its link arrived shows `[text][ref]` for good,
 * and formatting would remove the definition: it is then written out as it came.
 */
function createLinks() {
  const known: Record<string, string> = {};
  const unresolved = new Set<string>();
  return {
    format(done: string, raw: string, streamed: string, afterPrefix: boolean): string {
      Object.assign(known, linkDefinitions(streamed));
      const late = Object.entries(linkDefinitions(done))
        .filter(([name]) => unresolved.has(name))
        .map(([name, href]) => `\n[${name}]: ${href}`);
      const text = done && formatted(done, afterPrefix, known) + late.join('');
      for (const [, label] of `${raw}${done}`.matchAll(/\[([^\]\n]+)\]/g)) {
        const name = label.toLowerCase().replace(/\s+/g, ' ');
        if (raw || !(name in known)) unresolved.add(name);
      }
      return text;
    },
  };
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
  let links = createLinks();
  let lines = 0;
  let nextLook = 0; // In a block taller than the screen, when to look for its end.
  let blockEnds = createBlockEnds();
  let current = ''; // The line being received.

  /** A resized terminal may have moved the lines, another message may sit below. */
  const canErase = (): boolean =>
    !interrupted &&
    Boolean(process.stdout.rows) &&
    width > 0 &&
    process.stdout.columns === width &&
    process.env.TERM !== 'dumb';
  const rows = (text: string, fromPrefix: boolean) =>
    rowsOf((fromPrefix ? tr('AI: ') : '') + text, width);
  /** What left the screen cannot be reached, nor what has no sure height. */
  const reachable = (text: string, fromPrefix = prefixed) =>
    (rows(text, fromPrefix) ?? Infinity) < process.stdout.rows;
  /** Only for a text that is `reachable`. */
  const erasure = (text: string, fromPrefix: boolean): string => {
    const count = rows(text, fromPrefix) as number;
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
    // While it streams, an address is only known once its line is complete.
    const streamed = final ? shown : shown.slice(0, shown.lastIndexOf('\n') + 1);
    const raw = blocks.slice(0, start).join('');
    const text = links.format(done, raw, streamed, afterPrefix);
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
    // The lexer only runs at the end of a line, and close to the bottom. A very tall
    // block is looked at less and less often, or its analysis would cost its square.
    current += line;
    if (!line.endsWith('\n')) return;
    lines++;
    const ended = blockEnds(current);
    current = '';
    const due = tall ? ended || lines >= nextLook : !reachable(`${shown}\n\n`);
    if (!due) return;
    settle(false);
    tall = !reachable(shown);
    if (tall) nextLook = lines + Math.max(process.stdout.rows / 3, lines / 16);
  };

  return {
    /** A new answer starts here. */
    open() {
      shown = '';
      prefixed = true;
      tall = false;
      links = createLinks();
      lines = 0;
      nextLook = 0;
      blockEnds = createBlockEnds();
      current = '';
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
