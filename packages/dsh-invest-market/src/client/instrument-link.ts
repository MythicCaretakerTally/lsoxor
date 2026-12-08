/**
 * 行情页 → 标的详情的身份映射。
 *
 * 行情页拿到的是「指数 id / 榜单行」，详情页要的是 `venue:ticker`。这一层只做
 * 映射，不发请求、不判断能不能打开 —— 打开动作由核心的 `instrumentDetail` 决定。
 *
 * @module dsh-invest-market/client/instrument-link
 */

import type { GlobalAssetId, IndexId } from './market-data.ts';

/** 四个 A 股指数的腾讯 ticker（与 `tencent:index-quotes` 的载荷一致）。 */
export const INDEX_TICKERS: Readonly<Record<IndexId, string>> = {
  sse: 'sh000001',
  szse: 'sz399001',
  chinext: 'sz399006',
  star50: 'sh000680',
};

/** 全球资产里唯一能在 A 股详情页打开的（其余市场没有对应 venue）。 */
export const GLOBAL_INDEX_TICKER: Partial<Record<GlobalAssetId, string>> = {
  sse: 'sh000001',
};

/**
 * 全球指数 → 腾讯指数代码（`tencent.index.world` venue）。
 *
 * 腾讯 fqkline 实测有 K 线的六个指数；日经/富时/DAX/CAC 没有，改走东财的
 * `eastmoney.index.world`（`100.<CODE>`），两组合起来九个都有图。
 */
export const TENCENT_GLOBAL_INDEX: Readonly<Record<string, string>> = {
  hsi: 'hkHSI',
  hscei: 'hkHSCEI',
  hstech: 'hkHSTECH',
  sp500: 'usINX',
  nasdaq: 'usIXIC',
  dji: 'usDJI',
};

/**
 * 全球指数 → 东财 `100.` 代码（腾讯没有的那四个）。
 *
 * 代码是东财自己的写法，不是行情快照里的 id：`dax` 对应 `GDAXI`、`cac` 对应
 * `FCHI`。写错不会报「找不到」——`push2his` 会回 `data: null`，图上是空白。
 */
export const EASTMONEY_WORLD_INDEX: Readonly<Record<string, string>> = {
  nikkei: 'N225',
  ftse: 'FTSE',
  dax: 'GDAXI',
  cac: 'FCHI',
};

/** 腾讯指数代码 → 全球指数 id（TENCENT_GLOBAL_INDEX 的反表）。 */
const GLOBAL_INDEX_OF_TENCENT: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(TENCENT_GLOBAL_INDEX).map(([id, code]) => [code.toUpperCase(), id]),
);

/** 东财全球指数代码 → 全球指数 id（EASTMONEY_WORLD_INDEX 的反表）。 */
const GLOBAL_INDEX_OF_EASTMONEY: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(EASTMONEY_WORLD_INDEX).map(([id, code]) => [code.toUpperCase(), id]),
);

/**
 * 全球指数 → 详情 target。
 *
 * 三个来源：腾讯有图的六个、东财有图的四个、以及只有新浪报价的兜底。
 * 前两者带上 `venue/ticker`：详情页拿到的就是结构，不必再拆 id。兜底那支只有
 * 新浪报价，用 `sina.world-indices` 作为 detail-only venue，ticker 是资产 id。
 * @param id - `sina:world-indices` 的资产 id。
 * @returns `{ venue, ticker, template }`；六+四之外走 quote-only。
 */
export function worldIndexTargetOf(id: string): {
  readonly venue: string;
  readonly ticker: string;
  readonly template: string;
} {
  const tencent = TENCENT_GLOBAL_INDEX[id];
  if (tencent !== undefined) {
    return { venue: 'tencent.index.world', ticker: tencent, template: 'market:index' };
  }
  const eastmoney = EASTMONEY_WORLD_INDEX[id];
  if (eastmoney !== undefined) {
    return { venue: 'eastmoney.index.world', ticker: eastmoney, template: 'market:index' };
  }
  return { venue: 'sina.world-indices', ticker: id, template: 'market:quote' };
}

/**
 * 详情 target → 全球指数 id。
 *
 * 只读结构字段：quote-only 页用 `sina.world-indices`，有 K 线的页用腾讯/东财的
 * venue 与反表。
 * @param target - 结构化 target。
 * @returns 全球指数 id；不是全球指数时 undefined。
 */
