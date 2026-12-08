// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import type { ExecutorAccountEvent, TradingAccount } from 'dsh-invest';
import {
  createLongbridgeExecutor,
  type LongbridgeOrderPush,
  type LongbridgeWatchContext,
} from '../src/host/executor.ts';
import { NOOP_THROTTLE } from '../src/host/throttle.ts';

const NOW = Date.parse('2024-01-02T14:35:00Z');
const ACCOUNT: TradingAccount = {
  id: 'acct-1', label: '长桥实盘', executorId: 'longbridge', mode: 'live',
  defaultRiskRuleId: 'human-approval', createdAt: 0, updatedAt: 0,
};

interface FakeContext extends LongbridgeWatchContext {
  readonly topics: number[][];
  emit(event: LongbridgeOrderPush, error?: Error | null): void;
}

function fakeContext(): FakeContext {
  let callback: ((error: Error | null, event: LongbridgeOrderPush) => void) | undefined;
  const topics: number[][] = [];
  return {
    topics,
    unsubscribe: vi.fn(async (_topics: readonly number[]): Promise<void> => undefined),
    close: vi.fn((): void => undefined),
    setOnOrderChanged(next) { callback = next; },
    async subscribe(value) { topics.push([...value]); },
    emit(event, error = null) { callback?.(error, event); },
  };
}

function executorWith(context: LongbridgeWatchContext, account: TradingAccount = ACCOUNT) {
  const executor = createLongbridgeExecutor({
    fetch: async () => ({ status: 500, text: async () => '' }),
    env: {},
    now: () => NOW,
    baseUrl: 'https://openapi.test',
    throttle: NOOP_THROTTLE,
    credentials: {
      async read() { return { appKey: 'ap_key', appSecret: 'secret', accessToken: 'ap_token' }; },
      async write() {},
      async remove() {},
    },
    watchContextOf: async () => context,
  });
  return { executor, account };
}

async function until(ready: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (ready()) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  }
  throw new Error('timed out waiting for the watch subscription');
}

describe('Longbridge 私有推送 watch', () => {
  it('订阅 TopicType.Private(0)，订单推送折成带本地 clientOrderId 的粗粒度事件', async () => {
    const context = fakeContext();
    const { executor, account } = executorWith(context);
    const events: ExecutorAccountEvent[] = [];
    const stop = executor.watch!(account, (event) => { events.push(event); });
    await until(() => context.topics.length === 1);
    expect(context.topics[0]).toEqual([0]);

    const at = new Date(NOW);
    context.emit({ orderId: '42', remark: 'dsh-invest:co-1', updatedAt: at });
    context.emit({ orderId: '43', remark: 'foreign-remark', updatedAt: at });
    context.emit({ orderId: '44', remark: 'dsh-invest:co-2', updatedAt: at }, new Error('decode'));
    expect(events).toEqual([
      { kind: 'order', at: NOW, clientOrderId: 'co-1' },
      { kind: 'order', at: NOW },
    ]);

    stop();
    expect(context.unsubscribe).toHaveBeenCalledWith([0]);
    expect(context.close).toHaveBeenCalledTimes(1);
  });

  it('没有凭据时不建推送连接', async () => {
    const context = fakeContext();
    const contextOf = vi.fn(async () => context);
    const executor = createLongbridgeExecutor({
      fetch: async () => ({ status: 500, text: async () => '' }),
      env: {},
      now: () => NOW,
      baseUrl: 'https://openapi.test',
      throttle: NOOP_THROTTLE,
      watchContextOf: contextOf,
    });
    const stop = executor.watch!(ACCOUNT, () => undefined);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    expect(contextOf).not.toHaveBeenCalled();
    expect(context.topics).toHaveLength(0);
    stop();
  });

  it('退订之后不再转发推送', async () => {
    const context = fakeContext();
    const { executor, account } = executorWith(context);
    const events: ExecutorAccountEvent[] = [];
    const stop = executor.watch!(account, (event) => { events.push(event); });
    await until(() => context.topics.length === 1);
    stop();
    context.emit({ remark: 'dsh-invest:co-1', updatedAt: new Date(NOW) });
    expect(events).toEqual([]);
  });
});
