/** How many rows of a terminal a text takes, to erase exactly what was written. */

const segmenter = new Intl.Segmenter();
/** Emoji and East Asian wide characters take two cells. When in doubt one: see `rowsOf`. */
const WIDE =
  /\p{Emoji_Presentation}|[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{3fffd}]/u;
const ZERO_WIDTH = /^[\p{Mark}\p{Default_Ignorable_Code_Point}]+$/u;

function cellsOf(character: string): number {
  if (ZERO_WIDTH.test(character)) return 0;
  return WIDE.test(character) ? 2 : 1;
}

/**
 * Rows taken by a text written from the first column. Counting short leaves a bit of
 * the draft on screen; counting long would erase what was there before it.
 */
export function rowsOf(text: string, columns: number): number {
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
      const cells = cellsOf(segment);
      if (column + cells > columns) {
        rows++;
        column = 0;
      }
      column += cells;
    }
  }
  return rows;
}
