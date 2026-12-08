// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Binance 公开 K 线 venue(现货 / 测试网 / USDⓈ-M 永续)。
 *
 * 这一份原本在核心的 `host/feed/venues.ts` 里。移到本包之后,核心只认识
 * `Venue` 契约与 `ctx.invest` 注册表,不再知道 `klines`、`exchangeInfo` 或
 * `PERPETUAL` 这些字段名 —— 这就是「微内核」的具体含义。
 *
 * @module dsh-invest-provider-binance/host/venue
 */

import type { FeedBar, Venue, VenueTicker } from 'dsh-invest';
import {
  canonicalSymbolOf,
  INVERSE_MARKET,
  LINEAR_MARKET,
  SPOT_MARKET,
  upstreamSymbolOf,
} from '../shared/market.ts';
import {
  exchangeEntriesOf,
  normalizeBars,
  numberOf,
  pairOf,
  positiveOf,
  rowsOf,
  softRecord,
  symbolText,
  type VenueSymbol,
} from './parse.ts';

/**
 * Vela 周期 → 行情湖的周期。
 *
 * 不是全映射:`3` / `W` / `M` 在湖的 `Timeframe` 里没有对应值,那些读继续走上游
 * (返回 `undefined` 就是「这条不参与湖」,而不是猜一个近似的)。
 */
const LAKE_TIMEFRAMES: Readonly<Record<string, string>> = {
  '1': '1m',
  '5': '5m',
  '15': '15m',
  '30': '30m',
  '60': '1h',
  '120': '2h',
  '240': '4h',
  '360': '6h',
  '480': '8h',
  '720': '12h',
  D: '1d',
};

/**
 * `ticker/24hr` 的一行 → 宿主快照行。
 *
 * 现货与永续的响应形状一样(`symbol` / `lastPrice` / `priceChangePercent` /
 * `quoteVolume`,都是字符串),所以两个 venue 共用这一个解析器。
 * @param payload - 上游 JSON。
 * @returns 快照行;坏行丢掉,不让一行毁掉整份。
 */
export function binanceTickers(payload: unknown): VenueTicker[] {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap((row): VenueTicker[] => {
    if (typeof row !== 'object' || row === null) return [];
    const item = row as Record<string, unknown>;
    const ticker = typeof item['symbol'] === 'string' ? item['symbol'] : '';
    const price = Number(item['lastPrice']);
    if (ticker === '' || !Number.isFinite(price)) return [];
    const pct = Number(item['priceChangePercent']);
    const quoteVolume = Number(item['quoteVolume']);
    const finite = (key: string): number | undefined => {
      const raw = item[key];
      if (raw === undefined || raw === '') return undefined;
      const value = Number(raw);
      return Number.isFinite(value) ? value : undefined;
    };
    const open = finite('openPrice');
    const high = finite('highPrice');
    const low = finite('lowPrice');
    const prevClose = finite('prevClosePrice');
    const volume = finite('volume');
    return [{
      ticker,
      price,
      ...(Number.isFinite(pct) ? { changePct: pct } : {}),
      ...(Number.isFinite(quoteVolume) ? { quoteVolume } : {}),
      ...(open === undefined ? {} : { open }),
      ...(high === undefined ? {} : { high }),
      ...(low === undefined ? {} : { low }),
      ...(prevClose === undefined ? {} : { prevClose }),
      ...(volume === undefined ? {} : { volume }),
    }];
  });
}

/** 行情面的 ticker → 湖里的 symbol。Binance 两边同写法,只做大小写归一。 */
function lakeTicker(ticker: string): string {
  return ticker.trim().toUpperCase();
}

/** 现货:湖里的 `binance/spot`。 */
const SPOT_LAKE = {
  venue: 'binance',
  marketType: 'spot',
  ticker: lakeTicker,
  timeframe: (timeframe: string) => LAKE_TIMEFRAMES[timeframe],
} as const;

/** 永续:湖里的 `binance/linear-usdt`。 */
const USDM_LAKE = { ...SPOT_LAKE, marketType: LINEAR_MARKET } as const;

/** Binance interval 映射(Vela 分钟 → Binance 写法)。 */
export const BINANCE_INTERVALS: Record<string, string> = {
  '1': '1m',
  '5': '5m',
  '15': '15m',
  '30': '30m',
  '60': '1h',
  '240': '4h',
  D: '1d',
  W: '1w',
  M: '1M',
};

