/**
 * Integration tests for search command
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Create mock functions
const mockCallTool = vi.fn();
const mockHealth = vi.fn();
const mockListSpaces = vi.fn();

// Mock modules before importing command
vi.mock('../../client/mcp-client', () => ({
  MCPClient: class MockMCPClient {
    callTool = mockCallTool;
    health = mockHealth;
    listSpaces = mockListSpaces;
  },
}));

vi.mock('../../utils/auth', () => ({
  ensureAuthenticated: vi.fn().mockResolvedValue('test-api-key'),
}));

vi.mock('../../utils/config', () => ({
  getConfig: vi.fn().mockReturnValue({
    defaultTenant: 'test-tenant',
    defaultSpace: '11111111-1111-4111-8111-111111111111',
  }),
  getBaseUrl: vi.fn().mockReturnValue('http://localhost:3003'),
  isInsecureMode: vi.fn().mockReturnValue(false),
}));

import { searchCommand } from '../../commands/search';
import { getConfig } from '../../utils/config';
import { initializeLanguage } from '../../utils/i18n';

describe('search command', () => {
  let consoleSpy: ReturnType<typeof vi.spyOn>;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  let exitSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    mockCallTool.mockClear();
    mockHealth.mockClear();
    vi.mocked(getConfig).mockReturnValue({
      defaultTenant: 'test-tenant',
      defaultSpace: '11111111-1111-4111-8111-111111111111',
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should have correct command configuration', () => {
    expect(searchCommand.name()).toBe('search');
    expect(searchCommand.description()).toContain('Search the documents');
  });

  it('should speak the chosen language, errors included', async () => {
    initializeLanguage('fr', undefined, {});
    try {
      mockCallTool.mockResolvedValue({ content: 'refus', isError: true });
      await searchCommand.parseAsync(['node', 'search', 'bail']);
      expect(consoleSpy.mock.calls.flat().join('\n')).toContain('Recherche dans Deposium...');
      expect(consoleErrorSpy.mock.calls.flat().join('\n')).toContain('Échec de la recherche');
      expect(exitSpy).toHaveBeenCalledWith(1);
    } finally {
      initializeLanguage(undefined, undefined, {});
    }
  });

  it('should accept query argument', () => {
    const args = searchCommand.registeredArguments;
    expect(args).toHaveLength(1);
    expect(args[0].name()).toBe('query');
    expect(args[0].required).toBe(true);
  });

  it('should have all expected options', () => {
    const optionNames = searchCommand.options.map((o) => o.long);
    expect(optionNames).toContain('--space');
    expect(optionNames).toContain('--top-k');
    expect(optionNames).toContain('--vector');
    expect(optionNames).toContain('--fts');
    expect(optionNames).toContain('--format');
    expect(optionNames).toContain('--silent');
  });

  const request = () => mockCallTool.mock.calls[0]?.slice(0, 2);
  const run = (...args: string[]) =>
    searchCommand.parseAsync(['node', 'test', 'budget', ...args, '--silent']);

  it('searches the configured space with the tool that follows sharing', async () => {
    mockCallTool.mockResolvedValue({ content: [], isError: false });
    await run('--top-k', '25');
    expect(request()).toEqual([
      'deposium_search',
      {
        query: 'budget',
        spaces: ['11111111-1111-4111-8111-111111111111'],
        limit: 25,
        mode: 'hybrid',
      },
    ]);
    // An ID costs no extra request.
    expect(mockListSpaces).not.toHaveBeenCalled();
    searchCommand.setOptionValue('topK', '10');
  });

  it('refuses --vector with --fts before any request', async () => {
    await run('--vector', '--fts');
    for (const flag of ['vector', 'fts']) searchCommand.setOptionValue(flag, undefined);
    expect(mockCallTool).not.toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('accepts the name of a space, and never searches when it is unknown', async () => {
    mockListSpaces.mockResolvedValue([{ id: 'garden-id', name: 'Garden' }]);
    mockCallTool.mockResolvedValue({ content: [], isError: false });
    await run('--space', 'garden');
    expect(request()?.[1]).toMatchObject({ spaces: ['garden-id'] });
    mockCallTool.mockClear();
    await run('--space', 'Unknown');
    searchCommand.setOptionValue('space', undefined);
    expect(mockCallTool).not.toHaveBeenCalled();
    expect(consoleErrorSpy.mock.calls.flat().join(' ')).toContain('Space not found: Unknown');
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('should handle API errors gracefully', async () => {
    mockCallTool.mockResolvedValue({
      content: 'Search failed: index not found',
      isError: true,
    });

    await searchCommand.parseAsync(['node', 'test', 'test query', '--silent']);

    expect(consoleErrorSpy).toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('should handle network errors gracefully', async () => {
    mockCallTool.mockRejectedValue(new Error('Network error'));

    await searchCommand.parseAsync(['node', 'test', 'test query', '--silent']);

    expect(consoleErrorSpy).toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('rejects missing space before a tool call rather than widening scope', async () => {
    vi.mocked(getConfig).mockReturnValue({});
    await searchCommand.parseAsync(['node', 'test', 'budget', '--silent']);
    expect(mockCallTool).not.toHaveBeenCalled();
    expect(exitSpy).toHaveBeenCalledWith(1);
  });

  it('JSON mode emits parseable result JSON without a progress banner or spinner', async () => {
    mockCallTool.mockResolvedValue({ content: [{ file_name: 'guide.pdf' }], isError: false });
    await searchCommand.parseAsync(['node', 'test', 'budget', '--format', 'json']);
    const stdout = consoleSpy.mock.calls.map((call) => String(call[0])).join('\n');
    expect(JSON.parse(stdout)).toEqual([{ file_name: 'guide.pdf' }]);
    expect(mockCallTool.mock.calls[0][2]).toEqual({ spinner: false });
  });
});
