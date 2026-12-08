/**
 * 九个 venue 的声明表:身份、上游业务段、符号语法、时钟与周期表。
 *
 * ## 为什么一个市场一个 venue
 *
 * 身份里的 `marketKey('stock')` 在一个 manifest 里只能出现一次,而 Infoway 的
 * 七个股票市场是**七套独立的上游业务路径**(`stock` / `japan` / `india` / `korea` /
 * `taiwan`,以及同属 `stock` 但后缀与时钟不同的美股/港股/A 股)。把它们塞进
 * 一个 manifest 会让时钟只能挂一个、目录要拉七次再合并,并且 `defaultMarket`
 * 会在后缀重叠时变成猜。拆开之后每个 venue 恰好一个市场、一个时钟、一份目录。
 *
 * ## 为什么 ticker 是上游原样
 *
 * 目录返回什么就记什么(`AAPL.US` / `00700.HK` / `600519.SH` / `7203.JP` /
 * `INFY.IN` / `005930.KS` / `2330.TW` / `BTCUSDT` / `EURUSD`),不做裸码归一。
 * 裸码要靠「6 开头是沪」这类交易所知识才能拼回去,而那时不时会静默拼错。
 *
 * @module dsh-invest-provider-infoway/shared/markets
 */

import type {
  ContractSpec,
  HistoryCaps,
  LocalizedText,
  MarketFamily,
  Resolution,
  VenueClock,
  VenueManifest,
} from 'dsh-invest';
import { A_SHARE_HOLIDAYS, US_MARKET_HOLIDAYS } from './calendars.ts';
import {
  BUSINESS,
  EQUITY_TIMEFRAMES,
  FX_TIMEFRAMES,
  MARKET_LABELS,
  type InfowayBusiness,
} from './descriptor.ts';

/** venue 的资产类别(核心 manifest 的同一取值集合)。 */
export type AssetClass = NonNullable<VenueManifest['assetClass']>;

/** 一个市场的声明:宿主只认识 identity + caps,上游细节留在本包。 */
export interface MarketSpec {
  readonly family: MarketFamily;
  /** perp / future / option 才带。 */
  readonly contract?: ContractSpec;
  readonly display: LocalizedText;
  /** 纯谓词:注册期会抽样调用,不联网、不抛错。 */
  readonly matches: (symbol: string) => boolean;
  readonly clock?: VenueClock;
  /** 目录行的 `type`(粗粒度:stock / index / crypto / perp / fx)。 */
  readonly rowType: string;
  /** 目录来自上游产品列表的哪些 `type`(贵金属与外汇是两份列表)。 */
  readonly listTypes: readonly string[];
  /** 同一份列表里这个市场认哪些行(crypto 的三行共用一份 CRYPTO)。 */
  readonly listFilter?: (symbol: string) => boolean;
}

/** 一个 venue 的声明。 */
export interface VenueSpec {
  readonly id: string;
  readonly display: LocalizedText;
  readonly description: LocalizedText;
  readonly assetClass: AssetClass;
  readonly marketType: NonNullable<VenueManifest['marketType']>;
  readonly order: number;
  /** 加密源是否允许进全局标的搜索；非加密源不看这个标记。 */
  readonly dynamicScreen?: boolean;
  readonly business: InfowayBusiness;
  /** 日/周/月的本地日界换算用它;crypto / fx 是 UTC。 */
  readonly timezone: string;
  /** 打开图表时的默认标的；venue 是 manifest id。 */
  readonly defaultInstrument: { readonly ticker: string; readonly market?: string };
  /** 记账币(`USD` / `CNY` / `USDT` …):模拟盘账户显示余额与费用时不用再猜。 */
  readonly settleCurrency: string;
  readonly timeframes: readonly Resolution[];
  readonly markets: readonly MarketSpec[];
  /** 市场 → K 线平面；七个股票市场各自一条，谁也不能顶替谁。 */
  readonly planes?: HistoryCaps['planes'];
}

/** 至少有一个字符在 suffix 之前,且逐字以它结尾。 */
function endsWithSuffix(symbol: string, suffixes: readonly string[]): boolean {
  const text = symbol.trim();
  return suffixes.some((suffix) => text.length > suffix.length && text.endsWith(suffix));
}

/** 股票市场的符号语法:上游的原生 ticker + 交易所后缀。 */
function equity(suffixes: readonly string[]): (symbol: string) => boolean {
  return (symbol) => endsWithSuffix(symbol, suffixes);
}

/** 美股/港股/A 股的常规时段(同一上游业务段,不同时钟)。 */
const US_CLOCK: VenueClock = {
  timezone: 'America/New_York',
  sessions: [{ open: '09:30', close: '16:00' }],
  holidays: US_MARKET_HOLIDAYS,
};

const HK_CLOCK: VenueClock = {
  timezone: 'Asia/Hong_Kong',
  sessions: [{ open: '09:30', close: '12:00' }, { open: '13:00', close: '16:00' }],
};

