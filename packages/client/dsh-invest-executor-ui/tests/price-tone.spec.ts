// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { pnlColorOf, PRICE_DOWN_COLOR, PRICE_UP_COLOR } from '../src/index.ts';

it('盈亏色读宿主的涨跌配色变量,缺席时退回红涨绿跌', () => {
  expect(PRICE_UP_COLOR).toContain('var(--dsh-invest-up,');
  expect(PRICE_DOWN_COLOR).toContain('var(--dsh-invest-down,');
  expect(pnlColorOf(1)).toBe(PRICE_UP_COLOR);
  expect(pnlColorOf(-1)).toBe(PRICE_DOWN_COLOR);
  expect(pnlColorOf(0)).toBeUndefined();
  expect(pnlColorOf(Number.NaN)).toBeUndefined();
});