/** Binance 的 `PRICE_FILTER.tickSize`。 */
function binanceTickOf(entry: Record<string, unknown>): number | undefined {
  const filters = entry['filters'];
  if (!Array.isArray(filters)) return undefined;
  for (const filter of filters) {
    const row = softRecord(filter);
    if (row?.['filterType'] === 'PRICE_FILTER') return positiveOf(row['tickSize']);
  }
  return undefined;
}

/**
 * Binance `exchangeInfo` → 标的列表。
 *
 * 只留 `TRADING` 的;永续再限定 `PERPETUAL` 或 `TRADIFI_PERPETUAL`(2026 年上的
 * 股票/ETF/商品永续与加密永续共用同一个 `fapi` K 线端点)。
 */
function binanceSymbols(payload: unknown, perpetual: boolean): VenueSymbol[] {
  return exchangeEntriesOf(payload)
    .filter((entry) => entry['status'] === 'TRADING'
      && (!perpetual || entry['contractType'] === 'PERPETUAL' || entry['contractType'] === 'TRADIFI_PERPETUAL'))
    .map((entry) => {
      const ticker = symbolText(entry['symbol'], 'symbol');
      const pair = pairOf(entry['baseAsset'], entry['quoteAsset'], ticker);
      const mintick = binanceTickOf(entry);
      const base = perpetual
        ? { ticker, description: `${pair} Perpetual`, type: 'crypto' }
        : { ticker, description: pair, type: 'crypto' };
      return mintick === undefined ? base : { ...base, mintick };
    });
}

/**
 * Binance 现货 K 线。
 * @param baseUrl - 接口 origin(设置页可改,默认公共数据端点)。
 */
export function binanceVenue(baseUrl: string): Venue {
  return {
    id: 'binance',
    provider: 'binance',
    timeframes: Object.keys(BINANCE_INTERVALS),
    maxLimit: 1000,
    // 共享行情面据此把读翻成湖里的序列键(见 host/feed/shared-feed.ts)。
    lake: SPOT_LAKE,
    // 参数已校验;Binance 对不认识的 symbol 可能回 400,也可能回 404。
    notCoveredStatus: [400, 404],

    request(query) {
      const params = new URLSearchParams({
        symbol: upstreamSymbolOf({ symbol: query.ticker }),
        interval: BINANCE_INTERVALS[query.timeframe] ?? query.timeframe,
        limit: String(query.limit),
        startTime: String(query.from),
        endTime: String(query.to),
      });
      /*
       * 默认用 Binance 的**公共数据端点**而不是 api.binance.com:
       * 后者的地域限制/风控更严,在本机与部分 VPN 下会直接超时;前者是 Binance
       * 官方给公开行情用的镜像,同样的 klines 形状。
       */
      return { url: `${baseUrl}/api/v3/klines?${params.toString()}` };
    },

    symbolsRequest() {
      return { url: `${baseUrl}/api/v3/exchangeInfo` };
    },

    parseSymbols(payload) {
      return binanceSymbols(payload, false).map((row) => ({
        ...row,
        ticker: canonicalSymbolOf(SPOT_MARKET, row.ticker) ?? row.ticker,
        market: SPOT_MARKET,
      }));
    },

    /*
     * 24 小时快照(全市场一次请求)。动态分组要按「价 + 涨跌幅 + 成交额」筛全市场,
     * 逐标的去问是几百次请求;交易所自己就有这份单请求快照。
     */
    tickers: {
      request: () => ({ url: `${baseUrl}/api/v3/ticker/24hr` }),
      parse: (payload) => binanceTickers(payload).map((row) => ({
        ...row,
        ticker: canonicalSymbolOf(SPOT_MARKET, row.ticker) ?? row.ticker,
      })),
    },

    parse(payload) {
      return normalizeBars(rowsOf(payload).map((row, index) => {
        const where = `Binance 第 ${index} 行`;
        return {
          time: numberOf(row[0], `${where}的 openTime`),
          open: numberOf(row[1], `${where}的 open`),
          high: numberOf(row[2], `${where}的 high`),
          low: numberOf(row[3], `${where}的 low`),
          close: numberOf(row[4], `${where}的 close`),
          volume: numberOf(row[5], `${where}的 volume`),
          // 老 fixture / 非现货源可能只给 6 列;有第 8 列时才是真实计价成交额。
          ...(row.length > 7 ? { quoteVolume: numberOf(row[7], `${where}的 quoteVolume`) } : {}),
        };
      }));
    },
  };
}

