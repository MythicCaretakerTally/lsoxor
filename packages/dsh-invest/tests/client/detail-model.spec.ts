// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { detailIdentityOf } from '../../src/client/detail-model.ts';

it('target 的身份只读结构字段', () => {
  expect(detailIdentityOf({
    venue: 'binance',
    ticker: 'BTC/USDT:USDT',
  })).toEqual({ venue: 'binance', ticker: 'BTC/USDT:USDT' });
});
