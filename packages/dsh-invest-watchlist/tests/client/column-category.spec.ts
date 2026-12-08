// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import type { WatchlistColumnContribution } from 'dsh-invest/client/service';
import { categoryOfColumn } from '../../src/client/column-category.ts';

const column = (contribution: Pick<WatchlistColumnContribution, 'category' | 'data'> & { id?: string }) => ({
  contribution: { id: 'x:y', title: 'x', width: 80, cell: () => null, ...contribution },
});

it('显式 category 优先于 data', () => {
  expect(categoryOfColumn(column({ category: 'trend', data: ['price'] }))).toBe('trend');
});

it('没有 category 时按 data 推断', () => {
  expect(categoryOfColumn(column({ data: ['open'] }))).toBe('price');
  expect(categoryOfColumn(column({ data: ['open', 'high', 'low'] }))).toBe('price');
  expect(categoryOfColumn(column({ data: ['amount'] }))).toBe('volume');
  expect(categoryOfColumn(column({ data: ['turnover'] }))).toBe('volume');
  expect(categoryOfColumn(column({ data: ['spark'] }))).toBe('trend');
});

it('两者都没有时落 other，不按 id 后缀猜', () => {
  expect(categoryOfColumn(column({ id: 'x:name' }))).toBe('other');
  expect(categoryOfColumn(column({ data: [] }))).toBe('other');
});
