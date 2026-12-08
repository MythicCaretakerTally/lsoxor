// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 组合订阅：首帧立即、变更触发重算、手动刷新绕过节流。
 * @module tests/host/trading/portfolio-stream
 */

import { describe, expect, test } from 'vitest';
import { changesLivePortfolios, changesPortfolios, createPortfolioSubscription } from '../../../src/host/trading/portfolio-stream.ts';
import type { PortfolioView } from '../../../src/shared/trading/portfolio.ts';

const SNAPSHOT = { portfolios: [] as readonly PortfolioView[], failures: [] as readonly { id: string; message: string }[] };

interface Harness {
  readonly emit: Array<{ asOf: number }>;
  readonly errors: string[];
  changed(): void;
  readonly reads: number;
  refresh(): void;
  stop(): void;
}

function harness(read: () => Promise<typeof SNAPSHOT> = async () => SNAPSHOT): Harness {
  let changed: () => void = () => {};
  let reads = 0;
  const emitted: Array<{ asOf: number }> = [];
  const errors: string[] = [];
  const subscription = createPortfolioSubscription({
    read: () => { reads += 1; return read(); },
    watchChanges: (listener) => { changed = listener; return () => { changed = () => {}; }; },
    emit: (_frame, meta) => { emitted.push(meta); },
    error: (code) => { errors.push(code); },
    now: () => 1_000,
  });
  return {
    emit: emitted,
    errors,
    changed: () => { changed(); },
    get reads() { return reads; },
    refresh: () => { subscription.refresh(); },
    stop: () => { subscription.stop(); },
  };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('首帧与变更', () => {
  test('订阅即读一次并立刻发帧', async () => {
    const h = harness();
    await flush();
    expect(h.reads).toBe(1);
    expect(h.emit).toHaveLength(1);
  });

  test('变更信号触发重算', async () => {
    const h = harness();
    await flush();
    h.changed();
    await flush();
    expect(h.reads).toBe(2);
    expect(h.emit).toHaveLength(2);
  });

  test('读的过程中多次变更合并成一次尾随重算', async () => {
    let release: (() => void) | undefined;
    const h = harness(async () => {
      if (release === undefined) {
        await new Promise<void>((resolve) => { release = resolve; });
      }
      return SNAPSHOT;
    });
    await flush();
    expect(h.reads).toBe(1);
    h.changed();
    h.changed();
    release?.();
    await flush();
    expect(h.reads).toBe(2);
    expect(h.emit).toHaveLength(2);
  });

  test('手动刷新在读的过程中,落定后立刻再读一次', async () => {
    let release: (() => void) | undefined;
    let gate = true;
    const h = harness(async () => {
      if (gate) {
        gate = false;
        await new Promise<void>((resolve) => { release = resolve; });
      }
      return SNAPSHOT;
    });
    await flush();
    expect(h.reads).toBe(1);
    h.refresh();
    release?.();
    await flush();
    expect(h.reads).toBe(2);
    expect(h.emit).toHaveLength(2);
  });
});

describe('失败与停止', () => {
  test('读失败只报一次可重试错误；下一次变更成功恢复', async () => {
    let fail = true;
    const h = harness(async () => {
      if (fail) throw new Error('upstream down');
      return SNAPSHOT;
    });
    await flush();
    expect(h.errors).toEqual(['upstream-error']);
    expect(h.emit).toHaveLength(0);
    fail = false;
    h.changed();
    await flush();
    expect(h.emit).toHaveLength(1);
    expect(h.errors).toEqual(['upstream-error']);
  });

  test('stop 之后变更与刷新都不再读', async () => {
    const h = harness();
    await flush();
    h.stop();
    h.changed();
    h.refresh();
    await flush();
    expect(h.reads).toBe(1);
  });
});

describe('变更判定', () => {
  test('成交与实盘账户快照会改变组合视图', () => {
    expect(changesPortfolios('fill/fill')).toBe(true);
    expect(changesPortfolios('order/filled')).toBe(false);
    expect(changesPortfolios('checkpoint/created')).toBe(false);
    expect(changesLivePortfolios('book/snapshot')).toBe(true);
    expect(changesLivePortfolios('reconcile/snapshot')).toBe(true);
    expect(changesLivePortfolios('fill/fill')).toBe(true);
    expect(changesLivePortfolios('order/filled')).toBe(false);
    expect(changesLivePortfolios('checkpoint/created')).toBe(false);
  });
});
