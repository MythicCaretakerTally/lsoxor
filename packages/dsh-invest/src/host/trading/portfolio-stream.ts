// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 组合视图的宿主订阅：首帧读一次全量，之后由变更信号驱动重算。
 *
 * 上游是 `runtime.portfolioViews()`（成交重放 + 账户快照）。组合的结构（持仓、
 * 现金、已实现盈亏）只在成交与账户/策略写入时变；现价由 `quotes` 订阅单独推送，
 * 资产页把两者合起来，这里不做定时重读。
 *
 * @module dsh-invest/host/trading/portfolio-stream
 */

import type { PortfolioView } from '../../shared/trading/portfolio.ts';

/** 一次组合快照（与 HTTP `/trading/portfolios` 的响应同形）。 */
export interface PortfolioSnapshot {
  readonly portfolios: readonly PortfolioView[];
  readonly failures: readonly { readonly id: string; readonly message: string }[];
}

/** 构造参数。 */
export interface PortfolioStreamOptions {
  readonly read: () => Promise<PortfolioSnapshot>;
  /** 变更信号；缺席时只有首帧与手动刷新。 */
  readonly watchChanges?: (listener: () => void) => () => void;
  readonly emit: (frame: PortfolioSnapshot, meta: { readonly asOf: number }) => void;
  readonly status?: (state: 'live' | 'retrying' | 'down') => void;
  readonly error: (code: string, message: string) => void;
  readonly now?: () => number;
}

/** 订阅句柄。 */
export interface PortfolioSubscription {
  stop(): void;
  /** 立即重算一次（手动刷新）。 */
  refresh(): void;
  readonly mode: 'stream';
}

/** 只有成交会改变组合视图；订单状态与检查点不会。 */
export function changesPortfolios(eventType: string): boolean {
  return eventType === 'fill/fill';
}

/** 实盘栈的账户快照与对账同样改变账户视图，不能等下一笔成交。 */
export function changesLivePortfolios(eventType: string): boolean {
  return changesPortfolios(eventType) || eventType === 'book/snapshot' || eventType === 'reconcile/snapshot';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 造一条组合订阅。
 * @param options - 读面、变更信号与回调。
 * @returns 句柄；`stop()` 后不再发帧。
 */
export function createPortfolioSubscription(options: PortfolioStreamOptions): PortfolioSubscription {
  const now = options.now ?? Date.now;
  let stopped = false;
  let reading = false;
  /** 读的过程中又来了变更：落定后再跑一轮。 */
  let rerun = false;
  /** 读的过程中手动刷新：落定后立刻再读一次。 */
  let rerunImmediate = false;
  let reportedError = false;

  const run = async (): Promise<void> => {
    if (stopped) return;
    if (reading) return;
    reading = true;
    try {
      const snapshot = await options.read();
      if (stopped) return;
      reportedError = false;
      options.emit(snapshot, { asOf: now() });
    } catch (error) {
      if (stopped) return;
      if (!reportedError) {
        reportedError = true;
        options.error('upstream-error', messageOf(error));
      }
    } finally {
      reading = false;
      if (stopped) return;
      if (rerunImmediate) {
        rerunImmediate = false;
        rerun = false;
        void run();
        return;
      }
      if (rerun) {
        rerun = false;
        void run();
      }
    }
  };

  const changed = (): void => {
    if (stopped) return;
    if (reading) {
      rerun = true;
      return;
    }
    void run();
  };

  const unwatch = options.watchChanges?.(changed);
  void run();

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      unwatch?.();
    },
    refresh() {
      if (stopped) return;
      if (reading) {
        rerunImmediate = true;
        return;
      }
      void run();
    },
    mode: 'stream',
  };
}
