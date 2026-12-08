// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { executorIdentityOf, kindOfExecution, legacyFactoryOf } from '../../../src/host/trading/executor-host.ts';
import { kindOfExecutor } from '../../../src/host/trading/execution-kind.ts';
import type { ExecutorFactory, TradingExecutor } from '../../../src/host/trading/executors.ts';

const rules = [
  { pluginId: 'binance', marketType: 'linear-usdt', kind: 'perp' },
  { pluginId: 'binance', marketType: 'spot', kind: 'spot' },
  { pluginId: 'longbridge', marketType: 'stock', kind: 'hk' },
];

function legacyFactory(
  id: string,
  venue: string,
  mode: 'paper' | 'live' | 'testnet',
  marketType?: string,
): ExecutorFactory {
  const trading = { id, modes: [mode], place: async () => ({ orderId: 'o-1' }) } as TradingExecutor;
  return {
    id,
    venue,
    mode,
    ...(marketType === undefined ? {} : { marketType }),
    create: () => trading,
  };
}

it('没有显式市场时不从 id 猜 kind', () => {
  expect(kindOfExecution(legacyFactory('paper:tencent:stock:1d', 'tencent', 'paper'), rules)).toBe('tencent');
  expect(kindOfExecution(legacyFactory('paper:ccxt.hyperliquid:linear-usdc', 'ccxt.hyperliquid', 'paper'), rules))
    .toBe('ccxt.hyperliquid');
});

it('matches kinds by explicit plugin and market', () => {
  expect(kindOfExecution(legacyFactory('paper:binance:linear-usdt', 'binance', 'paper', 'linear-usdt'), rules)).toBe('perp');
  expect(kindOfExecution(legacyFactory('live:binance:spot', 'binance', 'live', 'spot'), rules)).toBe('spot');
  expect(kindOfExecution(legacyFactory('paper:mystery:thing', 'mystery', 'paper', 'thing'), rules)).toBe('thing');
});

it('picks the factory by explicit id first, then by plugin/kind/mode', () => {
  const paper = legacyFactory('paper:binance:linear-usdt', 'binance', 'paper', 'linear-usdt');
  const live = legacyFactory('live:binance:linear-usdt', 'binance', 'live', 'linear-usdt');
  const testnet = legacyFactory('testnet:binance:linear-usdt', 'binance', 'testnet', 'linear-usdt');
  expect(legacyFactoryOf([paper, live, testnet], rules, { pluginId: 'binance', kind: 'perp', mode: 'live' })?.id)
    .toBe('live:binance:linear-usdt');
  expect(legacyFactoryOf([paper, testnet], rules, { pluginId: 'binance', kind: 'perp', mode: 'testnet' })?.id)
    .toBe('testnet:binance:linear-usdt');
  expect(legacyFactoryOf([paper, testnet], rules, { pluginId: 'binance', kind: 'perp', mode: 'live' })).toBeUndefined();
});

it('工厂自带 marketType 时不再从 id 拆市场', () => {
  const factory: ExecutorFactory = {
    id: 'paper:binance:custom-shape',
    venue: 'binance',
    mode: 'paper',
    marketType: 'linear-usdt',
    create: () => ({ id: 'paper:binance:custom-shape' } as TradingExecutor),
  };
  expect(kindOfExecution(factory, rules)).toBe('perp');
});

it('kindOfExecutor 只看显式字段，市场段里的周期被忽略', () => {
  expect(kindOfExecutor({ marketType: 'inverse-btc', venue: 'binance' })).toBe('perp');
  expect(kindOfExecutor({ marketType: 'stock', venue: 'tencent' })).toBe('stock');
  expect(kindOfExecutor({ marketType: 'stock', venue: 'longbridge' })).toBe('hk');
});

it('executorIdentityOf 用注册表字段，注册不上就返回 undefined', () => {
  const registry = { get: (id: string) => (id === 'paper:binance:spot'
    ? { id, venue: 'binance', marketType: 'spot' } as TradingExecutor
    : undefined) };
  expect(executorIdentityOf(registry, 'paper:binance:spot')).toEqual({ venue: 'binance', kind: 'spot' });
  expect(executorIdentityOf(registry, 'live:mystery:thing')).toBeUndefined();
  expect(executorIdentityOf(registry, 'binance')).toBeUndefined();
});