export function worldIndexIdOf(target: InstrumentTargetLike): string | undefined {
  const parts = venueTickerOf(target);
  if (parts === undefined) return undefined;
  const { venue, ticker } = parts;
  if (venue === 'sina.world-indices') return ticker;
  if (venue === 'tencent.index' || venue === 'tencent.index.world') {
    return GLOBAL_INDEX_OF_TENCENT[ticker.toUpperCase()];
  }
  if (venue === 'eastmoney.index.world' || venue === 'eastmoney.world') {
    return GLOBAL_INDEX_OF_EASTMONEY[ticker.toUpperCase()];
  }
  return undefined;
}


/** 构造函数产出的结构化目标。 */
export interface InstrumentTargetRef {
  readonly venue: string;
  readonly ticker: string;
}

/**
 * A 股 ETF 代码 → 腾讯 venue 的标的。
 *
 * 明明有东财 ETF venue，为什么用腾讯：ETF 页的图表走的是 `history` 切面，
 * 东财 push2his 在部分网络下会 socket hang up（详情页只剩「Loading candles」），
 * 腾讯的 fqkline 对场内基金稳定可用。ETF 持仓/期权/资金流 tab 仍按代码走
 * 东财/理杏仁的 dataset，不依赖这个 venue。
 * @param code - 6 位场内代码。
 * @returns `{ venue: 'tencent', ticker: 'sh510300' }`；不是 6 位代码时 undefined。
 */
export function etfInstrumentOf(code: string): InstrumentTargetRef | undefined {
  if (!/^\d{6}$/.test(code)) return undefined;
  const ticker = code.startsWith('5') ? `sh${code}` : `sz${code}`;
  return { venue: 'tencent', ticker };
}

/** 详情 target 里与身份有关的最小形状。 */
export interface InstrumentTargetLike {
  readonly venue?: string;
  readonly ticker?: string;
  readonly market?: string;
}

/** 结构化 venue/ticker；缺一个就 undefined。 */
function venueTickerOf(target: InstrumentTargetLike): { readonly venue: string; readonly ticker: string } | undefined {
  const venue = target.venue?.trim().toLowerCase() ?? '';
  const ticker = target.ticker?.trim() ?? '';
  return venue === '' || ticker === '' ? undefined : { venue, ticker };
}

/**
 * 指数 ticker → 6 位指数代码。
 *
 * 只认显式市场前缀：`sh000001` 与 `sz399001` 的前缀是身份的一部分，裸 6 位里
 * `000001` 既可能是上证指数也可能是平安银行 —— 猜错会把指数页画成个股。
 * @param target - 结构化目标。
 * @returns 6 位代码；不是沪深指数时 undefined。
 */
export function indexCodeOfInstrument(target: InstrumentTargetLike): string | undefined {
  const parts = venueTickerOf(target);
  if (parts === undefined) return undefined;
  const { venue, ticker } = parts;
  if (venue === 'eastmoney.index' && /^\d{6}$/.test(ticker)) return ticker;
  if (/^sh0\d{5}$/.test(ticker)) return ticker.slice(2);
  if (/^sz399\d{3}$/.test(ticker)) return ticker.slice(2);
  return undefined;
}

/**
 * 板块详情 target → `BK` 代码。
 * @param target - 结构化目标。
 * @returns `BK` 开头 4 位数字；不是板块时 undefined。
 */
export function boardCodeOfInstrument(target: InstrumentTargetLike): string | undefined {
  const parts = venueTickerOf(target);
  if (parts === undefined) return undefined;
  const ticker = parts.ticker.toUpperCase();
  if (parts.venue === 'eastmoney.board' && /^BK\d{4}$/.test(ticker)) return ticker;
  return undefined;
}

/**
 * 成分股代码 → 腾讯 ticker。
 * @param code - 6 位证券代码。
 * @param market - 东财的 `f13`（1 沪 / 0 深）。
 * @returns `sh600519` / `sz000001` 一类。
 */
export function tencentTickerOfConstituent(code: string, market: number | undefined): string {
  if (market === 1) return `sh${code}`;
  if (market === 0) return `sz${code}`;
  return code.startsWith('6') ? `sh${code}` : `sz${code}`;
}

/**
 * 成分股/持仓行 → 腾讯 ticker（沪深京）。
 *
 * 比 {@link tencentTickerOfConstituent} 多认两件事：官方来源给的交易所原名
 * （`上海证券交易所`），以及 4/8 开头的北交所代码。ETF 持仓行没有 market 字段，
 * 只能靠代码前缀推 —— 用旧函数会把北交所写成深市。
 * @param row - 至少要 code；有 market/exchange 时优先用它们。
 * @returns `sh600519` 一类；不是 6 位 A 股代码时 undefined。
 */
