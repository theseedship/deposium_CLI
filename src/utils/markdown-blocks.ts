/** Cut a draft into its top-level Markdown blocks, each one starting on its own line. */
import { marked } from 'marked';

/** The start of a line that may still turn out to be the next item of a list. */
const MAY_CONTINUE_LIST = /^(?:\s|\d{1,9}[.)]?\s*$|[-*+]\s*$|$)/;

export function markdownBlocks(text: string): string[] {
  const lines = text.split(/(?<=\n)/);
  const starts = [0];
  let line = 0;
  let previous = '';
  for (const token of marked.lexer(text)) {
    if (token.type !== 'space') {
      const rest = lines.slice(line).join('');
      const unsure = previous === 'list' && !rest.includes('\n') && MAY_CONTINUE_LIST.test(rest);
      if (line > starts[starts.length - 1] && !unsure) starts.push(line);
      previous = token.type;
    }
    line += token.raw.split('\n').length - 1;
  }
  return starts.map((start, i) => lines.slice(start, starts[i + 1]).join(''));
}

/** The addresses of the reference links (`[ref]: https://…`) that the text defines. */
export function linkDefinitions(text: string): Record<string, string> {
  const { links } = marked.lexer(text);
  return Object.fromEntries(Object.entries(links).map(([name, link]) => [name, link.href]));
}

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const LIST_ITEM = /^(?:\d{1,9}[.)]|[-*+])\s/;

/**
 * Follow an answer line by line, without analyzing it: true when the line may be the
 * first one after a block. Only a hint of when to look, the lexer has the last word.
 */
export function createBlockEnds() {
  let fence = '';
  let closed = false;
  let blank = false;
  let list = false;
  return (line: string): boolean => {
    const text = line.trimEnd();
    const [, marker = '', after = ''] = FENCE.exec(text) ?? [];
    if (fence) {
      closed = marker.startsWith(fence) && !after;
      if (closed) fence = '';
      return false;
    }
    if (!text) {
      blank = true;
      return false;
    }
    const item = LIST_ITEM.test(text);
    const ended = closed || (blank && /^\S/.test(text) && !(list && item));
    if (/^\S/.test(text)) list = item;
    fence = marker;
    closed = false;
    blank = false;
    return ended;
  };
}
