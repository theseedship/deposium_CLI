/**
 * Error Handling Utilities
 *
 * Type-safe error message extraction and formatting.
 * This file only depends on the leaf `terminal-text` to avoid circular imports.
 */
import { terminalText } from './terminal-text';

/**
 * Extract error message from unknown error type
 *
 * Handles:
 * - Error objects (returns .message)
 * - Strings (returns as-is)
 * - Objects with message property
 * - Everything else (stringified)
 *
 * Messages often quote the server, so terminal control sequences are removed.
 *
 * @param error - Unknown error to extract message from
 * @returns Error message string
 */
export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return terminalText(error.message);
  }
  if (typeof error === 'string') {
    return terminalText(error);
  }
  if (error && typeof error === 'object' && 'message' in error) {
    return terminalText(String((error as { message: unknown }).message));
  }
  return terminalText(String(error));
}

/**
 * Check if error is an Error instance with a specific code
 */
export function isErrorWithCode(error: unknown, code: string): boolean {
  return (
    error instanceof Error && 'code' in error && (error as NodeJS.ErrnoException).code === code
  );
}

/**
 * Check if error has a cause with a specific code (Node.js fetch errors)
 */
export function hasErrorCauseWithCode(error: unknown, code: string): boolean {
  if (error && typeof error === 'object' && 'cause' in error) {
    const cause = (error as { cause: unknown }).cause;
    if (cause && typeof cause === 'object' && 'code' in cause) {
      return (cause as { code: string }).code === code;
    }
  }
  return false;
}

/**
 * The user pressed Ctrl+C at a question: nothing to report, and no reason to ask again.
 * The prompt library throws the same error when its input ends, which is a problem to report.
 */
export function isPromptExit(error: unknown): boolean {
  return (
    error instanceof Error && error.name === 'ExitPromptError' && error.message.includes('SIGINT')
  );
}
