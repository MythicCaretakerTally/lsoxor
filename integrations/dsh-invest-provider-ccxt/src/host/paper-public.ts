// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * ccxt paper 的**公开市场数据**面。
 *
 * 与 binance 的 `binance-paper-public` 同一原则：paper 只换撮合/账本，合约过滤器、
 * 标记价与资金费历史都从交易所公开数据来。ccxt 已经把各家的差异收进 unified
 * 字段，所以这里只做三件事：
 *
 *  - `instrument()`：`markets[symbol]` 的 precision/limits/contractSize；
 *  - `markPrice()`：`fetchMarkPrice`（有就优先）或 `fetchTicker` 的 mark/last；
 *  - `funding()`：`fetchFundingRateHistory` 的结算记录。
 *
 * 没有凭据：所有调用都不带 API Key；走宿主的 `scope.egress`，代理设置与行情一致。
 *
 * @module dsh-invest-provider-ccxt/host/paper-public
 */

import type { EgressFetch, PaperFundingRecord, PaperInstrument } from 'dsh-invest';
import {
  amountStepOf,
  loadCcxtExchange,
  mintickOf,
  type CcxtExchangeLike,
  type CcxtLoader,
  type CcxtMarket,
} from './venue.ts';

/** 单次资金费历史的条数上限；ccxt 各家一般按 1000 封顶。 */
const FUNDING_LIMIT = 1_000;

/** 一个市场的结算结构。 */
export interface CcxtPaperMarketSpec {
  readonly kind: 'spot' | 'linear' | 'inverse';
  /** 反向/合约市场每张合约的价值；现货/线性一般为 1 或不填。 */
  readonly contractSize?: number;
  readonly settle?: string;
}

/** paper 公开数据面。 */
export interface CcxtPaperPublic {
  /** 市场结构（spot/linear/inverse + contractSize）；拿不到时 undefined。 */
  market(symbol: string): Promise<CcxtPaperMarketSpec | undefined>;
  /** 交易所过滤器；拿不到时 undefined（调用方回退旧路径）。 */
  instrument(symbol: string): Promise<PaperInstrument | undefined>;
  /** 标记价/最新价；拿不到时 undefined。 */
  markPrice(symbol: string): Promise<number | undefined>;
  /** 资金费历史；不是永续、没有这个能力或读取失败时 undefined。 */
  funding(symbol: string, from: number, to: number): Promise<readonly PaperFundingRecord[] | undefined>;
}

