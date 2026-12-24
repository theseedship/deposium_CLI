/**
 * Which local files an upload covers, and what the CLI needs to know about
 * each one before sending it: a fingerprint and, for a PDF, its page count.
 *
 * @module utils/upload-files
 */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { access, open, readFile, realpath, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { Glob, Ignore, type IgnoreLike } from 'glob';
import * as mimeTypes from 'mime-types';
import { tr } from './i18n';

/** Largest file the upload route accepts. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** Formats the Deposium app and its server accept, by kind. */
export const ACCEPTED_FORMATS = {
  PDF: ['.pdf'],
  Word: ['.docx'],
  'PowerPoint, Impress': ['.pptx', '.odp'],
  'Excel, Calc': ['.xlsx', '.ods'],
  Text: ['.txt', '.md', '.markdown'],
} as const;
const KNOWN_FORMATS = new Set<string>(Object.values(ACCEPTED_FORMATS).flat());
/** Formats that are ZIP archives inside: another beginning means another content. */
const ZIP_FORMATS = new Set(['.docx', '.pptx', '.odp', '.xlsx', '.ods']);

export const isAcceptedFormat = (extension: string): boolean => KNOWN_FORMATS.has(extension);
export const extensionOf = (file: string): string => path.extname(file).toLowerCase();

export interface LocalFile {
  path: string;
  name: string;
  size: number;
  mimeType: string;
}

export interface PreparedFile extends LocalFile {
  /** Same content and same name: the same document. */
  key: string;
  pages?: number;
}

export type SkipReason =
  | 'format'
  | 'empty'
  | 'too_large'
  | 'outside_link'
  | 'duplicate'
  | 'protected'
  | 'unreadable'
  | 'no_access'
  | 'dependencies';

export interface SkippedFile {
  path: string;
  reason: SkipReason;
  /** Named itself on the command line, not found in a folder. */
  named?: true;
}

/** Where npm puts the code of others. */
const LIBRARIES = 'node_modules';

async function isInside(file: string, bases: string[]): Promise<boolean> {
  const target = await realpath(file).catch(() => file);
  return bases.some((base) => {
    const relative = path.relative(base, target);
    return relative.split(path.sep)[0] !== '..' && !path.isAbsolute(relative);
  });
}

/**
 * The folders a pattern names. They come from glob's own parsing, so that
 * braces and escaped characters mean the same thing here and in the search.
 */
async function namedFolders(globber: Glob<{ absolute: true; nodir: true }>): Promise<string[]> {
  const named = globber.patterns.map((pattern) => {
    const literal: string[] = [];
    for (let part: typeof pattern | null = pattern; part?.isString(); part = part.rest())
      literal.push(String(part.pattern()));
    return realpath(path.resolve(...literal)).catch(() => undefined);
  });
  return (await Promise.all(named)).filter((base) => base !== undefined);
}

/**
 * The library folders a pattern names itself, as `app/node_modules` in
 * `app/node_modules/**`. Those found further down are not named.
 */
function namedLibraries(globber: Glob<{ absolute: true; nodir: true }>): Ignore {
  const named = globber.patterns.flatMap((pattern) => {
    const whole = pattern.globString();
    const found: string[] = [];
    for (let part: typeof pattern | null = pattern; part; part = part.rest())
      if (part.pattern() === LIBRARIES)
        found.push(whole.slice(0, whole.length - (part.rest()?.globString().length ?? 0)));
    return found;
  });
  return new Ignore(named, {});
}

/**
 * One argument: a file, a folder (all its files, subfolders included) or a
 * pattern. A folder and a pattern only cover the place they name: a link found
 * there must not pull in a file from elsewhere (an unpacked archive can hold
 * one to `~/.ssh`). A file named directly is an explicit choice and is kept.
 */
async function expand(input: string): Promise<{ files: string[]; skipped: SkippedFile[] }> {
  const found = await stat(input).catch(() => undefined);
  if (found?.isFile()) return { files: [path.resolve(input)], skipped: [] };

  const folder = found?.isDirectory();
  const libraries = new Set<string>();
  // Thousands of readme files that nobody wants to pay for. Named, they are sent.
  const ignore: IgnoreLike = {
    childrenIgnored: (entry) => {
      if (entry.name !== LIBRARIES) return false;
      if (folder ? entry.fullpath() === path.resolve(input) : named.ignored(entry)) return false;
      libraries.add(entry.fullpath());
      return true;
    },
  };
  const globber = folder
    ? new Glob('**/*', { cwd: input, absolute: true, nodir: true, ignore })
    : new Glob(input, { absolute: true, nodir: true, ignore });
  const named = namedLibraries(globber);
  const bases = folder ? [await realpath(input)] : await namedFolders(globber);

  const files: string[] = [];
  const skipped: SkippedFile[] = [];
  for (const file of await globber.walk()) {
    if (!(await isInside(file, bases))) skipped.push({ path: file, reason: 'outside_link' });
    else if (!KNOWN_FORMATS.has(extensionOf(file)))
      skipped.push({ path: file, reason: 'format', ...(!folder && { named: true }) });
    else files.push(file);
  }
  for (const library of libraries) skipped.push({ path: library, reason: 'dependencies' });
  return { files, skipped };
}

/** `undefined` for a link that leads nowhere, or a file this user may not read. */
async function readableSize(file: string): Promise<number | undefined> {
  try {
    await access(file, constants.R_OK);
    return (await stat(file)).size;
  } catch {
    return undefined;
  }
}

/** Every file the arguments cover, once each, in a stable order. */
export async function collectFiles(
  inputs: string[]
): Promise<{ files: LocalFile[]; skipped: SkippedFile[] }> {
  const paths = new Set<string>();
  const skipped: SkippedFile[] = [];
  const missing: string[] = [];
  for (const input of inputs) {
    const found = await expand(input);
    if (!found.files.length && !found.skipped.length) missing.push(input);
    for (const file of found.files) paths.add(file);
    skipped.push(...found.skipped);
  }
  // Before anything is sent: a mistyped path must not pass for a full upload.
  if (missing.length) throw new Error(tr('No file found. Check the path: {0}', missing.join(' ')));

  const files: LocalFile[] = [];
  for (const file of [...paths].sort()) {
    const size = await readableSize(file);
    if (size === undefined) skipped.push({ path: file, reason: 'no_access' });
    else if (size === 0) skipped.push({ path: file, reason: 'empty' });
    else if (size > MAX_FILE_BYTES) skipped.push({ path: file, reason: 'too_large' });
    else
      files.push({
        path: file,
        name: path.basename(file),
        size,
        mimeType: mimeTypes.lookup(file) || 'application/octet-stream',
      });
  }
  return { files, skipped };
}

/** Run `work` on every item, a few at a time, and keep the order. */
async function mapSome<T, R>(items: T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return results;
}

/** What identifies a file for the journal: its content and its name. */
export async function fileKey({ path: file, name }: LocalFile): Promise<string> {
  return createHash('sha256')
    .update(await readFile(file))
    .update(`\0${name}`)
    .digest('hex');
}

/** Fingerprint each file. A second copy with the same name and content is left out. */
export async function fingerprint(
  files: LocalFile[]
): Promise<{ files: PreparedFile[]; skipped: SkippedFile[] }> {
  const prepared = await mapSome(files, async (file) => ({
    ...file,
    key: await fileKey(file).catch(() => undefined),
  }));
  const seen = new Set<string>();
  const kept: PreparedFile[] = [];
  const skipped: SkippedFile[] = [];
  for (const { key, ...rest } of prepared) {
    if (!key) {
      skipped.push({ path: rest.path, reason: 'no_access' });
      continue;
    }
    const file = { ...rest, key };
    if (seen.has(file.key)) skipped.push({ path: file.path, reason: 'duplicate' });
    else kept.push(file);
    seen.add(file.key);
  }
  return { files: kept, skipped };
}

/** Bytes that start a ZIP archive, and the older container of protected Office files. */
const ZIP_START = '504b';
const OLE_START = 'd0cf11e0';

/** An Office file that opens only with a password, or that is not what its name says. */
async function officeProblem(file: string): Promise<SkipReason | undefined> {
  const handle = await open(file);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(4), 0, 4, 0);
    const start = buffer.subarray(0, bytesRead).toString('hex');
    if (start.startsWith(ZIP_START)) return undefined;
    return start === OLE_START ? 'protected' : 'unreadable';
  } finally {
    await handle.close();
  }
}

