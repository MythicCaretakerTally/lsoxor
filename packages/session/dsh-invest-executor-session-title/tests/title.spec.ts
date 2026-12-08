import { expect, it } from 'vitest';
import { DEFAULT_TITLE_STRATEGY, deriveExecutorSessionTitle, MAX_TITLE_LENGTH, TitleError } from '../src/title.ts';
import { headerWith, LIVE_HK, PAPER_PERP } from './helpers/header.ts';

it('marks a mixed session and keeps header order', () => {
  expect(deriveExecutorSessionTitle(headerWith([PAPER_PERP, LIVE_HK]), { strategyName: '多市场组合' }))
    .toBe('多市场组合 · binance/perp + longbridge/hk · mixed');
});

it('defaults to the fixed label and keeps non-ASCII unchanged', () => {
  expect(deriveExecutorSessionTitle(headerWith([PAPER_PERP])))
    .toBe(`${DEFAULT_TITLE_STRATEGY} · binance/perp · paper`);
});

it('deduplicates identical labels without reordering', () => {
  expect(deriveExecutorSessionTitle(headerWith([PAPER_PERP, { ...PAPER_PERP, executorId: 'live:longbridge:stock', accountId: 'a2' }]), { strategyName: '组合' }))
    .toBe('组合 · binance/perp · paper');
});

it('labels an all-live composition as live', () => {
  expect(deriveExecutorSessionTitle(headerWith([LIVE_HK]), { strategyName: '仅实盘' }))
    .toBe('仅实盘 · longbridge/hk · live');
});

it('truncates only the strategy segment to 80 characters', () => {
  const title = deriveExecutorSessionTitle(headerWith([PAPER_PERP, LIVE_HK]), { strategyName: '长'.repeat(100) });
  expect(title).toBe(`${'长'.repeat(40)}… · binance/perp + longbridge/hk · mixed`);
  expect(title.length).toBe(MAX_TITLE_LENGTH);
});

it('fails closed when the header has no executors', () => {
  expect(() => deriveExecutorSessionTitle(headerWith([]))).toThrow(TitleError);
});