/** Binance Spot Testnet 的 K 线。 */
export function binanceTestnetVenue(baseUrl: string): Venue {
  /* 测试网的数据不能与湖(线上)混用:这里必须把 `lake` 摘掉。 */
  const { lake: _lake, ...venue } = binanceVenue(baseUrl);
  return { ...venue, id: 'binance-testnet', provider: 'binance-testnet' };
}

/**
 * Binance USDⓈ-M 永续的 K 线。
 *
 * 身份与现货相同（合并后的 `binance`）：它只是切面内部按市场选中的上游，
 * 不再注册成第二个 venue。
 */
export function binanceFuturesVenue(baseUrl: string): Venue {
  const spot = binanceVenue(baseUrl);
  return {
    ...spot,
    maxLimit: 1500,
    lake: USDM_LAKE,

    request(query) {
      const params = new URLSearchParams({
        symbol: upstreamSymbolOf({ symbol: query.ticker }),
        interval: BINANCE_INTERVALS[query.timeframe] ?? query.timeframe,
        limit: String(query.limit),
        startTime: String(query.from),
        endTime: String(query.to),
      });
      return { url: `${baseUrl}/fapi/v1/klines?${params.toString()}` };
    },

    symbolsRequest() {
      return { url: `${baseUrl}/fapi/v1/exchangeInfo` };
    },

    tickers: {
      request: () => ({ url: `${baseUrl}/fapi/v1/ticker/24hr` }),
      parse: (payload) => binanceTickers(payload).map((row) => ({
        ...row,
        ticker: canonicalSymbolOf(LINEAR_MARKET, row.ticker) ?? row.ticker,
      })),
    },

    parseSymbols(payload) {
      return binanceSymbols(payload, true).map((row) => ({
        ...row,
        ticker: canonicalSymbolOf(LINEAR_MARKET, row.ticker) ?? row.ticker,
        market: LINEAR_MARKET,
      }));
    },
  };
}

/*
 * COIN-M（反向永续）与现货 / USDⓈ-M 的差别全在**单位和字段名**上，不另立身份：
 *  · dapi 的 `exchangeInfo` 用 `contractStatus`，**没有** `status` 字段；
 *  · `ticker/24hr` 没有 `quoteVolume`，只有 `baseVolume`（币）与 `weightedAvgPrice`；
 *  · K 线的第 8 列是**币**成交量（BTC），不是计价货币成交额 —— 拿它当 `quoteVolume`
 *    会把「11,655 BTC」说成「11,655 USD」。
 * ticker 用 Binance 原生写法（`BTCUSD_PERP`），已经能自证市场，不需要市场键前缀。
 */

/** dapi 的 `exchangeInfo`：只留 `TRADING` 的 PERPETUAL（交割合约不进选择器）。 */
export function binanceCoinmSymbols(payload: unknown): VenueSymbol[] {
  return exchangeEntriesOf(payload)
    .filter((entry) => entry['contractStatus'] === 'TRADING' && entry['contractType'] === 'PERPETUAL')
    .map((entry) => {
      const ticker = symbolText(entry['symbol'], 'symbol');
      const pair = pairOf(entry['baseAsset'], entry['quoteAsset'], ticker);
      const mintick = binanceTickOf(entry);
      const base = { ticker, description: `${pair} Perpetual`, type: 'crypto' };
      return mintick === undefined ? base : { ...base, mintick };
    });
}

/**
 * dapi 的 `ticker/24hr` → 宿主快照行。
 *
 * 成交额要自己折：`baseVolume`（币）× `weightedAvgPrice`（USD/币）= USD 名义额。
 * 两者缺一个就省略 —— 不把「张数」或「币数」塞进 `quoteVolume`。
 * @param payload - 上游 JSON。
 * @returns 快照行；坏行丢掉。
 */
