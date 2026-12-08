// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 东方财富源的身份与出厂参数。
 *
 * 这些字符串同时出现在三处:注册表 id、`/data/:venue/bars` 的 venue、
 * 图表标的 `EASTMONEY` 的前半段。只留一份字面量。
 *
 * @module dsh-invest-provider-eastmoney/shared/descriptor
 */

import type { LocalizedText } from 'dsh-invest';

/** 交易所 × 品种 = 一个市场；id 形如 `eastmoney.sh.etf`（对齐 ccxt 的 `ccxt.<exchange>`）。 */
export type EastmoneyVenueId =
  | 'eastmoney.sh.etf'
  | 'eastmoney.sh.stock'
  | 'eastmoney.sz.etf'
  | 'eastmoney.sz.stock'
  | 'eastmoney.bj.stock';

/** 一个 venue 的声明：交易所 + 品种 + secid 市场号。 */
export interface EastmoneyVenueDecl {
  readonly id: EastmoneyVenueId;
  /** 交易所。 */
  readonly exchange: 'sh' | 'sz' | 'bj';
  /** 东财的 secid 市场号：1 = 沪市，0 = 深市（北交所也走 0）。 */
  readonly market: 0 | 1;
  /** 品种：场内基金或股票。 */
  readonly marketType: 'etf' | 'stock';
  /** 目录的板块过滤器（东财 clist 的 `fs`）。 */
  readonly fs: string;
  readonly display: LocalizedText;
  readonly description: LocalizedText;
}

/** 五个市场各一个 venue；顺序即注册顺序。 */
export const VENUES: readonly EastmoneyVenueDecl[] = [
  {
    id: 'eastmoney.sh.etf',
    fs: 'b:MK0021,b:MK0023',
    exchange: 'sh',
    market: 1,
    marketType: 'etf',
    display: { zh: '东方财富·沪市 ETF', en: 'Eastmoney · Shanghai ETFs' },
    description: { zh: '沪市场内基金的目录与前复权 K 线', en: 'Shanghai listed funds: catalog and forward-adjusted K-lines' },
  },
  {
    id: 'eastmoney.sh.stock',
    fs: 'm:1+t:2,m:1+t:23',
    exchange: 'sh',
    market: 1,
    marketType: 'stock',
    display: { zh: '东方财富·沪市股票', en: 'Eastmoney · Shanghai stocks' },
    description: { zh: '沪市股票与债券的目录与前复权 K 线', en: 'Shanghai stocks and bonds: catalog and forward-adjusted K-lines' },
  },
  {
    id: 'eastmoney.sz.etf',
    fs: 'b:MK0022,b:MK0024',
    exchange: 'sz',
    market: 0,
    marketType: 'etf',
    display: { zh: '东方财富·深市 ETF', en: 'Eastmoney · Shenzhen ETFs' },
    description: { zh: '深市场内基金的目录与前复权 K 线', en: 'Shenzhen listed funds: catalog and forward-adjusted K-lines' },
  },
  {
    id: 'eastmoney.sz.stock',
    fs: 'm:0+t:6,m:0+t:80',
    exchange: 'sz',
    market: 0,
    marketType: 'stock',
    display: { zh: '东方财富·深市股票', en: 'Eastmoney · Shenzhen stocks' },
    description: { zh: '深市股票与债券的目录与前复权 K 线', en: 'Shenzhen stocks and bonds: catalog and forward-adjusted K-lines' },
  },
  {
    id: 'eastmoney.bj.stock',
    fs: 'm:0+t:81+s:2048',
    exchange: 'bj',
    market: 0,
    marketType: 'stock',
    display: { zh: '东方财富·北交所', en: 'Eastmoney · Beijing' },
    description: { zh: '北交所股票的目录与前复权 K 线', en: 'Beijing Stock Exchange stocks: catalog and forward-adjusted K-lines' },
  },
];

/**
 * venue id → 声明。
 * @param id - venue id（或旧的 `eastmoney.<exchange>`）。
 * @returns 声明；不认识时为 undefined。
 */
export function venueDeclOf(id: string): EastmoneyVenueDecl | undefined {
  return VENUES.find((venue) => venue.id === id);
}

/**
 * 代码 → venue（卡片/搜索打开详情时拼 instrument id）。
 *
 * `5/15/16/18` 是先于市场判断的基金段：沪市 `5` 归 `.sh.etf`，深市 `15/16/18`
 * 归 `.sz.etf`；`4/8` 归北交所股票；其余沪/深段归股票。
 * @param code - 裸 6 位代码（或带 sh/sz 前缀）。
 * @returns venue；不认识时为 undefined。
 */
