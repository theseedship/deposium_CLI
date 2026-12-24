import chalk from 'chalk';
import { aboutDuration } from './dates';
import { tr } from './i18n';

const WIDTH = 24;
const PARTS = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉'];

/** `████████▌───────  35 %`. */
export function progressBar(done: number, total: number, width = WIDTH): string {
  const ratio = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  const eighths = Math.round(ratio * width * 8);
  const full = '█'.repeat(Math.floor(eighths / 8)) + PARTS[eighths % 8];
  const percent = `${Math.floor(ratio * 100)} %`.padStart(5);
  return `${chalk.rgb(85, 199, 204)(full)}${chalk.gray('─'.repeat(width - full.length))} ${percent}`;
}

/** Time left at the pace seen so far, or at an expected pace before the first result. */
export function timeLeft(
  done: number,
  total: number,
  elapsedMs: number,
  expectedSecondsPerItem?: number
): string | undefined {
  const perItem = done > 0 ? elapsedMs / 1000 / done : expectedSecondsPerItem;
  if (perItem === undefined || done >= total) return undefined;
  return tr('{0} left', aboutDuration(perItem * (total - done)));
}
