import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ChatStreamOptions } from '../../client/types';

const { chatStream, init, approve } = vi.hoisted(() => {
  const chatStream = vi.fn();
  return {
    chatStream,
    init: vi.fn().mockResolvedValue({ client: { chatStream }, config: {} }),
    approve: vi.fn().mockResolvedValue(undefined),
  };
});
const SERVER = vi.hoisted(() => ({ url: 'https://chat.example.test', viaApp: true }));
vi.mock('../../utils/command-helpers', async (original) => ({
  ...(await original<typeof import('../../utils/command-helpers')>()),
  initializeCommand: init,
}));
vi.mock('../../utils/auth', () => ({ approveStoredKeyFor: approve }));
vi.mock('../../utils/config', async (original) => ({
  ...(await original<typeof import('../../utils/config')>()),
  getChatServer: () => SERVER,
}));
import { askCommand, askQuestion } from '../../commands/ask';

const SPACE = '11111111-1111-4111-8111-111111111111';
/** Play the given events of the stream. */
const stream = (play: (on: ChatStreamOptions) => void) =>
  chatStream.mockImplementation(async (_url, _question, on) => play(on));
const ask = () => askQuestion({ chatStream }, SERVER, 'Why?', SPACE);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  chatStream.mockReset();
  approve.mockClear();
});

test('JSON output is one object with the answer, its sources and the space', async () => {
  const citation = { id: 1, title: 'guide.pdf' };
  stream((on) => {
    on.onToken?.('Because ');
    on.onToken?.('it rains.');
    on.onCitation?.(citation as never);
    on.onDone?.({} as never);
  });
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  await askCommand.parseAsync(['node', 'test', 'Why?', '--space', SPACE, '--format', 'json']);
  expect(JSON.parse(log.mock.calls.flat().join('\n'))).toEqual({
    answer: 'Because it rains.',
    sources: [citation],
    space_id: SPACE,
  });
  expect(init).toHaveBeenCalledWith({ machineReadable: true });
  // The key is only sent to the chat server once that server is approved.
  expect(approve).toHaveBeenCalledWith(SERVER.url, { machineReadable: true });
  expect(chatStream.mock.calls[0][0]).toBe(SERVER.url);
  expect(chatStream.mock.calls[0][2]).toMatchObject({ spaceIds: [SPACE], viaApp: true });
});

