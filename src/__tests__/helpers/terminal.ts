import { onTestFinished } from 'vitest';

/** Make standard output a terminal (or not) until the end of the current test. */
export function stdoutIsTerminal(value = true): void {
  const before = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
  Object.defineProperty(process.stdout, 'isTTY', { value, configurable: true });
  onTestFinished(() => {
    if (before) Object.defineProperty(process.stdout, 'isTTY', before);
    else delete (process.stdout as { isTTY?: boolean }).isTTY;
  });
}
