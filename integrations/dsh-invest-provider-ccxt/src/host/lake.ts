/**
 * 通用行情湖驱动：一个「交易所 × 市场身份集合」一条 `BarSource`。
 *
 * 一个驱动服务该交易所真实存在的全部 marketType(`spot` / `linear-usdt` /
 * `inverse-usd` …)：`BarRequest.marketType` 决定这次取的是哪一类，名录则按每条
 * 市场自己的身份落盘。同步器会按 marketType 过滤名录(见 `host/lake/sync.ts`)，
 * 所以一个驱动服务多类市场不会串味。
 *
 * ccxt 的 unified symbol 带 `/` 与 `:`，而湖把它当**单个路径段**（`paths.ts` 的
 * `isPortableSegment`）。所以进湖前 `encodeURIComponent`，出站请求时再解回来。
 *
 * @module dsh-invest-provider-ccxt/host/lake
 */

import type {
  BarPage,
  BarRequest,
  BarSource,
  FetchJson,
  InstrumentFile,
  VenueErrorKind,
} from 'dsh-invest';
import { exchangeIdOfVenue } from '../shared/descriptor.ts';
import { bar, instrumentFileOf, timeframeMs, type Bar } from './lake-types.ts';
import { TWENTY_FOUR_SEVEN_CALENDAR } from '../shared/calendar.ts';
import {
  createClientCache,
  isNotCoveredError,
  isRateLimitedError,
  loadCcxtExchange,
  marketTypeOf,
  UNKNOWN_SETTLE,
  type CcxtExchangeLike,
  type CcxtLoader,
  type CcxtMarket,
} from './venue.ts';

/**
 * ccxt unified symbol → 湖里的路径安全写法。
 * @param symbol - `BTC/USDT` / `BTC/USDC:USDC`。
 * @returns 单段、可移植的符号。
 */
export function encodeLakeSymbol(symbol: string): string {
  return encodeURIComponent(symbol);
}

/**
 * 湖里的符号 → ccxt unified symbol。
 * @param symbol - `encodeLakeSymbol` 的结果。
 * @returns unified symbol;解码失败时原样返回(不把坏符号变成异常)。
 */
export function decodeLakeSymbol(symbol: string): string {
  try {
    return decodeURIComponent(symbol);
  } catch {
    return symbol;
  }
}

/** 没有 rateLimit 信息时的保守权重(每分钟)。 */
const DEFAULT_WEIGHT_PER_MINUTE = 60;

/**
 * ccxt 的 rateLimit(两次请求的最小间隔)→ 湖的每分钟权重。
 * @param rateLimitMs - ccxt `rateLimit`;0/undefined 表示未知。
 * @returns 每分钟允许的请求数。
 */
export function weightPerMinuteOf(rateLimitMs: number | undefined): number {
  if (rateLimitMs === undefined || !Number.isFinite(rateLimitMs) || rateLimitMs <= 0) {
    return DEFAULT_WEIGHT_PER_MINUTE;
  }
  return Math.max(1, Math.floor(60_000 / rateLimitMs));
}

/**
 * 实际市场身份落到驱动声明的粗键。
 *
 * 发现阶段读不到市场表，只能给粗粒度声明：`future-usdt` / `option-usdt` 没有
 * 保证金与到期轴，`linear-unknown` 连结算币都不知道。真加载市场后拿到的是精确键
 * （`future-linear-usdt-20250328` …），名录仍写声明的粗键，核心的 Intent/SeriesKey
 * 才找得到。反过来不行：带明确结算币的声明不替别的结算币兜底 ——
 * 结算币是市场身份的一半。
 *
 * 这段规则与核心的 `host/lake/market-type.ts`（`marketTypeMatches`）必须一致；
 * 改一边就改另一边。
 */
function servedMarketTypeOf(actual: string, advertised: readonly string[]): string | undefined {
  if (advertised.includes(actual)) return actual;
  if (actual === 'spot') return undefined;
  const parts = actual.split('-');
  const family = parts[0];
  if (family === undefined) return undefined;
  if (advertised.includes(family)) return family;
  const settle = family === 'linear' || family === 'inverse' ? parts[1] : parts[2];
  if (settle === undefined) return undefined;
  if (advertised.includes(`${family}-${settle}`)) return `${family}-${settle}`;
  if (advertised.includes(`${family}-${UNKNOWN_SETTLE}`)) return `${family}-${UNKNOWN_SETTLE}`;
  return undefined;
}

