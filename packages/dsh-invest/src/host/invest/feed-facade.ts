// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 旧 `/data/:venue/*` → Router 的 unary 门面。
 *
 * 路径、查询串与**顶层**响应形状（`bars` / `asOf` / `stale`）都不变；变的是
 * 选源、错误码与数据来源：以前直接问 `HostFeed`，现在 `bars` 经
 * `InvestRouter.history`，`symbols` / `tickers` / `symbolInfo` / `calendar` 经
 * Router 的同名读方法（同一份 feed、同一份缓存，但多了身份解析与数据面码表）。
 *
 * 门面同时写一份 `{ ok, data: { venue, bars }, asOf, truncated? }` 信封：这是新的
 * 消费面，而旧客户端仍读顶层字段 —— 两条形状并存一个版本周期，好过让已装页面在
 * 升级宿主时静默断图。
 *
 * 为什么是 `history` 而不是 `query`：`query` 的契约是「空区间 = not-covered、
 * 带 source/gaps」，那是 `/router/query` 的消费面。`/data` 是图表与回测在用的旧
 * 读取路径，不消费 source/gaps，也不该把「这段时间没有 bar」从 200 改成 404。
 * 两条路径的**参数校验与截断标记**仍然共用（`history` 内部复用 query 的判据）。
 *
 * 只接管 Router 认识的周期（契约层的 13 档）。`tick` / `1q` / `1y` 这类旧写法
 * 在契约层没有对应档位，原样回落到 `feed.bars` —— 它们不是 Router 的查询。
 *
 * @module dsh-invest/host/invest/feed-facade
 */

import {
  FeedError,
  type FeedQuery,
  type FeedResult,
  type FeedSymbolsResult,
  type FeedTickersResult,
  type HostFeed,
  type VenueSymbol,
} from '../feed/index.ts';
import { timeframeOfVela } from '../../shared/invest/timeframe.ts';
import type { InvestRouter } from './router.ts';

/** 新信封 + 旧顶层字段的兼容响应。 */
interface BarsEnvelope extends FeedResult {
  readonly ok: true;
  readonly data: { readonly venue: string; readonly bars: FeedResult['bars'] };
  /** 区间被 limit 截断；信封与顶层都带，旧客户端也能看见。 */
  readonly truncated?: true;
  readonly stale?: true;
}

/**
 * 造一个所有读方法都转 Router 的 HostFeed 门面。
 * @param router - 已接好目录、feed 与 Hub 的 Router。
 * @param feed - 原 HostFeed；只用于契约层不认识的旧周期回落（例如 `1q`），
 *   以及 `/data` 门面构造 Router 时的底层取数。
 * @returns 可交给 `handleBarsRoute` 的 HostFeed。
 */
export function createRouterQueryFacade(router: InvestRouter, feed: HostFeed): HostFeed {
  const unwrap = <T>(result: { ok: true; data: T } | { ok: false; code: string; message: string }): T => {
    if (!result.ok) throw new FeedError(result.code as never, result.message);
    return result.data;
  };
  return {
    ...feed,
    async symbols(venue: string): Promise<FeedSymbolsResult> {
      return unwrap(await router.symbols({ venue }));
    },
    async tickers(venue: string): Promise<FeedTickersResult> {
      return unwrap(await router.tickers({ venue }));
    },
    async symbolInfo(venue: string, ticker: string, market?: string): Promise<VenueSymbol> {
      return unwrap(await router.symbolInfo({
        venue,
        ticker,
        ...(market === undefined || market === '' ? {} : { market }),
      }));
    },
    async calendar(
      venue: string,
      ticker: string,
      range: { readonly from: number; readonly to: number; readonly session: 'regular' | 'extended' },
    ): Promise<{ windows: ReadonlyArray<readonly [number, number]> }> {
      return unwrap(await router.calendar({ venue, ticker, ...range }));
    },
    async bars(query) {
      /*
       * 线上读绕过 Router：Router 的 `barsOf` 不带 `online`，交给它就又可能命中湖。
       * 这条门面仍声明自己是 `HostFeed`，所以语义务必与内层一致 —— 否则调用方
       * 以为自己要的是线上价，拿回来的却是湖上那份。
       */
      if (query.online === true) return feed.bars(query);
      const timeframe = timeframeOfVela(query.timeframe);
      if (timeframe === undefined) return feed.bars(query);
      const result = await router.history({
        venue: query.venue,
        ticker: query.ticker,
        ...(query.market === undefined || query.market === '' ? {} : { market: query.market }),
        ...(query.type === undefined || query.type === '' ? {} : { type: query.type }),
        timeframe,
        ...(query.from === undefined ? {} : { from: query.from }),
        ...(query.to === undefined ? {} : { to: query.to }),
        ...(query.limit === undefined ? {} : { limit: query.limit }),
        ...(query.session === undefined ? {} : { session: query.session }),
      });
      if (!result.ok) {
        /*
         * `cancelled` 现在也是 FeedErrorCode 的一员：统一落 499，而不是 502；
         * `counted` 表示 Router 的 `counted()` 已经给这次失败记过账，路由层别再加。
         */
        throw new FeedError(result.code, result.message, { counted: true });
      }
      const bars = [...result.data.bars];
      const truncated = result.data.truncated === true;
      const stale = result.stale === true;
      const envelope: BarsEnvelope = {
        ok: true,
        data: { venue: result.data.venue, bars },
        ...(stale ? { stale: true as const } : {}),
        ...(truncated ? { truncated: true as const } : {}),
        // 旧客户端（回测、非契约周期的图表回退）只读这几项；信封是新消费面。
        bars,
        asOf: result.asOf,
      };
      return envelope;
    },
  };
}
