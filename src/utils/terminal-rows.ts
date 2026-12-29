/** How many rows of a terminal a text takes, to erase exactly what was written. */

const segmenter = new Intl.Segmenter();
/** Emoji and East Asian wide characters take two cells. When in doubt one: see `rowsOf`. */
const WIDE =
  /\p{Emoji_Presentation}|[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u;
const ZERO_WIDTH = /^[\p{Mark}\p{Default_Ignorable_Code_Point}]+$/u;

/** `selected` is the width of a symbol made an emoji by a variation selector (❤️). */
function cellsOf(character: string, selected: number): number {
  if (ZERO_WIDTH.test(character)) return 0;
  if (WIDE.test(character)) return 2;
  return character.includes('\ufe0f') ? selected : 1;
}

function count(text: string, columns: number, selected: number): number {
  let rows = 1;
  let column = 0;
  for (const { segment } of segmenter.segment(text)) {
    if (segment.endsWith('\n')) {
      rows++;
      column = 0;
    } else if (segment === '\r') {
      column = 0;
    } else if (segment === '\t') {
      column = Math.min(columns - 1, column + 8 - (column % 8));
    } else {
      const cells = cellsOf(segment, selected);
      if (column + cells > columns) {
        rows++;
        column = 0;
      }
      column += cells;
    }
  }
  return rows;
}

/**
 * Rows taken by a text written from the first column, or nothing when terminals would
 * not agree: they draw ❤️ on one cell or on two. Counting short leaves a bit of the
 * draft on screen; counting long would erase what was there before it.
 */
export function rowsOf(text: string, columns: number): number | undefined {
  const narrow = count(text, columns, 1);
  if (!text.includes('\ufe0f')) return narrow;
  return count(text, columns, 2) === narrow ? narrow : undefined;
}