async function readPdf(file: string): Promise<{ pages: number } | { reason: SkipReason }> {
  const { getDocumentProxy } = await import('unpdf');
  try {
    // verbosity 0: PDF.js prints its warnings on stdout, where JSON goes.
    const pdf = await getDocumentProxy(new Uint8Array(await readFile(file)), { verbosity: 0 });
    const pages = pdf.numPages;
    await pdf.loadingTask.destroy();
    return { pages };
  } catch (error) {
    const isProtected = error instanceof Error && error.name === 'PasswordException';
    return { reason: isProtected ? 'protected' : 'unreadable' };
  }
}

/**
 * Open each file as the server will: the pages of a PDF give its price, and a
 * file that nobody can read without its password must not be paid for.
 */
export async function inspectFiles(
  files: PreparedFile[]
): Promise<{ files: PreparedFile[]; skipped: SkippedFile[] }> {
  const kept: PreparedFile[] = [];
  const skipped: SkippedFile[] = [];
  const seen = await mapSome(files, async (file): Promise<PreparedFile | SkipReason> => {
    const extension = extensionOf(file.name);
    if (ZIP_FORMATS.has(extension))
      return (await officeProblem(file.path).catch(() => 'no_access' as const)) ?? file;
    if (extension !== '.pdf') return file;
    const pdf = await readPdf(file.path);
    return 'pages' in pdf ? { ...file, pages: pdf.pages } : pdf.reason;
  });
  seen.forEach((result, index) => {
    if (typeof result === 'string') skipped.push({ path: files[index].path, reason: result });
    else kept.push(result);
  });
  return { files: kept, skipped };
}