export function binanceCoinmTickers(payload: unknown): VenueTicker[] {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap((row): VenueTicker[] => {
    if (typeof row !== 'object' || row === null) return [];
    const item = row as Record<string, unknown>;
    const ticker = typeof item['symbol'] === 'string' ? item['symbol'] : '';
    const price = Number(item['lastPrice']);
    if (ticker === '' || !Number.isFinite(price)) return [];
    const pct = Number(item['priceChangePercent']);
    const baseVolume = Number(item['baseVolume']);
    const avgPrice = Number(item['weightedAvgPrice']);
    const turnover = Number.isFinite(baseVolume) && Number.isFinite(avgPrice) && baseVolume > 0 && avgPrice > 0
      ? baseVolume * avgPrice
      : undefined;
    const finite = (key: string): number | undefined => {
      const raw = item[key];
      if (raw === undefined || raw === '') return undefined;
      const value = Number(raw);
      return Number.isFinite(value) ? value : undefined;
    };
    const open = finite('openPrice');
    const high = finite('highPrice');
    const low = finite('lowPrice');
    const prevClose = finite('prevClosePrice');
    return [{
      ticker,
      price,
      ...(Number.isFinite(pct) ? { changePct: pct } : {}),
      ...(turnover === undefined ? {} : { quoteVolume: turnover }),
      ...(open === undefined ? {} : { open }),
      ...(high === undefined ? {} : { high }),
      ...(low === undefined ? {} : { low }),
      ...(prevClose === undefined ? {} : { prevClose }),
      ...(Number.isFinite(baseVolume) ? { volume: baseVolume } : {}),
    }];
  });
}

/**
 * dapi 的 K 线 → 宿主 `FeedBar`。
 *
 * `volume` 取第 8 列（**币**），这样 `BTCUSD_PERP` 与 `BTCUSDT` 的量都按 BTC 计、
 * 可比；拿张数会让两者差三个数量级。计价成交额上游不直接给（第 8 列是币量），
 * 所以不写 `quoteVolume` —— 缺省 = 源不提供，与「0 成交」不是一回事。
 * @param payload - 上游 JSON。
 * @returns 升序去重的 K 线。
 */
export function binanceCoinmBars(payload: unknown): FeedBar[] {
  return normalizeBars(rowsOf(payload).map((row, index) => {
    const where = `Binance COIN-M 第 ${index} 行`;
    return {
      time: numberOf(row[0], `${where}的 openTime`),
      open: numberOf(row[1], `${where}的 open`),
      high: numberOf(row[2], `${where}的 high`),
      low: numberOf(row[3], `${where}的 low`),
      close: numberOf(row[4], `${where}的 close`),
      volume: numberOf(row[7], `${where}的 quoteVolume(币量)`),
    };
  }));
}

/**
 * Binance COIN-M 反向永续的公开 K 线。
 * @param baseUrl - dapi origin（设置页可改）。
 */
export function binanceCoinmVenue(baseUrl: string): Venue {
  return {
    id: 'binance',
    provider: 'binance',
    timeframes: Object.keys(BINANCE_INTERVALS),
    maxLimit: 1500,
    notCoveredStatus: [400, 404],

    request(query) {
      const params = new URLSearchParams({
        symbol: upstreamSymbolOf({ symbol: query.ticker, contract: { margin: 'inverse' } }),
        interval: BINANCE_INTERVALS[query.timeframe] ?? query.timeframe,
        limit: String(query.limit),
        startTime: String(query.from),
        endTime: String(query.to),
      });
      return { url: `${baseUrl}/dapi/v1/klines?${params.toString()}` };
    },

    symbolsRequest() {
      return { url: `${baseUrl}/dapi/v1/exchangeInfo` };
    },

    parseSymbols(payload) {
      return binanceCoinmSymbols(payload).map((row) => ({
        ...row,
        ticker: canonicalSymbolOf(INVERSE_MARKET, row.ticker) ?? row.ticker,
        market: INVERSE_MARKET,
      }));
    },

    tickers: {
      request: () => ({ url: `${baseUrl}/dapi/v1/ticker/24hr` }),
      parse: (payload) => binanceCoinmTickers(payload).map((row) => ({
        ...row,
        ticker: canonicalSymbolOf(INVERSE_MARKET, row.ticker) ?? row.ticker,
      })),
    },

    parse: binanceCoinmBars,
  };
}
