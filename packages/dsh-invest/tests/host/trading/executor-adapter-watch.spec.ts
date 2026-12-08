// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, test, vi } from 'vitest';
import type { ExecutorAccount, ExecutorAccountEvent } from 'dsh-invest-executor';
import { adaptTradingExecutor } from '../../../src/host/trading/executor-adapter.ts';
import type { TradingAccount } from '../../../src/shared/trading/index.ts';
import type { TradingExecutor } from '../../../src/host/trading/executors.ts';

const account: TradingAccount = {
  id: 'acc-1', label: 'Alpaca Paper', executorId: 'testnet:alpaca:stock', mode: 'testnet',
  defaultRiskRuleId: 'full-access', createdAt: 0, updatedAt: 0,
};
const executorAccount: ExecutorAccount = {
  accountId: 'acc-1', mode: 'testnet', venue: 'alpaca', accountRef: 'vault:alpaca-paper',
};

test('适配层把私有推送订阅桥接到 TradingExecutor.watch', () => {
  const accounts: TradingAccount[] = [];
  const callbacks: ((event: ExecutorAccountEvent) => void)[] = [];
  let stopped = 0;
  const trading: TradingExecutor = {
    id: 'testnet:alpaca:stock',
    modes: ['testnet'],
    venue: 'alpaca',
    marketType: 'stock',
    place: async () => ({ orderId: 'o-1' }),
    watch(accountValue, onEvent) {
      accounts.push(accountValue);
      callbacks.push(onEvent);
      return () => { stopped += 1; };
    },
  };
  const executor = adaptTradingExecutor({
    executorId: 'testnet:alpaca:stock', executorSessionId: 'es_1', pluginId: 'alpaca', kind: 'stock',
    mode: 'testnet', account: executorAccount, tradingAccount: account, trading, now: () => 1,
  });

  const received = vi.fn();
  expect(executor.watch).toBeTypeOf('function');
  const off = executor.watch!(received);
  expect(accounts).toEqual([account]);
  expect(callbacks).toHaveLength(1);
  callbacks[0]!({ kind: 'order', at: 5, clientOrderId: 'c1' });
  expect(received).toHaveBeenCalledWith({ kind: 'order', at: 5, clientOrderId: 'c1' });
  off();
  expect(stopped).toBe(1);
});

test('没有 watch 的 TradingExecutor 不暴露 watch', () => {
  const trading: TradingExecutor = {
    id: 'testnet:alpaca:stock',
    modes: ['testnet'],
    place: async () => ({ orderId: 'o-1' }),
  };
  const executor = adaptTradingExecutor({
    executorId: 'testnet:alpaca:stock', executorSessionId: 'es_1', pluginId: 'alpaca', kind: 'stock',
    mode: 'testnet', account: executorAccount, tradingAccount: account, trading, now: () => 1,
  });
  expect(executor.watch).toBeUndefined();
});
