import { expect, test, vi } from 'vitest';
import type { MCPDocument } from '../client/types';
import { corpusFreshness } from '../utils/document-tools';

const NOW = Date.parse('2026-12-23T12:00:00Z');
const file = (created_at: string) => ({ created_at }) as MCPDocument;
const page = (items: MCPDocument[], total: number) => ({
  items,
  pagination: { total, limit: 100, offset: 0, has_more: false },
});

test('ages come from the dates the files were added', async () => {
  const listDocuments = vi.fn().mockResolvedValue(
    page(
      ['2026-12-13', '2026-07-01', '2026-12-03'].map((day) => file(`${day}T12:00:00Z`)),
      3
    )
  );
  expect(await corpusFreshness({ listDocuments }, 'space', NOW)).toEqual({
    files: 3,
    oldest_added: '2026-07-01',
    newest_added: '2026-12-13',
    median_age_days: 20,
    added_last_30_days: 2,
  });
});

test('the median of an even number of files is halfway between the two middle ones', async () => {
  const listDocuments = vi
    .fn()
    .mockResolvedValue(page([file('2026-12-23T12:00:00Z'), file('2026-09-14T12:00:00Z')], 2));
  expect(await corpusFreshness({ listDocuments }, 'space', NOW)).toMatchObject({
    median_age_days: 50,
  });
});

test('every page is read', async () => {
  const listDocuments = vi
    .fn()
    .mockResolvedValueOnce(page(Array(100).fill(file('2026-12-22T12:00:00Z')), 101))
    .mockResolvedValueOnce(page([file('2025-01-01T12:00:00Z')], 101));
  const result = await corpusFreshness({ listDocuments }, 'space', NOW);
  expect(result).toMatchObject({ files: 101, oldest_added: '2025-01-01' });
  expect(listDocuments.mock.calls.map(([options]) => options.offset)).toEqual([0, 100]);
});

test('unknown dates are not replaced by today', async () => {
  const listDocuments = vi.fn().mockResolvedValue(page([file(undefined as never)], 1));
  expect(await corpusFreshness({ listDocuments }, 'space', NOW)).toEqual({
    files: 1,
    oldest_added: null,
    newest_added: null,
    median_age_days: null,
    added_last_30_days: 0,
  });
});

test('a list that stops early does not loop forever', async () => {
  const listDocuments = vi.fn().mockResolvedValue(page([], 5));
  expect(await corpusFreshness({ listDocuments }, 'space', NOW)).toMatchObject({ files: 0 });
  expect(listDocuments).toHaveBeenCalledTimes(1);
});
