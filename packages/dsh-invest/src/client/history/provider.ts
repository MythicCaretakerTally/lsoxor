// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 把任意 `DataProvider` 包成「先读历史库、拉到的 bar 写回历史库」。
 *
 * 只在**初次历史读取**上做读穿透：`limit <= 2` 是实时轮询/补丁，必须打上游，
 * 否则图会停在缓存里。回补（带 `from`/`to`）、`loadProgressive` 与普通首屏
 * 都走缓存优先；缓存不满足时原样调用 provider，失败照常冒出去。
 *
 * 写回只收已收盘的 bar（形成中的那根每笔成交都变，落盘只会制造脏历史）。
 *
 * @module dsh-invest/client/history/provider
 */

import type { DataProvider, OHLCV } from '@luxalgo/vela';
import { barsHistory, isClosedBar, type BarsHistory } from './bars-store.ts';
import { cachedBarsFor } from './query.ts';
import { isCacheableTimeframe, type HistoryIdentity } from './types.ts';

/** 包装参数。 */
export interface WithHistoryOptions {
  /** 历史库；缺省页面单例。 */
  readonly store?: BarsHistory;
  /** 时钟；缺省 `Date.now`。 */
  readonly now?: () => number;
  /**
   * Vela ticker → 结构化身份。给了就用数据面同一份解析（控制器登记的市场事实、
   * venue 声明的市场表），不再由这一层另按全局词表猜一次。
   */
  readonly identityOf?: (ticker: string) => { readonly ticker: string; readonly market?: string } | undefined;
}

/** 这次读取是不是实时轮询（不能吃缓存）。 */
function isLivePatch(limit: number | undefined): boolean {
  return limit !== undefined && limit > 0 && limit <= 2;
}

/**
 * 给 provider 叠一层历史库。
 * @param venue - provider id（落键时小写）。
 * @param provider - 实际的数据源。
 * @param options - 存储与时钟（测试注入）。
 * @returns 同形状的 provider。
 */
export function withHistory(
  venue: string,
  provider: DataProvider,
  options: WithHistoryOptions = {},
): DataProvider {
  const store = (): BarsHistory => options.store ?? barsHistory();
  const now = options.now ?? Date.now;
  const identityOf = (ticker: string, timeframe: string, session?: string): HistoryIdentity => {
    // 没有数据面解析器（插件直连的 provider）时，ticker 就是它自己的写法，原样入键。
    const split = options.identityOf?.(ticker) ?? { ticker };
    return {
      venue,
      ...(split.market === undefined ? {} : { market: split.market }),
      ticker: split.ticker,
      timeframe,
      ...(session === undefined || session === '' ? {} : { session }),
    };
  };

  const remember = async (
    identity: HistoryIdentity,
    bars: readonly OHLCV[],
  ): Promise<void> => {
    if (bars.length === 0) return;
    await store().merge(identity, bars, {
      closedOnly: true,
      coveredFrom: bars[0]!.time,
    });
  };

  const wrapped = Object.create(provider) as DataProvider;
  wrapped.getBars = async (ticker, timeframe, range) => {
    const query = range ?? {};
    const identity = identityOf(ticker, timeframe, query.session);
    const cacheable = isCacheableTimeframe(timeframe) && !isLivePatch(query.limit);
    if (cacheable) {
      const cached = await cachedBarsFor(identity, query, { store: store(), now: now() });
      if (cached !== undefined) return cached;
    }
    const bars = await provider.getBars(ticker, timeframe, range);
    if (isCacheableTimeframe(timeframe)) await remember(identity, bars);
    return bars;
  };

  if (provider.getBarsProgressive !== undefined) {
    wrapped.getBarsProgressive = async (ticker, timeframe, range, onBatch, opts) => {
      const query = range ?? {};
      const identity = identityOf(ticker, timeframe, query.session);
      const cacheable = isCacheableTimeframe(timeframe);
      if (cacheable) {
        const cached = await cachedBarsFor(identity, query, { store: store(), now: now() });
        if (cached !== undefined) return cached;
      }
      let lastBatch: readonly OHLCV[] | undefined;
      const bars = await provider.getBarsProgressive!(ticker, timeframe, range, (batch) => {
        lastBatch = batch;
        if (cacheable) void store().merge(identity, batch, { closedOnly: true, coveredFrom: batch[0]?.time });
        onBatch(batch);
      }, opts);
      if (cacheable) {
        const final = bars.length > 0 ? bars : lastBatch ?? [];
        if (final.length > 0) await remember(identity, final);
      }
      return bars;
    };
  }

  return wrapped;
}

/** 方便调用方判断（与 store 的判据同一份）。 */
export { isClosedBar };
