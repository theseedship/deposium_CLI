import { afterEach, expect, test, vi } from 'vitest';
import { stripVTControlCharacters } from 'node:util';
import { canAnimate, drawHome, logoFor } from '../utils/branding';
import { formatOutput } from '../utils/formatter';

afterEach(() => vi.restoreAllMocks());

test('the home shows the logo beside the panel only when the menu still fits', () => {
  const panel = ['DEPOSIUM', 'Rights'];
  const large = drawHome(logoFor(120, 50), panel).map(stripVTControlCharacters);
  expect(large).toHaveLength(19);
  expect(large.join('\n')).toMatch(/\S {4,}DEPOSIUM/);
  expect(Math.max(...large.map((line) => line.length))).toBeLessThanOrEqual(120);
  expect(logoFor(80, 34)).toHaveLength(14);
  expect(drawHome(logoFor(80, 24), panel)).toEqual(panel);
  expect(drawHome(logoFor(50, 60), panel)).toEqual(panel);
});

test('nothing moves outside a terminal, in CI, or when it was turned off', () => {
  expect(canAnimate({}, false)).toBe(false);
  for (const name of ['CI', 'NO_COLOR', 'DEPOSIUM_NO_ANIMATION'])
    expect(canAnimate({ [name]: '1' }, true)).toBe(false);
});

test('Markdown uses the real terminal extension without an HTML or warning fallback', () => {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
  formatOutput('# Heading\n\n**Important text**\n\n- First item', 'markdown');
  const text = stripVTControlCharacters(output.mock.calls.flat().join('\n'));
  expect(warnings).not.toHaveBeenCalled();
  expect(text).toContain('Important text');
  expect(text).toContain('First item');
  expect(text).not.toContain('<h1>');
  expect(text).not.toContain('<strong>');
});

test('a no-tool Compound answer does not claim document analysis, verified confidence or show duplicate reasoning/logo', () => {
  const output = vi.spyOn(console, 'log').mockImplementation(() => {});
  const result = {
    success: true,
    answer: 'No document was searched.',
    tools_used: [],
    confidence: 0.6,
    reasoning: 'INTERNAL SUMMARY',
    model_used: 'reported-model',
    tokens_used: 100,
  };
  formatOutput(result, 'markdown');
  const text = stripVTControlCharacters(output.mock.calls.flat().join('\n'));
  expect(text).toContain('Response received');
  expect(text).toContain('does not establish that your documents were searched');
  expect(text).toContain('use Chat');
  expect(text).toContain('Model (reported): reported-model');
  expect(text).not.toContain('Analysis completed successfully');
  expect(text).not.toContain('60%');
  expect(text).not.toContain('INTERNAL SUMMARY');
  expect(text).not.toContain('██████');
  output.mockClear();
  formatOutput(result, 'json');
  expect(JSON.parse(String(output.mock.calls[0]?.[0]))).toEqual(result);
});