/** 精确实际键是否落在驱动声明的粗键集合里（`fetchBars` 的守卫用）。 */
function isServedMarketType(actual: string, advertised: readonly string[]): boolean {
  if (advertised.includes(actual)) return true;
  // spot 没有结算/保证金轴，除精确匹配外没有第二种写法。
  if (actual === 'spot') return false;
  const parts = actual.split('-');
  const family = parts[0];
  if (family === undefined) return false;
  // `resolvedMarketTypes` 会把 `linear-unknown` 折成族 `linear`：声明了族就声明了整族。
  if (advertised.includes(family)) return true;
  // 永续的结算币在第二段，交割/期权在第三段（前面还有 margin）。
  const settle = family === 'linear' || family === 'inverse' ? parts[1] : parts[2];
  if (settle === undefined) return false;
  return advertised.includes(`${family}-${settle}`)
    || advertised.includes(`${family}-${UNKNOWN_SETTLE}`);
}

/** ccxt 的 precisionMode 常量。 */
const DECIMAL_PLACES = 2;
const TICK_SIZE = 4;

/**
 * `precision.price` → tickSize。
 * @param market - ccxt 市场。
 * @param precisionMode - 交易所级精度模式。
 * @returns tick;模式不可判定时 undefined(不猜)。
 */
function tickSizeOf(market: CcxtMarket, precisionMode: number | undefined): number | undefined {
  const raw = market.precision?.price;
  const price = typeof raw === 'number'
    ? raw
    : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : Number.NaN;
  if (!Number.isFinite(price)) return undefined;
  if (precisionMode === TICK_SIZE) return price > 0 ? price : undefined;
  if (precisionMode === DECIMAL_PLACES) {
    if (!Number.isInteger(price) || price < 0 || price > 18) return undefined;
    return 10 ** -price;
  }
  return undefined;
}

