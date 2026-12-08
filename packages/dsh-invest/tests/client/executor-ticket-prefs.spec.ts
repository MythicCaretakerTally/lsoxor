// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { beforeEach, expect, it } from 'vitest';
import { readTicketInstrument, rememberTicketInstrument } from '../../src/client/executor-ticket-prefs.ts';

beforeEach(() => {
  globalThis.localStorage?.clear();
});

it('按 agent session 分开记住标的', () => {
  rememberTicketInstrument('session-a', '/ws', 'es_1', 'paper:binance:linear-usdt', { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' });
  rememberTicketInstrument('session-b', '/ws', 'es_1', 'paper:binance:linear-usdt', { venue: 'binance', market: 'linear-usdt', ticker: 'ETH/USDT:USDT' });

  expect(readTicketInstrument('session-a', '/ws', 'es_1', 'paper:binance:linear-usdt')).toEqual({ venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT:USDT' });
  expect(readTicketInstrument('session-b', '/ws', 'es_1', 'paper:binance:linear-usdt')).toEqual({ venue: 'binance', market: 'linear-usdt', ticker: 'ETH/USDT:USDT' });
  expect(readTicketInstrument('session-c', '/ws', 'es_1', 'paper:binance:linear-usdt')).toBeUndefined();
});

it('同一 agent session 里按执行器分开，互不覆盖', () => {
  rememberTicketInstrument('session-a', '/ws', 'es_1', 'paper:binance:spot', { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' });
  rememberTicketInstrument('session-a', '/ws', 'es_1', 'paper:binance:linear-usdt', { venue: 'binance', market: 'linear-usdt', ticker: 'ETH/USDT:USDT' });

  expect(readTicketInstrument('session-a', '/ws', 'es_1', 'paper:binance:spot')).toEqual({ venue: 'binance', market: 'spot', ticker: 'BTC/USDT' });
  expect(readTicketInstrument('session-a', '/ws', 'es_1', 'paper:binance:linear-usdt')).toEqual({ venue: 'binance', market: 'linear-usdt', ticker: 'ETH/USDT:USDT' });
});

it('工作区进键：同名执行会话不串', () => {
  rememberTicketInstrument('session-a', '/ws-a', 'es_1', 'paper:binance:spot', { venue: 'binance', market: 'spot', ticker: 'BTC/USDT' });
  expect(readTicketInstrument('session-a', '/ws-b', 'es_1', 'paper:binance:spot')).toBeUndefined();
});

it('坏数据当作没记过', () => {
  const key = 'dsh-invest:executor-ticket-instrument:session-bad\u0000/ws\u0000es_1\u0000paper:binance:spot';
  globalThis.localStorage.setItem(key, '{"venue":"","ticker":"BTC/USDT"}');
  expect(readTicketInstrument('session-bad', '/ws', 'es_1', 'paper:binance:spot')).toBeUndefined();
});
