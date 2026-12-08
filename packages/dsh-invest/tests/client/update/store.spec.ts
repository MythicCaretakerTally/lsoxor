// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 更新 store:惰性检查、pending/receipt 的回放、以及「更新会把自己拆掉」之后的收场。
 *
 * 这里不碰真 localStorage / 真 remote:request、install、storage、events 都是注入面,
 * 测的是状态机本身。
 * @module tests/client/update/store
 */

import { describe, expect, it, vi } from 'vitest';
import { createInvestUpdateStore, PENDING_TIMEOUT_MS } from '../../../src/client/update/store.ts';
import type { UpdateStoragePort } from '../../../src/client/update/storage.ts';
import type { InvestUpdatePending, InvestUpdateReceipt } from '../../../src/client/update/types.ts';
import type { InvestUpdateSnapshot } from '../../../src/shared/update.ts';

/** 内存版本地持有。 */
function memoryStorage(seed: {
  readonly pending?: InvestUpdatePending;
  readonly receipt?: InvestUpdateReceipt;
} = {}): UpdateStoragePort & { pending?: InvestUpdatePending; receipt?: InvestUpdateReceipt } {
  const store: UpdateStoragePort & { pending?: InvestUpdatePending; receipt?: InvestUpdateReceipt } = {
    ...(seed.pending === undefined ? {} : { pending: seed.pending }),
    ...(seed.receipt === undefined ? {} : { receipt: seed.receipt }),
    readPending() { return store.pending; },
    writePending(value) { store.pending = value; },
    clearPending() { store.pending = undefined; },
    readReceipt() { return store.receipt; },
    writeReceipt(value) { store.receipt = value; },
    clearReceipt() { store.receipt = undefined; },
  };
  return store;
}

/** 一份检查结论。 */
function snapshot(check: InvestUpdateSnapshot['check'], checkedAt = 1): InvestUpdateSnapshot {
  return { check, channel: 'latest', checkedAt, cached: false };
}

const AVAILABLE = snapshot({
  state: 'available',
  bundle: { name: 'dsh-invest-workbench', installed: '0.2.0' },
  latest: '0.2.1',
});

const PENDING: InvestUpdatePending = { bundle: 'dsh-invest-workbench', from: '0.2.0', to: '0.2.1', at: 1_000 };

/** 事件目标替身(CustomEvent 由 jsdom 提供)。 */
function eventsTarget(): EventTarget {
  return new EventTarget();
}

