/**
 * The Deposium logo drawn with characters, as on the home page of the app, next
 * to what the CLI is connected to.
 *
 * @module utils/branding
 */
import chalk from 'chalk';

/** Same characters and same colour as the logo of the app. */
const CHARACTERS = '.+*#/|\\-=<>{}[]01';
const TEAL = [85, 199, 204] as const;

/** `#` inside the logo, `.` on its edge. */
const LARGE = [
  '        ### ###############.  ',
  '      #####               .## ',
  '    .##  ##   .##########  ## ',
  '  .##.   ##        ######  ## ',
  '  ########.         .....  ## ',
  '  ##....    .####.     .####  ',
  '  #. #.  .###....###   .#     ',
  ' .#. #.  ##  ####  ##  .#     ',
  ' .#. #. .#. ##  ## .#. .#     ',
  ' .#. #.  ## .####  ##  .#     ',
  '  .  ##  .##.     ##.  ##     ',
  '      ##.  .###.#    .##      ',
  '        ##.  ##.#  .##        ',
  '         ##  ##.#  ##         ',
  '         ##  ##.#  ##         ',
  '.###     #.  ##.#. .#     ###.',
  '##.######.   ##.#   .######.##',
  ' ##.         ####.        .##.',
  '             ####.            ',
];
const SMALL = [
  '     .## ###########. ',
  '   .##.#  .#######. #.',
  ' .##  .#      ..... #.',
  ' ######.         ...# ',
  ' ## .  .######.  ...  ',
  ' ##.# .# .##. #. #.   ',
  ' ##.# ## #..# ## #.   ',
  ' ...# .#. .. .#  #.   ',
  '    .#. .##.#  .#.    ',
  '      ## .### ##      ',
  '      .# .### #.      ',
  '###...## .### ##...###',
  '###....  .##.  ....###',
  '         .###         ',
];
/** Lines the menu needs under the logo. */
const MENU_ROWS = 19;
const GAP = '    ';
const PANEL_WIDTH = 42;

const FRAME_MS = 50;
const SHORTEST_MS = 900;
const LONGEST_MS = 4_000;

/** The largest logo that leaves the menu on the screen, or none. */
export function logoFor(columns: number, rows: number): readonly string[] {
  return (
    [LARGE, SMALL].find(
      (logo) =>
        rows >= logo.length + MENU_ROWS && columns >= logo[0].length + GAP.length + PANEL_WIDTH
    ) ?? []
  );
}

/** One picture of the logo: a wave of light crosses it from corner to corner. */
function drawLogo(logo: readonly string[], frame: number): string[] {
  return logo.map((line, row) =>
    [...line]
      .map((cell, column) => {
        if (cell === ' ') return ' ';
        const own = (row * 31 + column * 17) % 97;
        const character = CHARACTERS[(own + Math.floor((frame + own) / 6)) % CHARACTERS.length];
        const wave = 0.5 + 0.5 * Math.sin(column * 0.22 + row * 0.34 - frame * 0.3);
        const light = (cell === '#' ? 0.55 : 0.3) + 0.45 * wave;
        const [red, green, blue] = TEAL.map((value) => Math.round(value * Math.min(1, light)));
        return chalk.rgb(red, green, blue)(character);
      })
      .join('')
  );
}

/** The logo with the lines of the panel at its right, or the lines alone. */
export function drawHome(logo: readonly string[], panel: string[], frame = 0): string[] {
  if (!logo.length) return panel;
  const top = Math.max(0, Math.floor((logo.length - panel.length) / 2));
  return drawLogo(logo, frame).map((line, row) => line + GAP + (panel[row - top] ?? ''));
}

export const brandTitle = (version: string): string =>
  `${chalk.rgb(...TEAL).bold('D E P O S I U M')}${chalk.rgb(...TEAL)('®')}  ${chalk.gray(`CLI ${version}`)}`;

/** Movement only for a person looking at a terminal who did not turn it off. */
export function canAnimate(
  env: NodeJS.ProcessEnv = process.env,
  isTerminal = Boolean(process.stdout.isTTY)
): boolean {
  return (
    isTerminal &&
    chalk.level > 0 &&
    !env.CI &&
    env.NO_COLOR === undefined &&
    env.TERM !== 'dumb' &&
    env.DEPOSIUM_NO_ANIMATION === undefined
  );
}

/**
 * Show the home. The logo moves while `panel` is read from the server, so that
 * the animation takes no time of its own.
 */
export async function showHome(
  panel: Promise<string[]>,
  waiting: string[],
  screen: { columns?: number; rows?: number } = process.stdout
): Promise<void> {
  const logo = logoFor(screen.columns ?? 80, screen.rows ?? 24);
  if (!logo.length || !canAnimate()) {
    console.log(['', ...drawHome(logo, await panel), ''].join('\n'));
    return;
  }
  let lines = waiting;
  let ready = false;
  const read = panel.then((value) => {
    lines = value;
    ready = true;
  });
  const showCursor = (): void => void process.stdout.write('\u001B[?25h');
  const interrupted = (): void => {
    showCursor();
    process.exit(130);
  };
  process.once('SIGINT', interrupted);
  process.stdout.write('\u001B[?25l\n');
  const started = Date.now();
  try {
    for (let frame = 0; ; frame++) {
      const elapsed = Date.now() - started;
      const last = (ready && elapsed >= SHORTEST_MS) || elapsed >= LONGEST_MS;
      // The end of each line is erased: the panel may be shorter than before.
      process.stdout.write(`${drawHome(logo, lines, frame).join('\u001B[K\n')}\u001B[K\n`);
      if (last) break;
      await new Promise((done) => setTimeout(done, FRAME_MS));
      process.stdout.write(`\u001B[${logo.length}A`);
    }
  } finally {
    process.off('SIGINT', interrupted);
    showCursor();
  }
  if (!ready) {
    await read;
    console.log(['', ...lines].join('\n'));
  }
  console.log('');
}