export function tickerOfConstituent(row: {
  readonly code: string;
  readonly market?: number;
  readonly exchange?: string;
}): string | undefined {
  if (!/^\d{6}$/.test(row.code)) return undefined;
  const exchange = row.exchange ?? '';
  if (exchange.includes('上海')) return `sh${row.code}`;
  if (exchange.includes('深圳')) return `sz${row.code}`;
  if (exchange.includes('北京')) return `bj${row.code}`;
  if (row.market === 1) return `sh${row.code}`;
  if (row.market === 0) return `sz${row.code}`;
  if (/^[48]/.test(row.code)) return `bj${row.code}`;
  if (/^[69]/.test(row.code)) return `sh${row.code}`;
  if (/^[023]/.test(row.code)) return `sz${row.code}`;
  return undefined;
}

/** A 股/场内基金的 6 位代码（可带 sh/sz/bj 前缀）。 */
const A_SHARE_CODE = /^(?:sh|sz|bj)?\d{6}$/i;

/**
 * 详情 target → A 股数据集的参数。
 *
 * 只透传 target 自己的 venue/ticker，**不**拼另一个 venue 的 id：交易所轴（沪/深/北）
 * 是数据提供方的代码规则，由它在数据集里认（`secidOfStock` 用 `venueOfCode`）。
 * 这里只回答「这只标的看起来是不是 A 股」，用于决定 tab 的提示文案。
 * @param target - 详情标的（venue + 源侧 ticker）。
 * @returns 数据集参数；不是 A 股代码时 undefined。
 */
export function aShareParamsOf(target: { readonly venue?: string; readonly ticker?: string }): { venue: string; ticker: string } | undefined {
  const ticker = target.ticker?.trim() ?? '';
  if (!A_SHARE_CODE.test(ticker)) return undefined;
  const venue = target.venue?.trim() ?? '';
  // 指数/板块的代码也是 6 位：venue 不像个股/ETF 时不认。
  if (!isAShareEquityVenue(venue)) return undefined;
  return { venue, ticker };
}

/** 个股/ETF 的 venue（A 股行情源）；指数、板块、全球指数不在这里。 */
function isAShareEquityVenue(venue: string): boolean {
  return venue === '' || venue === 'sse' || venue === 'szse' || venue === 'eastmoney' || venue === 'tencent'
    || /^eastmoney\.(?:sh|sz|bj)\.(?:stock|etf)$/.test(venue);
}

/**
 * 理杏仁的个股口径：市场 + 代码。
 *
 * 三个来源三种写法，归一后才交给 dataset：
 *  · A 股（东财/腾讯）→ `cn` + 6 位；
 *  · 长桥 `700.HK` / `AAPL.US` → `hk` / `us`（港股补零交给 provider，它认得 `700`）；
 *  · FMP `fmp:stock:AAPL` → `us`。
 */
export interface LixingerCompanyRef {
  readonly market: 'cn' | 'hk' | 'us';
  readonly ticker: string;
}

/**
 * 详情 target → 理杏仁能查的个股。
 * @param target - 结构化目标。
 * @returns 市场与代码；不是 A 股/港股/美股个股时 undefined。
 */
export function lixingerCompanyOf(target: InstrumentTargetLike): LixingerCompanyRef | undefined {
  const parts = venueTickerOf(target);
  if (parts === undefined) return undefined;
  const { venue, ticker } = parts;
  if (venue === 'longbridge') {
    const match = /^([A-Za-z0-9.-]{1,20})\.(HK|US)$/i.exec(ticker);
    if (match === null) return undefined;
    const code = (match[1] ?? '').toUpperCase();
    return match[2]?.toUpperCase() === 'HK'
      ? { market: 'hk', ticker: code }
      : { market: 'us', ticker: code };
  }
  if (venue === 'fmp') {
    const symbol = ticker.replace(/^stock:/i, '').toUpperCase();
    return /^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol) ? { market: 'us', ticker: symbol } : undefined;
  }
  /*
   * A 股只取 6 位代码（理杏仁的参数就是它），不做 venue 映射。venue 仍要过一遍：
   * 指数/板块的 6 位代码不是个股，给出去会让基本面 tab 拉一个不存在的公司。
   */
  if (!isAShareEquityVenue(venue)) return undefined;
  const bare = /^(?:sh|sz|bj)?(\d{6})$/i.exec(ticker)?.[1];
  return bare === undefined ? undefined : { market: 'cn', ticker: bare };
}

/** ETF 持仓槽位的身份；具体 source 由 `instrument:etf-holdings` 场景选。 */
export interface EtfHoldingsRef {
  readonly market: 'cn' | 'us';
  readonly ticker: string;
  readonly venue?: string;
}