const CN_CLOCK: VenueClock = {
  timezone: 'Asia/Shanghai',
  sessions: [{ open: '09:30', close: '11:30' }, { open: '13:00', close: '15:00' }],
  auctions: [{ open: '09:15', close: '09:25' }, { open: '14:57', close: '15:00' }],
  holidays: A_SHARE_HOLIDAYS,
};

const JP_CLOCK: VenueClock = {
  timezone: 'Asia/Tokyo',
  sessions: [{ open: '09:00', close: '11:30' }, { open: '12:30', close: '15:30' }],
};

const IN_CLOCK: VenueClock = {
  timezone: 'Asia/Kolkata',
  sessions: [{ open: '09:15', close: '15:30' }],
};

const KR_CLOCK: VenueClock = {
  timezone: 'Asia/Seoul',
  sessions: [{ open: '09:00', close: '15:30' }],
};

const TW_CLOCK: VenueClock = {
  timezone: 'Asia/Taipei',
  sessions: [{ open: '09:00', close: '13:30' }],
};

/**
 * 外汇的时钟:00:00–24:00 + 默认的周末休市。
 *
 * 不写 `clock` 会被当成 24×7(周末也「开市」),而外汇报价在周末确实是停的。
 * 用一段覆盖全日的常规时段,周末的过滤就交给宿主的 `openWindows`。
 */
const FX_CLOCK: VenueClock = {
  timezone: 'UTC',
  sessions: [{ open: '00:00', close: '24:00' }],
};

/** 加密现货:上游的 `CRYPTO` 列表里不以 `.P` 结尾的那些。 */
const CRYPTO_SPOT = (symbol: string): boolean => {
  const text = symbol.trim();
  return text.length > 0 && !text.includes('.');
};

/** 加密永续:以 `<settle>.P` 结尾(上游只有 USDT / USDC 两个结算币)。 */
function perpetual(settle: 'USDT' | 'USDC'): (symbol: string) => boolean {
  return (symbol) => {
    const text = symbol.trim();
    return text.length > settle.length + 2 && text.endsWith(`${settle}.P`);
  };
}

/**
 * 外汇与贵金属:六位字母的货币/金属对(`EURUSD` / `XAUUSD`),外加两个八位的金属代码。
 *
 * 不写成「六到八位字母」:加密现货的 ticker 也是七到八位字母(`BTCUSDT`),那会让
 * 这个 venue 认领一只它其实取不到的标的(上游会回 `ret=508`)。
 */
const FOREX = (symbol: string): boolean => {
  const text = symbol.trim();
  return /^[A-Z]{6}$/.test(text) || /^[A-Z]{6}_S$/.test(text) || text === 'ZINCSPOT';
};

/** 股票 venue 的工厂:一个市场 + 一个时钟 + 一份产品列表。 */
function stockVenue(input: {
  readonly id: string;
  readonly label: LocalizedText;
  readonly business: InfowayBusiness;
  readonly listType: string;
  readonly suffixes: readonly string[];
  readonly clock: VenueClock;
  readonly timezone: string;
  readonly order: number;
  readonly defaultTicker: string;
  readonly settleCurrency: string;
}): VenueSpec {
  return {
    id: input.id,
    display: { zh: `Infoway ${input.label.zh}`, en: `Infoway ${input.label.en}` },
    description: {
      zh: `${input.label.zh}目录、多周期 K 线与买卖盘口（Infoway）`,
      en: `${input.label.en}: catalog, multi-timeframe K-lines and depth (Infoway)`,
    },
    assetClass: 'equity',
    marketType: 'stock',
    order: input.order,
    business: input.business,
    timezone: input.timezone,
    defaultInstrument: { ticker: input.defaultTicker },
    settleCurrency: input.settleCurrency,
    timeframes: EQUITY_TIMEFRAMES,
    // 身份就是 `infoway.<region>`：区域直接读 id 的后半段，不另留一份会写错的表。
    planes: { stock: `stock:${input.id.slice('infoway.'.length)}` },
    markets: [{
      family: 'stock',
      display: input.label,
      matches: equity(input.suffixes),
      clock: input.clock,
      rowType: 'stock',
      listTypes: [input.listType],
    }],
  };
}