test('an answer to check is said in the JSON and on stderr, and stays an answer', async () => {
  stream((on) => {
    on.onToken?.('It costs 12 euros.');
    on.onVerification?.({
      validated: true,
      passed: false,
      action: 'human_review',
      issues: [{ type: 'amount_mismatch', severity: 'high', message: 'Amount not found' }],
      recommendation: 'Read page 2.',
    });
    on.onDone?.({} as never);
  });
  expect((await ask()).verification).toEqual({
    needs_review: true,
    notes: [{ type: 'amount_mismatch', severity: 'high', text: 'Amount not found' }],
    recommendations: ['Read page 2.'],
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await askCommand.parseAsync(['node', 'test', 'Why?', '--space', SPACE, '--format', 'json']);
  expect(vi.mocked(console.error).mock.calls.flat().join('')).toContain('check this answer');
  expect(process.exitCode).toBeUndefined();
});

test('a corrected answer replaces the streamed text', async () => {
  stream((on) => {
    on.onToken?.('Draft');
    on.onAnswerReplace?.({ final_answer: 'Final' } as never);
    on.onDone?.({} as never);
  });
  expect((await ask()).answer).toBe('Final');
});

test.each<{ name: string; play: (on: ChatStreamOptions) => void; message: string }>([
  { name: 'a stream cut before the end', play: (on) => on.onToken?.('Half'), message: 'finish' },
  { name: 'an empty answer', play: (on) => on.onDone?.({} as never), message: 'finish' },
  {
    name: 'a server error after some text',
    play: (on) => {
      on.onToken?.('Half');
      on.onError?.({ message: 'model unavailable' } as never);
      on.onDone?.({} as never);
    },
    message: 'model unavailable',
  },
  {
    name: 'a blocked answer',
    play: (on) => {
      on.onAnswerBlocked?.({ reason: 'policy' } as never);
      on.onDone?.({} as never);
    },
    message: 'Answer blocked: policy',
  },
  {
    name: 'a question the server asks back',
    play: (on) => on.onChatPrompt?.({} as never),
    message: 'needs a choice',
  },
])('$name is an error, never an answer', async ({ play, message }) => {
  stream(play);
  await expect(ask()).rejects.toThrow(message);
});

describe('text output', () => {
  const askText = async (play: (on: ChatStreamOptions) => void) => {
    stream(play);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    process.exitCode = undefined;
    await askCommand.parseAsync(['node', 'test', 'Why?', '--space', SPACE, '--format', 'text']);
    const code = process.exitCode;
    process.exitCode = undefined;
    return { code, errors: vi.mocked(console.error).mock.calls.flat().join('\n') };
  };

  test('a finished answer succeeds', async () => {
    const { code, errors } = await askText((on) => {
      on.onToken?.('Because it rains.');
      on.onDone?.({} as never);
    });
    expect(code).toBeUndefined();
    expect(errors).toBe('');
    expect(chatStream.mock.calls[0][0]).toBe(SERVER.url);
    expect(chatStream.mock.calls[0][2]).toMatchObject({ viaApp: true });
  });

  test.each<{ name: string; play: (on: ChatStreamOptions) => void; message: string }>([
    { name: 'a stream cut before the end', play: (on) => on.onToken?.('Half'), message: 'finish' },
    { name: 'an empty answer', play: (on) => on.onDone?.({} as never), message: 'finish' },
    {
      name: 'a server error after some text',
      play: (on) => {
        on.onToken?.('Half');
        on.onError?.({ message: 'model unavailable' } as never);
        on.onDone?.({} as never);
      },
      message: 'model unavailable',
    },
  ])('$name exits with an error and says why once', async ({ play, message }) => {
    const { code, errors } = await askText(play);
    expect(code).toBe(1);
    expect(errors).toContain(message);
    expect(errors.trim().split('\n')).toHaveLength(1);
  });
});

describe('a question the server asks back', () => {
  const exhaustive = {
    type: 'confirm',
    prompt_id: undefined,
    waiting_for: 'exhaustive_confirm',
    default_choice: { value: 'cancel' },
  };
  /** The first stream asks, the second one answers. */
  const askBack = () =>
    chatStream.mockImplementation(async (_url, _question, on: ChatStreamOptions) => {
      if (!on.chatPromptContext) on.onChatPrompt?.(exhaustive as never);
      else on.onToken?.('Quick answer');
      on.onDone?.({} as never);
    });
  const run = (...args: string[]) =>
    askCommand.parseAsync(['node', 'test', 'Why?', '--space', SPACE, ...args]);

  test('without a choice, the error says how to run again', async () => {
    askBack();
    const error = await ask().catch((e: Error) => e.message);
    expect(error).toMatch(/read all the documents.*--on-ambiguous pick-first/s);
    expect(error).not.toContain('undefined');
    expect(chatStream).toHaveBeenCalledTimes(1);
  });

  test('--on-ambiguous pick-first continues with a quick search, in JSON', async () => {
    askBack();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await run('--format', 'json', '--on-ambiguous', 'pick-first');
    expect(JSON.parse(log.mock.calls.flat().join('\n'))).toEqual({
      answer: 'Quick answer',
      sources: [],
      space_id: SPACE,
    });
    expect(chatStream.mock.calls[1][2]).toMatchObject({
      analysisEffort: 'quick',
      chatPromptContext: { original_query: 'Why?', selected_value: 'cancel' },
    });
  });

  test('an agent that pauses halfway keeps what it had already written', async () => {
    const pause = { type: 'choice', correlation_id: 'pause-1', config: { options: [] } };
    chatStream.mockImplementation(async (_url, _question, on: ChatStreamOptions) => {
      on.onToken?.('First part, ');
      on.onChatPrompt?.({ ...pause, default_choice: { value: 'a' } } as never);
      on.onDone?.({} as never);
    });
    const resumeAgent = vi.fn(async (_url, _id, _decision, on: ChatStreamOptions) => {
      on.onToken?.('second part.');
      on.onDone?.({} as never);
    });
    const server = { url: 'http://localhost', viaApp: false } as never;
    const client = { chatStream, resumeAgent } as never;
    const result = await askQuestion(client, server, 'Why?', SPACE, 'pick-first');
    expect(result.answer).toBe('First part, second part.');
    expect(chatStream).toHaveBeenCalledTimes(1);
  });

  test('--on-ambiguous pick-first continues in text too', async () => {
    askBack();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await run('--format', 'text', '--on-ambiguous', 'pick-first');
    expect(chatStream).toHaveBeenCalledTimes(2);
    process.exitCode = undefined;
  });

  test('--on-ambiguous prompt is refused with JSON', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
    await run('--format', 'json', '--on-ambiguous', 'prompt');
    expect(exit).toHaveBeenCalledWith(1);
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain('JSON');
    expect(chatStream).not.toHaveBeenCalled();
  });
});
