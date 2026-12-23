/**
 * Integration tests for `logs` command (view, stats, clear, search).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockCallTool = vi.fn();

vi.mock('../../client/mcp-client', () => ({
  MCPClient: class MockMCPClient {
    callTool = mockCallTool;
  },
}));

vi.mock('../../utils/auth', () => ({
  ensureAuthenticated: vi.fn().mockResolvedValue('test-api-key'),
}));

vi.mock('../../utils/config', () => ({
  getConfig: vi.fn().mockReturnValue({}),
  getBaseUrl: vi.fn().mockReturnValue('http://localhost:3003'),
  isInsecureMode: vi.fn().mockReturnValue(false),
}));

import { logsCommand } from '../../commands/logs';

describe('logs command', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  let exitSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    mockCallTool.mockClear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('configures parent command', () => {
    expect(logsCommand.name()).toBe('logs');
    expect(logsCommand.description()).toBeTruthy();
  });

  it('registers view + stats + clear + search', () => {
    const names = logsCommand.commands.map((c) => c.name());
    expect(names).toEqual(expect.arrayContaining(['view', 'stats', 'clear', 'search']));
  });

  it.each([['view'], ['stats'], ['clear', '--confirm'], ['search', 'x']])(
    '%s is refused locally: the server keeps logs for platform callers',
    async (...args) => {
      await logsCommand.parseAsync(['node', 'test', ...args, '--silent']);
      expect(mockCallTool).not.toHaveBeenCalled();
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.anything(),
        expect.stringContaining('server-internal')
      );
      expect(exitSpy).toHaveBeenCalledWith(1);
    }
  );
});
