/**
 * 详情 K 线的 bars 读取：宿主 `/router/history` 或插件直连 provider。
 *
 * 从 `instrument-detail-chart` 抽出，因为新的详情实例与插件 tab 都要取 bars，
 * 而它们不该 import 一个 React 组件。provider 按 venue 缓存：切标的只换请求，
 * 不重建目录/能力缓存。
 *
 * @module dsh-invest/client/detail-bars
 */

import type { BarRange, DataProvider, OHLCV } from '@luxalgo/vela';
import { createHostProvider } from './chart/host-provider.ts';
import { clientChartProviderOf } from './chart/provider-registry.ts';
import { barsHistory } from './history/bars-store.ts';
import { cachedBarsFor } from './history/query.ts';

/** 图上一屏的根数；与 Vela 深度的缺省档一致。 */
export const DETAIL_BARS = 240;

/** 取 bars 的等待上限：上游挂住时也要落到可重试的说明，不能永远转圈。 */
export const BARS_TIMEOUT_MS = 20_000;

/**
 * 一个 venue 一个 provider 实例。
 *
 * 详情页每次切标的都重建图，但 provider 的目录/能力缓存没有必要跟着重建。
 */
const PROVIDERS = new Map<string, DataProvider>();

/**
 * 取某个 venue 的 bars provider。
 * @param venue - 数据源 id。
 * @returns provider；第一次调用时才创建并缓存。
 */
export function detailProviderOf(venue: string): DataProvider {
  const cached = PROVIDERS.get(venue);
  if (cached !== undefined) return cached;
  const direct = clientChartProviderOf(venue)?.create;
  const provider = direct === undefined
    ? createHostProvider(venue, undefined, { router: true })
    : direct() as DataProvider;
  PROVIDERS.set(venue, provider);
  return provider;
}

/** 详情 bars 的结构化入参；调用方手里本来就有这三段。 */
export interface DetailBarsQuery {
  readonly venue: string;
  readonly ticker: string;
  /** 规范市场键；缺省时 ticker 自带前缀（旧文档）。 */
  readonly market?: string;
}

/**
 * 默认取 bars。
 *
 * `market` 到 Vela 的 ticker 只在这里编码一次（`linear-usdt:BTC/USDT:USDT`），
 * 不再让每个调用方自己拼 `venue:ticker` 再让下层拆回来。
 * @param query - venue/ticker/市场键。
 * @param timeframe - Vela 周期。
 * @param range - Vela 的区间；缺省取一屏。
 * @returns 升序 bars；缺 venue/ticker 时抛错（由调用方落成可重试的说明）。
 */
export async function loadDetailBars(
  query: DetailBarsQuery,
  timeframe: string,
  range: BarRange = { limit: DETAIL_BARS },
  options: { readonly fresh?: boolean } = {},
): Promise<readonly OHLCV[]> {
  const venue = query.venue.trim();
  const rawTicker = query.ticker.trim();
  if (venue === '' || rawTicker === '') throw new Error(`无法解析标的:${venue}:${rawTicker}`);
  const identity = {
    venue,
    ...(query.market === undefined ? {} : { market: query.market }),
    ticker: rawTicker,
    timeframe,
    ...(range.session === undefined ? {} : { session: range.session }),
  };
  if (options.fresh !== true) {
    const cached = await cachedBarsFor(identity, range, { store: barsHistory() });
    if (cached !== undefined) return cached;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => { reject(new Error('K 线读取超时。')); }, BARS_TIMEOUT_MS);
  });
  try {
    const provider = detailProviderOf(venue);
    /*
     * 市场轴走 provider 的结构化事实端口，不再编码进 ticker。直连插件没有这个
     * 端口时，它自己的 getBars 就用裸 ticker；宿主 provider 靠 facts 认市场。
     */
    (provider as DataProvider & { noteSymbolFacts?: (ticker: string, facts: { ticker: string; market?: string }) => void })
      .noteSymbolFacts?.(
        rawTicker,
        query.market === undefined ? { ticker: rawTicker } : { ticker: rawTicker, market: query.market },
      );
    const bars = await Promise.race([
      provider.getBars(rawTicker, timeframe, range),
      timeout,
    ]);
    if (bars.length > 0) {
      await barsHistory().merge(identity, bars, { closedOnly: true, coveredFrom: bars[0]?.time });
    }
    return bars;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