export function venueOfCode(code: string): EastmoneyVenueId | undefined {
  const text = code.trim().toLowerCase();
  const bare = /^(?:sh|sz)?(\d{6})$/.exec(text)?.[1] ?? text;
  if (/^92/.test(bare)) return 'eastmoney.bj.stock';
  if (/^5/.test(bare)) return 'eastmoney.sh.etf';
  if (/^(15|16|18)/.test(bare)) return 'eastmoney.sz.etf';
  if (/^(6|9|11|12)/.test(bare)) return 'eastmoney.sh.stock';
  if (/^(4|8)/.test(bare)) return 'eastmoney.bj.stock';
  if (/^(0|2|3|13)/.test(bare)) return 'eastmoney.sz.stock';
  return undefined;
}

/**
 * 卡片行的 ticker → 结构化打开目标。
 *
 * 只给 venue + 源侧 ticker；展示用的 row id 由调用方用 ticker。
 * @param ticker - 上游行的 ticker。
 * @returns 能认出的 `venue` + 源侧 `ticker`。
 */
export interface InstrumentRowTarget {
  readonly venue?: string;
  readonly ticker: string;
}

export function instrumentTargetOf(ticker: string): InstrumentRowTarget {
  const text = ticker.trim().toLowerCase();
  const bare = /^(?:sh|sz)?(\d{6})$/.exec(text)?.[1] ?? text;
  const venue = venueOfCode(bare);
  return venue === undefined
    ? { ticker: text }
    : { venue, ticker: bare };
}

/** 注册表 / venue id。不能带连字符:Vela 的 provider 段只认 `[A-Za-z0-9_.]`。 */
export const SOURCE_ID = 'eastmoney';

/** 设置页显示名(双语)。 */
export const SOURCE_LABEL = { zh: '东方财富 ETF', en: 'Eastmoney ETFs' } as const;

/** 详情 provider 的来源名（不含 ETF 限定）。 */
export const DETAIL_LABEL = { zh: '东方财富', en: 'Eastmoney' } as const;

/** 一句话说明(设置页的插件数据源列表读它)。 */
export const SOURCE_DESCRIPTION = {
  zh: '场内 ETF 目录 + 前复权 K 线(日/周/月/分钟)',
  en: 'Listed-ETF catalog + forward-adjusted K-lines (daily/weekly/monthly/intraday)',
} as const;

/**
 * 单次请求的根数上限。
 *
 * 这是给核心的「我最多要多少根」,不是上游的保证:东财的 `lmt` 实测被忽略
 * (2026-11-02:`lmt=1` 仍回全量 5271 根),所以真正限住响应的是 `from/to` 折出的
 * `beg/end` 窗口。上限对齐核心的传输层 5000,避免调用方以为能一次要更多。
 */
export const MAX_LIMIT = 5000;

/** K 线端点 origin(行情数据)。 */
export const KLINE_BASE = 'https://push2his.eastmoney.com';

/**
 * 目录端点 origin(与 K 线不同主机,别合并)。
 *
 * 主站 `push2` 在部分网络下会**连接直接失败**(实测本机 `curl (52) Empty reply`),
 * 而东财的编号镜像回的是同一份数据 —— 所以目录按 {@link CATALOG_HOSTS} 顺序退,
 * 退成功的那台在本次进程内记住(见 `host/catalog.ts` 的 `fetchCatalog`)。
 */
export const CATALOG_BASE = 'https://push2.eastmoney.com';

/** 目录主机候选:主站在前,镜像在后。顺序即回退顺序。 */
export const CATALOG_HOSTS = [
  CATALOG_BASE,
  'https://84.push2.eastmoney.com',
  'https://82.push2.eastmoney.com',
  'https://1.push2.eastmoney.com',
] as const;

/**
 * 目录端点固定参数里的 `ut`:东财各个前端写死的公开令牌。
 *
 * 缺它时接口回空 JSON(200 + 没有 `data`),表现是「列表能拉到、一条也没有」——
 * 所以它和路径一样是常量,不是可选参数。
 */
export const CATALOG_UT = 'bd1d9ddb04089700cf9c27f6f7426281';

/** K 线端点固定参数里的 `ut`(与目录那个不是同一个)。 */
export const KLINE_UT = 'fa5fd1943c7b386f172d6893dbfba10b';

/**
 * 场内 ETF 的板块过滤器(`fs`)。
 *
 * 四个 `MK` 板块分别是沪市 ETF、深市 ETF、沪市 LOF、深市 LOF。只认这四个,
 * 是因为本包只承诺「场内 ETF」;把 `fs` 放给用户改会让 `type` 与目录不一致。
 */
export const CATALOG_FS = 'b:MK0021,b:MK0022,b:MK0023,b:MK0024';
