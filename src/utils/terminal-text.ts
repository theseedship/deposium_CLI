import { stripVTControlCharacters } from 'node:util';

/** Marks that reorder the characters around them: `fdp.exe` could be shown as `exe.pdf`. */
const REORDERING = /[\u202a-\u202e\u2066-\u2069]/g;

/** Preserve readable server text while removing terminal controls consistently on Node 22/24. */
export function terminalText(value: unknown): string {
  if (typeof value !== 'string') return '';
  // Remove OSC payloads before standalone BEL characters: BEL can terminate an OSC,
  // but on Node 22 it can also make the native stripper consume adjacent prose.
  /* eslint-disable no-control-regex */
  const withoutOsc = value.replace(/(?:\u001b\]|\u009d)[\s\S]*?(?:\u0007|\u001b\\|\u009c|$)/g, '');
  const withoutC0 = withoutOsc.replace(/[\u0000-\u0008\u000b-\u001a\u001c-\u001f\u007f]/g, '');
  return stripVTControlCharacters(withoutC0)
    .replace(/[\u001b\u0080-\u009f]/g, '')
    .replace(REORDERING, '');
  /* eslint-enable no-control-regex */
}

/** Same data with every string (and key) made safe to print. For display only. */
export function terminalData<T>(value: T): T {
  if (typeof value === 'string') return terminalText(value) as T;
  if (Array.isArray(value)) return value.map(terminalData) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [terminalText(key), terminalData(item)])
    ) as T;
  }
  return value;
}

/**
 * JSON for a script or a terminal. `JSON.stringify` leaves some characters that a terminal
 * obeys: they are written as `\u` escapes, so a parser reads the very same data.
 */
export function jsonText(value: unknown): string {
  return (JSON.stringify(value, null, 2) ?? 'null').replace(
    /[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
}
