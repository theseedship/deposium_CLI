import { afterEach, describe, expect, test, vi } from 'vitest';
import { decodeMcpContent, isPartialAnswer, toolAnswer } from '../utils/mcp-content';
import { formatOutput } from '../utils/formatter';
const text = (value: unknown) => ({ type: 'text', text: JSON.stringify(value) });
afterEach(() => vi.restoreAllMocks());

describe('MCP protocol content', () => {
  test('extracts the observed nested corpus response, preserving zero and unavailable values', () => {
    const resource = {
      type: 'resource',
      resource: {
        uri: 'ui://corpus',
        mimeType: 'text/html',
        text: '<script>not rendered</script>',
      },
    };
    const payload = { total_documents: 126, total_pages: 0, total_entities: null };
    expect(decodeMcpContent([text({ content: [text(payload)] }), resource])).toEqual({
      values: [payload],
      resources: [{ uri: 'ui://corpus', mimeType: 'text/html' }],
    });
  });
  test('does not parse JSON stored inside business document fields', () => {
    const document = {
      name: 'guide.pdf',
      content: '{"isError":true}',
      snippet: '{"type":"resource"}',
    };
    expect(decodeMcpContent([text(document)]).values).toEqual([document]);
  });
  test('preserves multiple text blocks and ordinary result arrays', () => {
    expect(
      decodeMcpContent([text({ intent: 'search' }), { type: 'text', text: 'Explanation' }]).values
    ).toEqual([{ intent: 'search' }, 'Explanation']);
    expect(decodeMcpContent([{ id: 1 }, { id: 2 }]).values).toEqual([[{ id: 1 }, { id: 2 }]]);
  });
  test('nested error envelopes cannot become a successful answer', () => {
    expect(() =>
      decodeMcpContent([text({ content: [text('unavailable')], isError: true })])
    ).toThrow('reported an error');
  });
  test('bounded recursion rejects deeply nested envelopes', () => {
    let value: unknown = { total_documents: 126 };
    for (let i = 0; i < 12; i++) value = { content: [text(value)] };
    expect(() => decodeMcpContent(value)).toThrow('decoding limits');
  });
  test('empty content and malformed resources are distinguished', () => {
    expect(decodeMcpContent({ content: [] }).values).toEqual([[]]);
    expect(() => decodeMcpContent([{ type: 'resource', resource: {} }])).toThrow('URI');
  });
  test('human display reports metrics, not the dashboard attached to them', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    formatOutput([
      text({ content: [text({ total_documents: 126 })] }),
      {
        type: 'resource',
        resource: { uri: 'ui://health', mimeType: 'text/html', text: 'PRIVATE HTML' },
      },
    ]);
    const output = log.mock.calls.flat().join('\n');
    expect(output).toContain('126');
    expect(output).not.toContain('ui://health');
    expect(output).not.toContain('Found 2');
    expect(output).not.toContain('PRIVATE HTML');
  });
  test('a lone resource explains what it needs', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const resource = { uri: 'ui://health', mimeType: 'text/html', text: 'PRIVATE HTML' };
    formatOutput([{ type: 'resource', resource }]);
    const output = log.mock.calls.flat().join('\n');
    expect(output).toContain('ui://health');
    expect(output).toContain('compatible MCP app host');
    expect(output).not.toContain('PRIVATE HTML');
  });
  const summary = (partial: boolean) => text({ _deposium_meta: { tool: 'x', partial } });
  test('JSON mode prints the data alone, without the envelope, call summary or dashboard', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const dashboard = { type: 'resource', resource: { uri: 'ui://health' } };
    formatOutput([text({ documents: 126 }), summary(false), dashboard], 'JSON');
    expect(JSON.parse(log.mock.calls[0]![0])).toEqual({ documents: 126 });
    expect(log).toHaveBeenCalledTimes(1);
  });
  test.each([
    { name: 'plain data', content: { id: 1 }, answer: { id: 1 } },
    { name: 'an empty list', content: [], answer: [] },
    { name: 'text only', content: [{ type: 'text', text: 'Done' }], answer: 'Done' },
    {
      name: 'prose beside data',
      content: [{ type: 'text', text: 'Found 1' }, text({ id: 1 })],
      answer: { id: 1 },
    },
    {
      name: 'several structured values',
      content: [text({ id: 1 }), text({ id: 2 })],
      answer: [{ id: 1 }, { id: 2 }],
    },
    {
      name: 'a lone resource',
      content: [{ type: 'resource', resource: { uri: 'ui://health' } }],
      answer: [{ type: 'resource', resource: { uri: 'ui://health' } }],
    },
    {
      name: 'an error reported inside',
      content: [text({ isError: true, message: 'no' })],
      answer: [text({ isError: true, message: 'no' })],
    },
  ])('toolAnswer keeps $name', ({ content, answer }) => {
    expect(toolAnswer(content)).toEqual(answer);
  });
  test('a partial answer is recognised from the call summary only', () => {
    expect(isPartialAnswer([text({ id: 1 }), summary(true)])).toBe(true);
    expect(isPartialAnswer([text({ id: 1 }), summary(false)])).toBe(false);
    expect(isPartialAnswer([text({ quote: '_deposium_meta', partial: true })])).toBe(false);
    expect(isPartialAnswer('_deposium_meta')).toBe(false);
  });
  test('a partial answer is recognised wherever the decoder removes its summary', () => {
    const nested = [text({ content: [text({ id: 1 }), summary(true)] })];
    expect(toolAnswer(nested)).toEqual({ id: 1 });
    expect(isPartialAnswer(nested)).toBe(true);
    expect(isPartialAnswer([text({ content: [text({ id: 1 }), summary(false)] })])).toBe(false);
    const mirrored = { structuredContent: { id: 1 }, content: [text({ id: 1 }), summary(true)] };
    expect(toolAnswer(mirrored)).toEqual({ id: 1 });
    expect(isPartialAnswer(mirrored)).toBe(true);
    // Text quoted inside a document is not the summary of the call.
    const quote = JSON.stringify({ _deposium_meta: { partial: true } });
    expect(isPartialAnswer([text({ id: 1, quote })])).toBe(false);
  });
  test('structured MCP data is not lost or double-counted through its text mirror', () => {
    const payload = { total_documents: 126 };
    expect(
      decodeMcpContent({ structuredContent: payload, content: [text(payload)] }).values
    ).toEqual([payload]);
    expect(decodeMcpContent({ structuredContent: payload }).values).toEqual([payload]);
  });
});
