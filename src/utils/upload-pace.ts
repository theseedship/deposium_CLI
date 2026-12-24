/**
 * How long the indexing takes, learned from the uploads this computer waited
 * for. The server indexes the files one after the other, at a pace that changes
 * with its load: a fixed number would soon be wrong.
 *
 * @module utils/upload-pace
 */
import fs from 'node:fs';
import path from 'node:path';
import { uploadFolder } from './upload-journal';

/** Measured on the public service on 2026-12-24, before any upload from here. */
const FIRST_GUESS_SECONDS = 60;
/** With fewer files, the start weighs too much. */
const ENOUGH_FILES = 3;

const paceFile = (): string => path.join(uploadFolder(), 'pace.json');

export function secondsPerFile(): number {
  try {
    const { seconds_per_file: value } = JSON.parse(fs.readFileSync(paceFile(), 'utf8'));
    return typeof value === 'number' && value > 0 && value < 3_600 ? value : FIRST_GUESS_SECONDS;
  } catch {
    return FIRST_GUESS_SECONDS;
  }
}

/** Half the new measure, half what was known: one odd upload does not decide. */
export function learnPace(files: number, elapsedMs: number): void {
  if (files < ENOUGH_FILES || elapsedMs <= 0) return;
  const value = (secondsPerFile() + elapsedMs / 1000 / files) / 2;
  try {
    fs.writeFileSync(paceFile(), JSON.stringify({ seconds_per_file: value }), { mode: 0o600 });
  } catch {
    // Only an estimate: never a reason to fail an upload.
  }
}