/** 一列 ccxt OHLCV → Bar;列数/数值不对返回 undefined。 */
function toBar(row: readonly unknown[]): Bar | undefined {
  const number = (value: unknown): number | undefined => {
    const parsed = typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const time = number(row[0]);
  const open = number(row[1]);
  const high = number(row[2]);
  const low = number(row[3]);
  const close = number(row[4]);
  if (time === undefined || open === undefined || high === undefined || low === undefined || close === undefined) {
    return undefined;
  }
  if (time <= 0) return undefined;
  const volume = number(row[5]);
  return bar(time, open, high, low, close, volume);
}

/** 造一个湖驱动。 */
export interface CcxtBarSourceOptions {
  /**
   * venue id(驱动的身份,ccxt 命名空间里的 `ccxt.<exchange>`;执行器派生源例外)。
   * 加载 ccxt 时用反解析出的交易所 id,不是这个字符串。
   */
  readonly id: string;
  /** 核心的出站面(注册时由湖运行时给出)。 */
  readonly http: FetchJson;
  /** ccxt 的 rateLimit(ms);发现阶段从交易所实例读到。 */
  readonly rateLimitMs?: number;
  /**
   * 这个驱动服务哪些规范 marketType（发现阶段的 `info.marketTypes`）。
   *
   * 与执行器工厂共用同一份集合：注册表按 `(venue, marketType)` 分键，两边不一致
   * 会让「能交易的市场」和「能取数的市场」不是同一批。
   */
  readonly marketTypes: readonly string[];
  readonly now?: () => number;
  /** 加载器;缺省动态加载 ccxt。 */
  readonly load?: CcxtLoader;
}

/**
 * 造一个交易所 × 市场类型的湖驱动。
 * @param options - venue、市场类型、出站面与节流信息。
 * @returns `BarSource`。
 */
export function createCcxtBarSource(options: CcxtBarSourceOptions): BarSource {
  const marketTypes = [...new Set(options.marketTypes.map((marketType) => marketType.trim()).filter((marketType) => marketType !== ''))].sort();
  const now = options.now ?? (() => Date.now());
  const load = options.load ?? loadCcxtExchange;
  /**
   * 每个出站面一份客户端:markets 与 ccxt 自己的限速器复用才有意义。
   *
   * 驱动现在只拿得到一个固定端口,但注册面把驱动建在**工作区之外** —— 一旦某个
   * 装配方按工作区重新 `create`(或改用会随设置变化的晚绑定端口),单份 `client`
   * 就会把第一个工作区的代理钉死。用同一份按端口隔离的缓存,长度退化成 1 也无妨。
   */
  const clients = createClientCache(load);
  const exchangeId = exchangeIdOfVenue(options.id) ?? options.id;
  const clientOf = (): Promise<CcxtExchangeLike> => clients(options.http, exchangeId);

  return {
    id: options.id,
    calendar: TWENTY_FOUR_SEVEN_CALENDAR,
    implementation: 'ccxt',
    marketTypes,
    kinds: ['trade'],
    limits: {
      weightPerMinute: weightPerMinuteOf(options.rateLimitMs),
      // ccxt 自己按交易所节流;这里一次请求记一次,不再按根数加价。
      cost: () => 1,
    },

    async listInstruments(): Promise<readonly InstrumentFile[]> {
      const exchange = await clientOf();
      if (exchange.markets === undefined && typeof exchange.loadMarkets === 'function') {
        await exchange.loadMarkets();
      }
      const markets = exchange.markets ?? {};
      const precisionMode = exchange.precisionMode;
      const files: InstrumentFile[] = [];
      for (const market of Object.values(markets)) {
        if (market.active === false) continue;
        const actual = marketTypeOf(market);
        if (actual === undefined) continue;
        /*
         * 名录仍是核心的粗键：核心的 Intent / SeriesKey / 索引都按发现阶段声明的
         * `marketType` 建，写精确键会让这些读面找不到。精确键只用于分类（以及
         * `fetchBars` 的守卫），等核心整体迁移到 marketKey 后再落盘。
         */
        const marketType = servedMarketTypeOf(actual, marketTypes);
        if (marketType === undefined) continue;
        const symbol = encodeLakeSymbol(market.symbol);
        const tickSize = tickSizeOf(market, precisionMode);
        const minQty = market.limits?.amount?.min;
        const minNotional = market.limits?.cost?.min;
        const file = instrumentFileOf({
          schemaVersion: 1,
          venue: options.id,
          marketType,
          symbol,
          status: 'TRADING',
          ...(tickSize === undefined ? {} : { tickSize }),
          ...(typeof minQty === 'number' && Number.isFinite(minQty) ? { minQty } : {}),
          ...(typeof minNotional === 'number' && Number.isFinite(minNotional) ? { minNotional } : {}),
          listings: [{ validFrom: 0 }],
        });
        // 校验失败只丢这一条:一个坏市场不该让整份名录作废。
        if (file !== undefined) files.push(file);
      }
      return files;
    },

    async fetchBars(request: BarRequest): Promise<BarPage> {
      if (request.kind !== 'trade') throw new TypeError(`${options.id}: 湖驱动只支持 trade`);
      if (!isServedMarketType(request.marketType, marketTypes)) {
        throw new TypeError(`${options.id}: 湖驱动只服务 ${marketTypes.join('/')},收到 ${request.marketType}`);
      }
      const exchange = await clientOf();
      const symbol = decodeLakeSymbol(request.symbol);
      const limit = Math.max(1, Math.min(1500, Math.floor(request.limit)));
      const rows = await exchange.fetchOHLCV(symbol, request.tf, request.from, limit);
      if (!Array.isArray(rows)) throw new TypeError(`${options.id}: K 线响应不是数组`);

      const tfMs = timeframeMs(request.tf);
      const records: Bar[] = [];
      for (const row of rows) {
        if (!Array.isArray(row)) continue;
        const value = toBar(row);
        if (value === undefined) continue;
        // 形成中的那根不要:湖只存已收盘的 bar。
        if (value.eventTime + tfMs > now()) continue;
        if (value.eventTime < request.from || value.eventTime > request.to) continue;
        records.push(value);
      }
      const last = records.at(-1);
      return {
        records,
        ...(last === undefined ? {} : { nextFrom: last.eventTime + tfMs }),
      };
    },

    classifyError(error: unknown): VenueErrorKind {
      if (isRateLimitedError(error)) return { kind: 'rate-limit', retryAfterMs: 60_000 };
      if (isNotCoveredError(error)) return { kind: 'fatal' };
      const message = error instanceof Error ? error.message : String(error);
      if (/timeout|ETIMEDOUT|ESOCKETTIMEDOUT|EAI_AGAIN|network|ECONN|ENOTFOUND|fetch failed|socket/i.test(message)) {
        return { kind: 'transient' };
      }
      return { kind: 'fatal' };
    },
  };
}