describe('createInvestUpdateStore', () => {
  it('第一次订阅才去问 host;没变时快照引用稳定', async () => {
    const request = vi.fn(async () => AVAILABLE);
    const store = createInvestUpdateStore({
      request,
      install: async () => ({ kind: 'applied' }),
      storage: memoryStorage(),
      events: eventsTarget(),
      now: () => 1,
    });
    expect(request).not.toHaveBeenCalled();
    const seen: unknown[] = [];
    const unsubscribe = store.subscribe(() => { seen.push(store.getSnapshot()); });
    await vi.waitFor(() => { expect(request).toHaveBeenCalledTimes(1); });
    await vi.waitFor(() => { expect(store.getSnapshot().phase).toBe('available'); });
    const first = store.getSnapshot();
    expect(store.getSnapshot()).toBe(first);
    unsubscribe();
    store.dispose();
  });

  it('自动检查延迟到首屏之后:订阅不当场问,到点才问一次', async () => {
    vi.useFakeTimers();
    try {
      const request = vi.fn(async () => AVAILABLE);
      const store = createInvestUpdateStore({
        request,
        install: async () => ({ kind: 'applied' }),
        storage: memoryStorage(),
        events: eventsTarget(),
        autoCheckDelayMs: 10_000,
      });
      store.subscribe(() => {});
      expect(request).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(9_999);
      expect(request).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(request).toHaveBeenCalledTimes(1);
      store.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('到点前手动查过,到点不再重复问', async () => {
    vi.useFakeTimers();
    try {
      const request = vi.fn(async () => AVAILABLE);
      const store = createInvestUpdateStore({
        request,
        install: async () => ({ kind: 'applied' }),
        storage: memoryStorage(),
        events: eventsTarget(),
        autoCheckDelayMs: 10_000,
      });
      store.subscribe(() => {});
      await store.check({ force: true });
      expect(request).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(request).toHaveBeenCalledTimes(1);
      store.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('dispose 取消还没到点的自动检查', async () => {
    vi.useFakeTimers();
    try {
      const request = vi.fn(async () => AVAILABLE);
      const store = createInvestUpdateStore({
        request,
        install: async () => ({ kind: 'applied' }),
        storage: memoryStorage(),
        events: eventsTarget(),
        autoCheckDelayMs: 10_000,
      });
      store.subscribe(() => {});
      store.dispose();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(request).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('检查失败 → phase error,按钮据此不画', async () => {
    const store = createInvestUpdateStore({
      request: async () => { throw new Error('offline'); },
      install: async () => ({ kind: 'applied' }),
      storage: memoryStorage(),
      events: eventsTarget(),
    });
    store.subscribe(() => {});
    await vi.waitFor(() => { expect(store.getSnapshot().phase).toBe('error'); });
    expect(store.getSnapshot().failure).toContain('offline');
    store.dispose();
  });

  it('start:先落 pending 再安装;成功后写 receipt 并广播', async () => {
    const storage = memoryStorage();
    const events = eventsTarget();
    const request = vi.fn(async () => AVAILABLE);
    const install = vi.fn(async ({ onStep }: { onStep: (step: 'installing') => void }) => {
      onStep('installing');
      return { kind: 'applied' as const };
    });
    const store = createInvestUpdateStore({ request, install, storage, events, now: () => 1_000 });
    store.subscribe(() => {});
    await vi.waitFor(() => { expect(store.getSnapshot().phase).toBe('available'); });
    // 另一个实例(重挂后的新代码)应当通过 window 事件立刻看到同一条结果。
    const listener = vi.fn();
    const other = createInvestUpdateStore({
      request: async () => AVAILABLE,
      install: async () => ({ kind: 'applied' }),
      storage,
      events,
      now: () => 1_000,
    });
    other.subscribe(listener);
    await vi.waitFor(() => { expect(other.getSnapshot().phase).toBe('available'); });

    const started = store.start();
    await vi.waitFor(() => { expect(store.getSnapshot().pending).toMatchObject({ to: '0.2.1' }); });
    expect(install).toHaveBeenCalledWith(expect.objectContaining({ name: 'dsh-invest-workbench', version: '0.2.1' }));
    await started;
    expect(store.getSnapshot().phase).toBe('idle');
    expect(store.getSnapshot().receipt).toMatchObject({ outcome: 'applied', to: '0.2.1' });
    expect(storage.pending).toBeUndefined();
    expect(storage.receipt).toMatchObject({ outcome: 'applied' });
    await vi.waitFor(() => { expect(other.getSnapshot().receipt).toMatchObject({ outcome: 'applied' }); });
    store.dispose();
    other.dispose();
  });

  it('安装失败被回滚 → failed + restored,按钮进入重试态', async () => {
    const store = createInvestUpdateStore({
      request: async () => AVAILABLE,
      install: async () => ({ kind: 'failed', message: 'registry reset', restored: true }),
      storage: memoryStorage(),
      events: eventsTarget(),
      now: () => 1_000,
    });
    store.subscribe(() => {});
    await vi.waitFor(() => { expect(store.getSnapshot().phase).toBe('available'); });
    await store.start();
    expect(store.getSnapshot()).toMatchObject({
      phase: 'failed',
      failure: 'registry reset',
      receipt: { outcome: 'failed', restored: true },
    });
    store.dispose();
  });

  it('无 HMR(restart-required)→ 按钮停在重启态,receipt 留在会话里', async () => {
    const storage = memoryStorage();
    const store = createInvestUpdateStore({
      request: async () => AVAILABLE,
      install: async () => ({ kind: 'restart-required' }),
      storage,
      events: eventsTarget(),
      now: () => 1_000,
    });
    store.subscribe(() => {});
    await vi.waitFor(() => { expect(store.getSnapshot().phase).toBe('available'); });
    await store.start();
    expect(store.getSnapshot().phase).toBe('restart-required');
    expect(storage.receipt).toMatchObject({ outcome: 'restart-required', to: '0.2.1' });
    store.dispose();
  });

  it('页面重载丢了 promise:pending + 已装版本 == 目标 → 成功', async () => {
    const storage = memoryStorage({ pending: PENDING });
    const store = createInvestUpdateStore({
      request: async () => snapshot({ state: 'up-to-date', bundle: { name: 'dsh-invest-workbench', installed: '0.2.1' } }),
      install: async () => ({ kind: 'applied' }),
      storage,
      events: eventsTarget(),
      now: () => 2_000,
    });
    store.subscribe(() => {});
    await vi.waitFor(() => { expect(store.getSnapshot().receipt).toMatchObject({ outcome: 'applied' }); });
    expect(storage.pending).toBeUndefined();
    store.dispose();
  });

  it('pending + 仍是旧版本 → 失败(说明没有生效)', async () => {
    const storage = memoryStorage({ pending: PENDING });
    const store = createInvestUpdateStore({
      request: async () => snapshot({ state: 'available', bundle: { name: 'dsh-invest-workbench', installed: '0.2.0' }, latest: '0.2.1' }),
      install: async () => ({ kind: 'applied' }),
      storage,
      events: eventsTarget(),
      now: () => 2_000,
    });
    store.subscribe(() => {});
    await vi.waitFor(() => { expect(store.getSnapshot().receipt).toMatchObject({ outcome: 'failed' }); });
    expect(store.getSnapshot().failure).toContain('0.2.0');
    store.dispose();
  });

  it('pending 太久又无法确认 → 收场为失败,不永远停在更新中', async () => {
    const storage = memoryStorage({ pending: PENDING });
    const store = createInvestUpdateStore({
      request: async () => snapshot({ state: 'unavailable', reason: 'host' }),
      install: async () => ({ kind: 'applied' }),
      storage,
      events: eventsTarget(),
      now: () => PENDING.at + PENDING_TIMEOUT_MS + 1,
    });
    store.subscribe(() => {});
    await vi.waitFor(() => { expect(store.getSnapshot().phase).toBe('failed'); });
    expect(store.getSnapshot().failure).toContain('无法确认');
    store.dispose();
  });

  it('挂载时读到 applied receipt:显示一次并清掉;restart 的留着', async () => {
    const applied = memoryStorage({ receipt: { ...PENDING, outcome: 'applied' } });
    const first = createInvestUpdateStore({
      request: async () => snapshot({ state: 'up-to-date', bundle: { name: 'b', installed: '0.2.1' } }),
      install: async () => ({ kind: 'applied' }),
      storage: applied,
      events: eventsTarget(),
    });
    first.subscribe(() => {});
    expect(first.getSnapshot().receipt).toMatchObject({ outcome: 'applied' });
    expect(applied.receipt).toBeUndefined();

    const restart = memoryStorage({ receipt: { ...PENDING, outcome: 'restart-required' } });
    const second = createInvestUpdateStore({
      request: async () => snapshot({ state: 'up-to-date', bundle: { name: 'b', installed: '0.2.1' } }),
      install: async () => ({ kind: 'applied' }),
      storage: restart,
      events: eventsTarget(),
    });
    second.subscribe(() => {});
    expect(second.getSnapshot().phase).toBe('restart-required');
    expect(restart.receipt).toBeDefined();
    first.dispose();
    second.dispose();
  });

  it('dismiss 清掉提示;失败态回到 idle', async () => {
    const storage = memoryStorage({ receipt: { ...PENDING, outcome: 'failed' } });
    const store = createInvestUpdateStore({
      request: async () => snapshot({ state: 'up-to-date', bundle: { name: 'b', installed: '0.2.0' } }),
      install: async () => ({ kind: 'applied' }),
      storage,
      events: eventsTarget(),
    });
    store.subscribe(() => {});
    expect(store.getSnapshot().phase).toBe('failed');
    store.dismiss();
    expect(store.getSnapshot().receipt).toBeUndefined();
    expect(store.getSnapshot().phase).toBe('idle');
    expect(storage.receipt).toBeUndefined();
    store.dispose();
  });

  it('只读 peer:allowed=false,检查照常但不给装', async () => {
    const store = createInvestUpdateStore({
      request: async () => AVAILABLE,
      install: async () => ({ kind: 'applied' }),
      storage: memoryStorage(),
      events: eventsTarget(),
    });
    store.setAllowed(false);
    store.subscribe(() => {});
    await vi.waitFor(() => { expect(store.getSnapshot().phase).toBe('available'); });
    expect(store.getSnapshot().allowed).toBe(false);
    store.dispose();
  });

  it('切换通道:先落盘,再强制重查一次', async () => {
    const calls: { force: boolean }[] = [];
    let channel: 'latest' | 'next' = 'latest';
    let notify: (() => void) | undefined;
    const request = vi.fn(async (force: boolean) => {
      calls.push({ force });
      return { ...AVAILABLE, channel };
    });
    const store = createInvestUpdateStore({
      request,
      install: async () => ({ kind: 'applied' }),
      storage: memoryStorage(),
      events: eventsTarget(),
      channel: {
        read: () => channel,
        writable: () => true,
        write: async (next) => {
          channel = next;
          notify?.();
        },
        subscribe: (listener) => {
          notify = listener;
          return () => { notify = undefined; };
        },
      },
    });
    store.subscribe(() => {});
    await vi.waitFor(() => { expect(request).toHaveBeenCalledTimes(1); });
    await store.setChannel('next');
    expect(store.getSnapshot().channel).toBe('next');
    expect(store.getSnapshot().channelSwitching).toBe(false);
    expect(request).toHaveBeenCalledTimes(2);
    expect(calls[1]).toEqual({ force: true });
    store.dispose();
  });

  it('通道先落进界面,再画「正在检查」', async () => {
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let channel: 'latest' | 'next' = 'latest';
    const request = vi.fn(async (force: boolean) => {
      if (force) await gate;
      return { ...AVAILABLE, channel };
    });
    const store = createInvestUpdateStore({
      request,
      install: async () => ({ kind: 'applied' }),
      storage: memoryStorage(),
      events: eventsTarget(),
      channel: {
        read: () => channel,
        writable: () => true,
        write: async (next) => { channel = next; },
      },
    });
    store.subscribe(() => {});
    await vi.waitFor(() => { expect(request).toHaveBeenCalledTimes(1); });
    const switching = store.setChannel('next');
    // 重查还挂在网络上,但通道标签必须已经换了 —— 否则用户会以为切换没成功。
    await vi.waitFor(() => { expect(store.getSnapshot().channel).toBe('next'); });
    expect(store.getSnapshot().channelSwitching).toBe(false);
    release?.();
    await switching;
    store.dispose();
  });

  it('切换通道落盘失败:保留旧通道并给出说明', async () => {
    const store = createInvestUpdateStore({
      request: async () => AVAILABLE,
      install: async () => ({ kind: 'applied' }),
      storage: memoryStorage(),
      events: eventsTarget(),
      channel: {
        read: () => 'latest',
        writable: () => true,
        write: async () => { throw new Error('read only'); },
      },
    });
    store.subscribe(() => {});
    await vi.waitFor(() => { expect(store.getSnapshot().phase).toBe('available'); });
    await store.setChannel('next');
    expect(store.getSnapshot().channel).toBe('latest');
    expect(store.getSnapshot().channelFailure).toContain('read only');
    expect(store.getSnapshot().channelSwitching).toBe(false);
    store.dispose();
  });

  it('宿主没给设置面:通道不可写,切换直接说明', async () => {
    const store = createInvestUpdateStore({
      request: async () => AVAILABLE,
      install: async () => ({ kind: 'applied' }),
      storage: memoryStorage(),
      events: eventsTarget(),
      channel: { read: () => 'latest', writable: () => false, write: async () => {} },
    });
    store.subscribe(() => {});
    await store.setChannel('next');
    expect(store.getSnapshot().channel).toBe('latest');
    expect(store.getSnapshot().channelFailure).toBeTruthy();
    store.dispose();
  });

  it('手动检查把 force 传下去', async () => {
    const request = vi.fn(async () => AVAILABLE);
    const store = createInvestUpdateStore({
      request,
      install: async () => ({ kind: 'applied' }),
      storage: memoryStorage(),
      events: eventsTarget(),
    });
    store.subscribe(() => {});
    await vi.waitFor(() => { expect(request).toHaveBeenCalledTimes(1); });
    await store.check({ force: true });
    expect(request).toHaveBeenLastCalledWith(true);
    store.dispose();
  });
});