/** 九个 venue,顺序就是选择器里的顺序。 */
export const VENUES: readonly VenueSpec[] = Object.freeze([
  stockVenue({
    id: 'infoway.us',
    label: MARKET_LABELS.us,
    business: BUSINESS.stock,
    listType: 'STOCK_US',
    suffixes: ['.US'],
    clock: US_CLOCK,
    timezone: 'America/New_York',
    order: 50,
    defaultTicker: 'AAPL.US',
    settleCurrency: 'USD',
  }),
  stockVenue({
    id: 'infoway.hk',
    label: MARKET_LABELS.hk,
    business: BUSINESS.stock,
    listType: 'STOCK_HK',
    suffixes: ['.HK'],
    clock: HK_CLOCK,
    timezone: 'Asia/Hong_Kong',
    order: 51,
    defaultTicker: '00700.HK',
    settleCurrency: 'HKD',
  }),
  stockVenue({
    id: 'infoway.cn',
    label: MARKET_LABELS.cn,
    business: BUSINESS.stock,
    listType: 'STOCK_CN',
    suffixes: ['.SH', '.SZ'],
    clock: CN_CLOCK,
    timezone: 'Asia/Shanghai',
    order: 52,
    defaultTicker: '600519.SH',
    settleCurrency: 'CNY',
  }),
  stockVenue({
    id: 'infoway.jp',
    label: MARKET_LABELS.jp,
    business: BUSINESS.japan,
    listType: 'STOCK_JP',
    suffixes: ['.JP'],
    clock: JP_CLOCK,
    timezone: 'Asia/Tokyo',
    order: 53,
    defaultTicker: '7203.JP',
    settleCurrency: 'JPY',
  }),
  stockVenue({
    id: 'infoway.in',
    label: MARKET_LABELS.in,
    business: BUSINESS.india,
    listType: 'STOCK_IN',
    suffixes: ['.IN'],
    clock: IN_CLOCK,
    timezone: 'Asia/Kolkata',
    order: 54,
    defaultTicker: 'INFY.IN',
    settleCurrency: 'INR',
  }),
  stockVenue({
    id: 'infoway.kr',
    label: MARKET_LABELS.kr,
    business: BUSINESS.korea,
    listType: 'STOCK_KS',
    suffixes: ['.KS'],
    clock: KR_CLOCK,
    timezone: 'Asia/Seoul',
    order: 55,
    defaultTicker: '005930.KS',
    settleCurrency: 'KRW',
  }),
  stockVenue({
    id: 'infoway.tw',
    label: MARKET_LABELS.tw,
    business: BUSINESS.taiwan,
    listType: 'STOCK_TW',
    suffixes: ['.TW'],
    clock: TW_CLOCK,
    timezone: 'Asia/Taipei',
    order: 56,
    defaultTicker: '2330.TW',
    settleCurrency: 'TWD',
  }),
  {
    id: 'infoway.crypto',
    display: { zh: 'Infoway 加密', en: 'Infoway Crypto' },
    description: {
      zh: '加密货币现货与以 USDT/USDC 结算的永续合约（Infoway）',
      en: 'Crypto spot and USDT/USDC-settled perpetuals (Infoway)',
    },
    assetClass: 'crypto',
    marketType: 'spot',
    order: 57,
    // 一个 curated 加密源，和 Binance / CCXT curated 一样进标的搜索；
    // 不标的话 `browsableVenueIdsOf` 会把整个源当成需要避免的长尾。
    dynamicScreen: true,
    business: BUSINESS.crypto,
    timezone: 'UTC',
    defaultInstrument: { market: 'spot', ticker: 'BTCUSDT' },
    settleCurrency: 'USDT',
    timeframes: EQUITY_TIMEFRAMES,
    markets: [
      {
        family: 'spot',
        display: { zh: '现货', en: 'Spot' },
        matches: CRYPTO_SPOT,
        rowType: 'crypto',
        listTypes: ['CRYPTO'],
        listFilter: CRYPTO_SPOT,
      },
      {
        family: 'perp',
        contract: { settle: 'USDT', margin: 'linear' },
        display: { zh: '永续（USDT）', en: 'Perpetual (USDT)' },
        matches: perpetual('USDT'),
        rowType: 'perp',
        listTypes: ['CRYPTO'],
        listFilter: perpetual('USDT'),
      },
      {
        family: 'perp',
        contract: { settle: 'USDC', margin: 'linear' },
        display: { zh: '永续（USDC）', en: 'Perpetual (USDC)' },
        matches: perpetual('USDC'),
        rowType: 'perp',
        listTypes: ['CRYPTO'],
        listFilter: perpetual('USDC'),
      },
    ],
  },
  {
    id: 'infoway.fx',
    display: { zh: 'Infoway 外汇/贵金属', en: 'Infoway FX & Metals' },
    description: {
      zh: '外汇与贵金属的目录、多周期 K 线与买卖盘口（Infoway）',
      en: 'FX and metals: catalog, multi-timeframe K-lines and depth (Infoway)',
    },
    assetClass: 'fx',
    marketType: 'fx',
    order: 58,
    business: BUSINESS.common,
    timezone: 'UTC',
    defaultInstrument: { ticker: 'EURUSD' },
    settleCurrency: 'USD',
    timeframes: FX_TIMEFRAMES,
    markets: [{
      family: 'fx',
      display: MARKET_LABELS.fx,
      matches: FOREX,
      clock: FX_CLOCK,
      rowType: 'fx',
      // 外汇与贵金属同属上游的 `common` 业务段、同一套报价语义,只是两张产品列表。
      listTypes: ['FOREX', 'METAL'],
    }],
    planes: { fx: 'fx:infoway' },
  },
]);

/** 按 id 找一份声明(测试与诊断用)。 */
export function venueSpecOf(id: string): VenueSpec | undefined {
  return VENUES.find((spec) => spec.id === id);
}
