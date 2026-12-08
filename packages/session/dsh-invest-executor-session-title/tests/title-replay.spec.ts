// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { latestTitle, planTitleWrite } from '../src/title.ts';
import { ev, headerWith, PAPER_PERP } from './helpers/header.ts';

const HEADER = headerWith([PAPER_PERP]);

it('reopens at the latest title and skips an identical derived one', () => {
  const events = [ev(1, 'title/title', { title: '手动标题' })];
  expect(latestTitle(events)?.title).toBe('手动标题');
  expect(planTitleWrite(HEADER, { strategyName: '新组合' }, events)).toMatchObject({ data: { title: '新组合 · binance/perp · paper' } });
  expect(latestTitle([...events, ev(2, 'title/title', { title: '更新' })])?.title).toBe('更新');
});

it('appends an automatic title when none exists', () => {
  expect(planTitleWrite(HEADER, { strategyName: '组合' }, [])).toEqual({
    v: 2,
    type: 'title/title',
    data: { title: '组合 · binance/perp · paper' },
  });
});

it('does not append when the derived title equals the latest one', () => {
  const events = [ev(1, 'title/title', { title: '组合 · binance/perp · paper' })];
  expect(planTitleWrite(HEADER, { strategyName: '组合' }, events)).toBeUndefined();
});
