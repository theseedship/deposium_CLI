import { expect, test, vi } from 'vitest';
import type { MCPSpace } from '../client/types';
import { findSpace, spaceIdOf } from '../utils/space-ref';

const ID = '11111111-1111-4111-8111-111111111111';
const spaces = [
  { id: ID, name: 'Garden' },
  { id: 'b', name: 'Notes' },
  { id: 'c', name: 'notes' },
  { id: 'd', name: 'Twin' },
  { id: 'e', name: 'Twin' },
  { id: 'f', name: '2026' },
] as MCPSpace[];

test.each([
  { typed: ID.toUpperCase(), found: ID },
  { typed: ' garden ', found: ID },
  { typed: 'notes', found: 'c' },
  { typed: 'Notes', found: 'b' },
  { typed: '2026', found: 'f' },
])('$typed finds $found', ({ typed, found }) => {
  expect(findSpace(spaces, typed).id).toBe(found);
});

test.each(['Twin', 'NOTES'])('%s is ambiguous: the IDs are listed, none is picked', (typed) => {
  const ids = typed === 'Twin' ? 'd, e' : 'b, c';
  expect(() => findSpace(spaces, typed)).toThrow(`Use an ID: ${ids}`);
});

test('an unknown name fails and cannot send control characters to the terminal', () => {
  expect(() => findSpace(spaces, 'x\u001b[31m')).toThrow('Space not found: x.');
});

test('only a UUID skips the catalogue', async () => {
  const client = { listSpaces: vi.fn().mockResolvedValue(spaces) };
  expect(await spaceIdOf(client, ID)).toBe(ID);
  expect(client.listSpaces).not.toHaveBeenCalled();
  expect(await spaceIdOf(client, '2026')).toBe('f');
  expect(client.listSpaces).toHaveBeenCalledOnce();
});