/**
 * 详情 target → ETF 持仓来源。
 *
 * 只返回槽位身份（市场 + 代码）；A 股/美股的 dataset 候选由场景选源器决定。
 * @param target - 结构化目标。
 * @returns 市场 + ticker；不是 ETF 时 undefined。
 */
export function etfHoldingsOf(target: { readonly venue?: string; readonly ticker?: string }): EtfHoldingsRef | undefined {
  const venue = (target.venue ?? '').trim().toLowerCase();
  const ticker = (target.ticker ?? '').trim().toUpperCase();
  /*
   * 场内基金的详情页可能由腾讯/上交所/深交所画 K 线，持仓数据只有东财有。交易所轴
   * 不在这里判：数据集只认 6 位代码，venue 原样透传（它不参与查询）。
   */
  const bare = /^(?:sh|sz|bj)?(\d{6})$/i.exec(ticker)?.[1];
  if (bare !== undefined) {
    /*
     * 场内基金的代码段（5/15/16/18）或 ETF 专属 venue 才走这张表：股票详情不该
     * 出现「ETF 持仓」tab（天天基金按股票代码查不到成分）。
     */
    const fundCode = /^(?:5|15|16|18)/.test(bare);
    const etfVenue = /\.etf$/.test(venue) || venue === 'sse' || venue === 'szse';
    if (!fundCode && !etfVenue) return undefined;
    return { market: 'cn', ticker: bare, ...(venue === '' ? {} : { venue }) };
  }
  if (venue === 'fmp' && /^[A-Z0-9.^-]{1,16}$/.test(ticker)) {
    return { market: 'us', ticker, venue: 'fmp' };
  }
  return undefined;
}

/**
 * 全球资产 target → `sina:global` 的 id。
 *
 * `sina-global:<id>` 的结构形态就是 venue=`sina-global`、ticker=`<id>`。
 */
export function globalIdOf(target: InstrumentTargetLike): string | undefined {
  const parts = venueTickerOf(target);
  return parts?.venue === 'sina-global' ? parts.ticker : undefined;
}

/** 新浪期权支持的 ETF 标的。 */
const OPTION_UNDERLYINGS = new Set(['510050', '510300', '588000', '510500']);

/** ETF target → 期权标的代码。 */
export function optionUnderlyingOf(target: Pick<InstrumentTargetLike, 'ticker'>): string | undefined {
  const ticker = target.ticker?.trim().toUpperCase() ?? '';
  return /^\d{6}$/.test(ticker) && OPTION_UNDERLYINGS.has(ticker) ? ticker : undefined;
}

/** 期货 / 贵金属 → `sina.futures` 的标的。 */
export function futuresInstrumentOf(id: string): InstrumentTargetRef {
  return { venue: 'sina.futures', ticker: id };
}

/**
 * 可转债代码 → 东财股票 venue 的标的。
 *
 * 转债在交易所里就是「股票」那一栏的证券：沪市 `11xxxx`、深市 `12xxxx`。用它
 * 而不是新造一个 `eastmoney.cb` venue，是因为东财的 stock venue 本来就认这两段
 * 代码（`segmentsOf('eastmoney.sh.stock')` 含 `11`、深市含 `12`），K 线的 secid
 * 也正是 `1.<code>` / `0.<code>`。
 * @param code - 6 位转债代码。
 * @returns `{ venue, ticker }`；不是转债代码时 undefined。
 */
export function convertibleInstrumentOf(code: string): InstrumentTargetRef | undefined {
  if (!/^\d{6}$/.test(code)) return undefined;
  if (code.startsWith('11')) {
    return { venue: 'eastmoney.sh.stock', ticker: code };
  }
  if (code.startsWith('12')) {
    return { venue: 'eastmoney.sz.stock', ticker: code };
  }
  return undefined;
}


/** 港股 5 位代码 → `eastmoney.hk.stock` 的标的。 */
export function hkStockInstrumentOf(id: string): InstrumentTargetRef | undefined {
  const text = id.trim();
  return /^\d{5}$/.test(text)
    ? { venue: 'eastmoney.hk.stock', ticker: text }
    : undefined;
}

/** 美股代码 → `eastmoney.us.stock` 的标的（统一大写）。 */
export function usStockInstrumentOf(id: string): InstrumentTargetRef | undefined {
  const text = id.trim().toUpperCase();
  return /^[A-Z][A-Z0-9.-]{0,9}$/.test(text)
    ? { venue: 'eastmoney.us.stock', ticker: text }
    : undefined;
}