/** 构造参数。 */
export interface CcxtPaperPublicOptions {
  /** 出站面（宿主按代理设置注入）。 */
  readonly egress: () => Promise<EgressFetch>;
  /** ccxt 交易所 id（`coinbase` / `okx` / …）。 */
  readonly exchange: string;
  /** paper 执行器的市场键（`spot` / `linear-*` / `inverse-*`）；用于兜底判定。 */
  readonly market: string;
  /** 加载器（测试注入）；缺省动态加载 ccxt。 */
  readonly load?: CcxtLoader;
  /** 诊断出口；每类失败只报一次。 */
  readonly warn?: (message: string) => void;
  /** 时钟（测试注入）；缺省 `Date.now`。 */
  readonly now?: () => number;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** 从 ticker/markPrice 载荷里取标记价；不同交易所字段不同。 */
function markOfPayload(raw: unknown): number | undefined {
  const record = recordOf(raw);
  if (record === undefined) return undefined;
  const info = recordOf(record['info']);
  for (const value of [record['markPrice'], record['mark'], record['price'], info?.['markPrice']]) {
    const price = numberOf(value);
    if (price !== undefined && price > 0) return price;
  }
  return undefined;
}

/** 从 ticker 载荷里取最新价。 */
function lastOfPayload(raw: unknown): number | undefined {
  const record = recordOf(raw);
  if (record === undefined) return undefined;
  for (const value of [record['last'], record['close'], recordOf(record['info'])?.['lastPrice']]) {
    const price = numberOf(value);
    if (price !== undefined && price > 0) return price;
  }
  return undefined;
}

/** 一行 funding history → paper 记录；坏行返回 undefined。 */
function fundingOfRow(raw: unknown): PaperFundingRecord | undefined {
  const record = recordOf(raw);
  if (record === undefined) return undefined;
  const info = recordOf(record['info']);
  const at = numberOf(record['timestamp']) ?? numberOf(info?.['fundingTime']);
  const rate = numberOf(record['fundingRate']) ?? numberOf(info?.['fundingRate']);
  if (at === undefined || at <= 0 || rate === undefined) return undefined;
  const markPrice = numberOf(record['markPrice']) ?? numberOf(info?.['markPrice']);
  return {
    at: Math.floor(at),
    rate,
    ...(markPrice === undefined || markPrice <= 0 ? {} : { markPrice }),
  };
}

/**
 * 造一个 ccxt 公开数据读取器。
 * @param options - 出站面、交易所与诊断出口。
 * @returns `instrument` / `markPrice` / `funding`。
 */
export function createCcxtPaperPublic(options: CcxtPaperPublicOptions): CcxtPaperPublic {
  const load = options.load ?? loadCcxtExchange;
  let exchangePromise: Promise<CcxtExchangeLike> | undefined;
  const now = options.now ?? (() => Date.now());
  /** mark price 的短缓存：快照会按持仓逐个取，5 秒足够合并一轮 UI 刷新。 */
  const markCache = new Map<string, { readonly at: number; readonly price: number }>();
  const marketCache = new Map<string, CcxtPaperMarketSpec>();
  let warnedInstrument = false;
  let warnedMark = false;
  let warnedFunding = false;

  const exchangeOf = (): Promise<CcxtExchangeLike> => {
    exchangePromise ??= load(options.exchange, async (url, init) => {
      const egress = await options.egress();
      // EgressFetch 与 CcxtFetch 的 init 形状兼容；代理已在 egress 里选好。
      return await egress(url, init as Parameters<EgressFetch>[1]);
    });
    return exchangePromise;
  };

  const marketsOf = async (exchange: CcxtExchangeLike): Promise<Record<string, CcxtMarket>> => {
    if (exchange.markets !== undefined) return exchange.markets;
    try {
      if (typeof exchange.loadMarkets === 'function') await exchange.loadMarkets();
    } catch (error) {
      if (typeof exchange.fetchMarkets !== 'function' || typeof exchange.setMarkets !== 'function') throw error;
      exchange.setMarkets(await exchange.fetchMarkets());
    }
    return exchange.markets ?? {};
  };

  const fallbackKind = (): 'spot' | 'linear' | 'inverse' =>
    options.market === 'spot' ? 'spot' : options.market.startsWith('inverse') ? 'inverse' : 'linear';

  return {
    async market(symbol) {
      const cached = marketCache.get(symbol);
      if (cached !== undefined) return cached;
      try {
        const exchange = await exchangeOf();
        const markets = await marketsOf(exchange);
        const market = markets[symbol];
        if (market === undefined) return undefined;
        const kind = market.spot === true || market.type === 'spot'
          ? 'spot'
          : market.inverse === true || market.type === 'inverse'
            ? 'inverse'
            : market.linear === true || market.type === 'swap' || market.contract === true
              ? 'linear'
              : fallbackKind();
        const contractSize = market.contractSize;
        const spec: CcxtPaperMarketSpec = {
          kind,
          ...(contractSize === undefined || !(contractSize > 0) ? {} : { contractSize }),
          ...(market.settle === undefined || market.settle === '' ? {} : { settle: market.settle }),
        };
        marketCache.set(symbol, spec);
        return spec;
      } catch (error) {
        if (!warnedInstrument) {
          warnedInstrument = true;
          options.warn?.(`[ccxt-paper] 读取市场结构失败，暂用旧口径：${error instanceof Error ? error.message : String(error)}`);
        }
        return undefined;
      }
    },

    async instrument(symbol) {
      try {
        const exchange = await exchangeOf();
        const markets = await marketsOf(exchange);
        const market = markets[symbol];
        if (market === undefined) return undefined;
        const tickSize = mintickOf(market, exchange.precisionMode);
        const stepSize = amountStepOf(market, exchange.precisionMode);
        const minQty = market.limits?.amount?.min;
        const minNotional = market.limits?.cost?.min;
        const contractSize = market.contractSize;
        const instrument: PaperInstrument = {
          ...(tickSize === undefined ? {} : { tickSize }),
          ...(stepSize === undefined ? {} : { stepSize }),
          ...(minQty === undefined || !(minQty > 0) ? {} : { minQty }),
          ...(minNotional === undefined || !(minNotional > 0) ? {} : { minNotional }),
          ...(contractSize === undefined || !(contractSize > 0) ? {} : { contractSize }),
        };
        return Object.keys(instrument).length === 0 ? undefined : instrument;
      } catch (error) {
        if (!warnedInstrument) {
          warnedInstrument = true;
          options.warn?.(`[ccxt-paper] 读取 markets 失败，暂用旧过滤器：${error instanceof Error ? error.message : String(error)}`);
        }
        return undefined;
      }
    },

    async markPrice(symbol) {
      const cached = markCache.get(symbol);
      const at = now();
      if (cached !== undefined && at - cached.at < 5_000) return cached.price;
      try {
        const exchange = await exchangeOf();
        let price: number | undefined;
        if (typeof exchange.fetchMarkPrice === 'function' && exchange.has?.['fetchMarkPrice'] !== false) {
          price = markOfPayload(await exchange.fetchMarkPrice(symbol));
        }
        if (price === undefined && typeof exchange.fetchTicker === 'function') {
          const ticker = await exchange.fetchTicker(symbol);
          price = markOfPayload(ticker) ?? lastOfPayload(ticker);
        }
        if (price !== undefined) markCache.set(symbol, { at, price });
        return price;
      } catch (error) {
        if (!warnedMark) {
          warnedMark = true;
          options.warn?.(`[ccxt-paper] 读取标记价失败，暂用最后一根 bar：${error instanceof Error ? error.message : String(error)}`);
        }
        return undefined;
      }
    },

    async funding(symbol, from, to) {
      if (!(to > from)) return [];
      try {
        const exchange = await exchangeOf();
        if (typeof exchange.fetchFundingRateHistory !== 'function' || exchange.has?.['fetchFundingRateHistory'] === false) {
          return undefined;
        }
        const rows = await exchange.fetchFundingRateHistory(symbol, from, FUNDING_LIMIT);
        const records: PaperFundingRecord[] = [];
        for (const row of rows) {
          const record = fundingOfRow(row);
          if (record === undefined) continue;
          if (record.at < from || record.at > to) continue;
          records.push(record);
        }
        return records.sort((left, right) => left.at - right.at);
      } catch (error) {
        if (!warnedFunding) {
          warnedFunding = true;
          options.warn?.(`[ccxt-paper] 读取资金费历史失败，保留游标待重试：${error instanceof Error ? error.message : String(error)}`);
        }
        return undefined;
      }
    },
  };
}
