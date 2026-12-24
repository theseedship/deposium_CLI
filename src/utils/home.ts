/**
 * What the home of the CLI says: the server, the key in use and its rights, the
 * default space and the credits.
 *
 * @module utils/home
 */
import chalk from 'chalk';
import { MCPClient } from '../client/mcp-client';
import { brandTitle, showHome } from './branding';
import { getBaseUrl, getConfig, isApiKeyOriginTrusted } from './config';
import { shortDate } from './dates';
import { tr } from './i18n';
import { canSend, readConnectedKey, rightsLabel, type ConnectedKey } from './key-rights';
import { terminalText } from './terminal-text';
import { euros } from './upload-report';

const NAME_WIDTH = 26;
const SERVICE_KEY_PREFIX = 'dep_svc_';
/** The home informs: a slow server must not keep the menu closed. */
const LONGEST_READ_MS = 5_000;
const shorten = (value: string): string =>
  value.length > NAME_WIDTH ? `${value.slice(0, NAME_WIDTH - 1)}…` : value;
const line = (label: string, value: string): string => `${chalk.gray(label.padEnd(10))} ${value}`;

/** The price of nothing: the answer carries the credits of the account. */
async function readBalance(client: MCPClient): Promise<number | undefined> {
  const estimate = await client
    .estimateUpload([{ name: 'credits.txt', size: 1, mimeType: 'text/plain' }])
    .catch(() => undefined);
  return estimate?.balance_cents ?? undefined;
}

function keyLines({ valid, scopes, entry }: ConnectedKey): string[] {
  if (!valid) return [line(tr('Key'), chalk.red(tr('refused by the server')))];
  const ends = entry?.expires_at;
  return [
    ...(entry ? [line(tr('Key'), shorten(terminalText(entry.name)))] : []),
    line(tr('Rights'), chalk.green(rightsLabel(scopes))),
    ...(ends ? [line(tr('Expires'), shortDate(ends))] : []),
  ];
}

export interface HomeState {
  connected: boolean;
  lines: string[];
}

const noAnswer = (version: string): HomeState => ({
  connected: false,
  lines: [
    brandTitle(version),
    '',
    chalk.yellow(tr('The server does not answer. Try again in a minute.')),
  ],
});

/** Never asks anything and never fails: the menu opens in every case. */
export async function readHome(version: string): Promise<HomeState> {
  const title = [brandTitle(version), ''];
  try {
    const config = getConfig();
    const baseUrl = getBaseUrl(config);
    const host = line(tr('Server'), terminalText(new URL(baseUrl).host));
    const { apiKey, defaultSpace } = config;
    if (!apiKey)
      return {
        connected: false,
        lines: [...title, host, line(tr('Key'), chalk.yellow(tr('none: choose "API key"')))],
      };
    // The saved key only goes to the servers it was saved for.
    if (!process.env.DEPOSIUM_API_KEY?.trim() && !isApiKeyOriginTrusted(baseUrl))
      return {
        connected: false,
        lines: [...title, host, line(tr('Key'), chalk.yellow(tr('saved for another server')))],
      };
    // A server key must never leave the server it was made for.
    if (apiKey.startsWith(SERVICE_KEY_PREFIX))
      return {
        connected: false,
        lines: [...title, host, line(tr('Key'), chalk.red(tr('server key, not accepted here')))],
      };
    const client = new MCPClient(baseUrl, apiKey, { maxRetries: 0, timeout: LONGEST_READ_MS });
    const [key, spaces] = await Promise.all([
      readConnectedKey(client, baseUrl, apiKey),
      defaultSpace ? client.listSpaces().catch(() => []) : [],
    ]);
    const balance = key.valid && canSend(key.scopes) ? await readBalance(client) : undefined;
    const space = spaces.find(({ id }) => id === defaultSpace)?.name ?? defaultSpace;
    return {
      connected: key.valid,
      lines: [
        ...title,
        host,
        ...keyLines(key),
        line(tr('Space'), space ? shorten(terminalText(space)) : chalk.gray(tr('asked each time'))),
        ...(balance === undefined ? [] : [line(tr('Credits'), euros(balance))]),
      ],
    };
  } catch {
    return noAnswer(version);
  }
}

/** Whatever each request does, the menu opens within this time. */
async function readHomeInTime(version: string): Promise<HomeState> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<HomeState>((done) => {
    timer = setTimeout(() => done(noAnswer(version)), LONGEST_READ_MS);
  });
  return Promise.race([readHome(version), late]).finally(() => clearTimeout(timer));
}

export async function openHome(version: string): Promise<boolean> {
  const state = readHomeInTime(version);
  await showHome(
    state.then(({ lines }) => lines),
    [brandTitle(version), '', chalk.gray(tr('Connecting…'))]
  );
  return (await state).connected;
}
