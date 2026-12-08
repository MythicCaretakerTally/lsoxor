// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { executorIdOf } from '../../../src/shared/trading/executor-id.ts';

it('拼出 <mode>:<venue>:<marketType>，marketType 保留内部冒号', () => {
  expect(executorIdOf('paper', 'binance', 'spot')).toBe('paper:binance:spot');
  expect(executorIdOf('paper', 'binance', 'spot:1d')).toBe('paper:binance:spot:1d');
  expect(executorIdOf('testnet', 'ccxt.okx', 'linear-usdt')).toBe('testnet:ccxt.okx:linear-usdt');
});

it('venue 为空或含冒号时不构造读不回来的 id', () => {
  expect(() => executorIdOf('paper', '', 'spot')).toThrow();
  expect(() => executorIdOf('paper', 'binance', '')).toThrow();
  expect(() => executorIdOf('paper', 'a:b', 'spot')).toThrow();
});
