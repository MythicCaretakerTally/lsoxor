// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 腾讯 facets:把核心的 catalog / history 翻译成腾讯的两个公开端点。
 *
 * 日/周/月走 `newfqkline/get`(前复权),分钟走 `mkline`。两个端点的主机**不同**
 * (`web.ifzq` 的日线 200、`ifzq` 的分钟 200,反过来分别 501 / 301);见
 * `shared/descriptor` 里两个 origin 的实测说明。
 *
 * `fqkline/get` 自 2026-12-01 起被腾讯 WAF 整条挡成 501(三台主机同挡),
 * 同参数的 `newfqkline/get` 仍然 200。两者的行前 6 列相同
 * (date/open/close/high/low/volume),`newfqkline` 多出的列(换手率/成交额)与 K 线无关。
 *
 * 分钟端点没有 `from/to`:它只给最近 N 根。所以分钟周期上 `query.from/to` 被忽略,
 * 这是已知限制,不是漏写 —— 假装支持历史分钟窗口会让图表在平移时显示错误的一段。
 *
 * @module dsh-invest-provider-tencent-finance/host/facets
 */

import type { Bar, CatalogFacet, FeedBar, HistoryCaps, HistoryFacet, MarketDecl, SymbolRow } from 'dsh-invest';
import { DAILY_BASE_URL, MAX_LIMIT, MINUTE_BASE_URL } from '../shared/descriptor.ts';
import { fetchWithHostFallback } from './kline-hosts.ts';
import { A_SHARE_HOLIDAYS } from './holidays.ts';
import {
  CATALOG_BASE,
  classifyTencentError,
  fetchCatalog,
  fetchEtfCatalog,
  httpStatusError,
  venueSymbolOf,
} from './catalog.ts';
import { parseTencent, utcDateOfTime, type TencentAdjust, type TencentMinute, type TencentPeriod } from './parse.ts';
import {
  tencentAshareSymbolOf,
  tencentCnIndexSymbolOf,
  tencentWorldIndexSymbolOf,
} from './symbol.ts';

/** Vela 分钟数 → 腾讯的分钟周期。 */
const MINUTE_PERIODS: Readonly<Record<string, TencentMinute>> = {
  '1m': 'm1',
  '5m': 'm5',
  '15m': 'm15',
  '30m': 'm30',
  '1h': 'm60',
};

/** Vela 的 D/W/M → 腾讯的日线周期。 */
const DAILY_PERIODS: Readonly<Record<string, TencentPeriod>> = {
  '1d': 'day',
  '1w': 'week',
  '1M': 'month',
};

/** A 股 / 场内基金的标的判定；manifest 的符号语法与 `accepts` 共用。 */
export function tencentAshareAccepts(ticker: string): boolean {
  return tencentAshareSymbolOf(ticker) !== undefined;
}

/** A 股指数的标的判定。 */
export function tencentCnIndexAccepts(ticker: string): boolean {
  return tencentCnIndexSymbolOf(ticker) !== undefined;
}

/** 港 / 美指数的标的判定。 */
export function tencentWorldIndexAccepts(ticker: string): boolean {
  return tencentWorldIndexSymbolOf(ticker) !== undefined;
}

/**
 * 腾讯的市场声明。
 * @returns 单市场（A 股 / 指数）+ 交易时钟。
 */
export function tencentMarkets(): readonly MarketDecl[] {
  return [
    {
      family: 'stock',
      display: { zh: 'A 股', en: 'A-shares' },
      symbols: { matches: tencentAshareAccepts },
      clock: {
        timezone: 'Asia/Shanghai',
        sessions: [
          { open: '09:30', close: '11:30' },
          { open: '13:00', close: '15:00' },
        ],
        auctions: [{ open: '09:15', close: '09:25' }, { open: '14:57', close: '15:00' }],
        holidays: A_SHARE_HOLIDAYS,
      },
    },
    {
      // ETF 的代码也是 sh/sz 六位，无法与股票从 ticker 上区分；两个市场都接受同一批标的，
      // 由执行器（tencent / tencent.etf）决定用哪套账本与费用。
      family: 'etf',
      // venue 级 assetClass 是 equity；这个市场要按 ETF 记账（搜索筛选、目录 slot 都读它）。
      assetClass: 'etf',
      display: { zh: '场内基金', en: 'ETFs' },
      symbols: { matches: tencentAshareAccepts },
      clock: {
        timezone: 'Asia/Shanghai',
        sessions: [
          { open: '09:30', close: '11:30' },
          { open: '13:00', close: '15:00' },
        ],
        auctions: [{ open: '09:15', close: '09:25' }, { open: '14:57', close: '15:00' }],
        holidays: A_SHARE_HOLIDAYS,
      },
    },
  ];
}

/**
 * 标的目录切面。
 *
 * 市场决定读哪个榜:`stock` 是 A 股排行,`etf` 是场内基金排行。两个榜的行都带
 * `stock_type`,但**不能互相顶替** —— 用 A 股榜填 ETF 槽位会把五千多只股票写进去。
 * @param catalogBase - 目录端点 origin（测试可换）。
 * @returns 对应市场的列表，折成 `SymbolRow`。
 */
export function tencentCatalogFacet(catalogBase: string = CATALOG_BASE): CatalogFacet {
  return {
    // 排行榜的每一行都有中文简称;湖里只有代码,声明它才能让选标列表显示名字。
    caps: { names: true },
    async list(market, port): Promise<readonly SymbolRow[]> {
      const instruments = market === 'etf'
        ? await fetchEtfCatalog(port.fetchJson, { base: catalogBase })
        : await fetchCatalog(port.fetchJson, { base: catalogBase });
      return instruments.map((instrument) => {
        const row = venueSymbolOf(instrument);
        return {
          ticker: row.ticker,
          ...(row.description === undefined ? {} : { description: row.description }),
          ...(row.type === undefined ? {} : { type: row.type }),
          ...(row.mintick === undefined ? {} : { mintick: row.mintick }),
          ...(row.price === undefined ? {} : { price: row.price }),
          ...(row.marketCap === undefined ? {} : { marketCap: row.marketCap }),
          ...(row.floatMarketCap === undefined ? {} : { floatMarketCap: row.floatMarketCap }),
          ...(row.turnover === undefined ? {} : { turnover: row.turnover }),
          ...(row.volume === undefined ? {} : { volume: row.volume }),
          ...(row.changePct === undefined ? {} : { changePct: row.changePct }),
        };
      });
    },
  };
}

/** 旧 `FeedBar` → 契约层 `Bar`（`time` → `eventTime`，`quoteVolume` → `amount`）。 */
function toBar(bar: FeedBar): Bar {
  return {
    eventTime: bar.time as Bar['eventTime'],
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    ...(bar.volume === undefined ? {} : { volume: bar.volume }),
    ...(bar.quoteVolume === undefined ? {} : { amount: bar.quoteVolume }),
  };
}

/**
 * 请求了上游不提供的分钟周期（港股 / 港美指数）。
 *
 * 核心按 `caps.timeframes` 先挡一层，这里是防直连切面的兜底；折成
 * `not-covered` 而不是 `upstream-error`，否则会被当成可重试的故障。
 */
export class TencentMinuteUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TencentMinuteUnavailableError';
  }
}

/** 历史切面的能力开关。 */
export interface TencentHistoryOptions {
  /** 是否声明分钟周期；`mkline` 只认沪深代码，港股与港美指数为 false。 */
  readonly minute?: boolean;
  /** 错误文案里的品种名。 */
  readonly label?: string;
  /**
   * 只声明 `none` 并走不复权端点。
   *
   * 指数没有除权；腾讯的 `fqkline/get` 会被 WAF 整条挡成 501，而复权端点的
   * `kline/kline` 同期 200。
   */
  readonly unadjusted?: boolean;
  /** 市场 → 可互换分组；缺省 `stock:cn`（A 股）。 */
  readonly planes?: HistoryCaps['planes'];
}

/**
 * 历史 K 线切面。
 *
 * 分钟端点只给最近 N 根（没有 from/to），这是上游限制：窗口仍按 `from/to` 过滤
 * 一次，能拿到的部分给出诚实结果；日/周/月的 URL 带真实日期区间。
 * @param dailyBaseUrl - 日/周/月 K 线 origin（测试/代理镜像可换）。
 * @param minuteBaseUrl - 分钟 K 线 origin（测试/代理镜像可换）。
 * @param symbolOf - 标的归一化；缺省 A 股 / 场内基金。
 * @param options - 分钟开关与文案里的品种名。
 * @returns 日/周/月与（可选的）分钟的统一读取面。
 */
export function tencentHistoryFacet(
  dailyBaseUrl: string = DAILY_BASE_URL,
  minuteBaseUrl: string = MINUTE_BASE_URL,
  symbolOf: (raw: string) => string | undefined = tencentAshareSymbolOf,
  options: TencentHistoryOptions = {},
): HistoryFacet {
  const minuteEnabled = options.minute !== false;
  const label = options.label ?? 'A 股';
  const caps: HistoryCaps = {
    timeframes: minuteEnabled
      ? ['1m', '5m', '15m', '30m', '1h', '1d', '1w', '1M']
      : ['1d', '1w', '1M'],
    pageSize: MAX_LIMIT,
    // `qfq` 放第一：核心按「有 none 就先取 none，否则取第 0 个」挑默认值
    // （`host/invest/project.ts`），所以顺序决定图表默认画哪种价。
    adjust: options.unadjusted === true ? ['none'] : ['qfq', 'hfq'],
    notCoveredStatus: [],
    planes: options.planes ?? { stock: 'stock:cn' },
  };
  return {
    caps,
    async fetch(q, port) {
      const symbol = symbolOf(q.series.symbol);
      if (symbol === undefined) throw new Error(`${q.series.symbol} 不是 ${label}代码。`);
      const timeframe = q.series.timeframe;
      const limit = q.limit ?? MAX_LIMIT;
      const from = q.from ?? 0;
      // 缺 `to` 表示「到此刻为止」。用 MAX_SAFE_INTEGER 会让日期格式化成
      // `+275760-09-13`(甚至 RangeError),上游直接拒。
      const to = q.to ?? Date.now();

      const minute = MINUTE_PERIODS[timeframe];
      let response: { status: number; body: unknown };
      // 分钟线没有复权参数（上游给的就是不复权价），所以只有日线分支换解析口径。
      let parsed: FeedBar[];
      if (minute !== undefined) {
        if (!minuteEnabled) {
          throw new TencentMinuteUnavailableError(`${label}没有分钟 K 线（腾讯 mkline 只支持沪深代码）。`);
        }
        response = await fetchWithHostFallback(port.fetchJson, minuteBaseUrl, 'minute',
          (host) => `${host}/appstock/app/kline/mkline?param=${symbol},${minute},,${limit}`);
        if (response.status < 200 || response.status >= 300) {
          throw httpStatusError(response.status, '腾讯 K 线');
        }
        parsed = parseTencent(response.body);
      } else {
        const period = DAILY_PERIODS[timeframe];
        if (period === undefined) throw new Error(`tencent 不支持周期 ${timeframe}。`);
        // 复权方式由查询决定。Router 的 bars 请求不带 adjust，缺省值必须与 caps 同一
        // 条规则（有 none 就 none，否则第 0 项），否则只声明 none 的指数会被判成
        // 「不支持复权方式」。
        const asked = q.series.adjust
          ?? (caps.adjust.includes('none') ? 'none' : (caps.adjust[0] ?? 'qfq'));
        if (!caps.adjust.includes(asked)) {
          throw new Error(`tencent 不支持复权方式 ${asked}。`);
        }
        const adjust: TencentAdjust = asked;
        const fromDate = utcDateOfTime(from);
        const toDate = utcDateOfTime(to);
        // `none` 走另一个端点：`fqkline/get` 被 WAF 挡成 501 时 `kline/kline` 仍可用。
        // `qfq` / `hfq` 原样进 URL；`none` 的复权段是空串。
        const upstream = adjust === 'none' ? '' : adjust;
        response = await fetchWithHostFallback(port.fetchJson, dailyBaseUrl, 'daily',
          (host) => (adjust === 'none'
            ? `${host}/appstock/app/kline/kline?param=${symbol},${period},${fromDate},${toDate},${limit}`
            : `${host}/appstock/app/newfqkline/get?param=${symbol},${period},${fromDate},${toDate},${limit},${upstream}`));
        if (response.status < 200 || response.status >= 300) {
          throw httpStatusError(response.status, '腾讯 K 线');
        }
        parsed = parseTencent(response.body, adjust);
      }
      const inside = parsed.filter((bar) => bar.time >= from && bar.time <= to);
      const sliced = inside.length > limit ? inside.slice(inside.length - limit) : inside;
      return { bars: sliced.map(toBar) };
    },
    classifyError(error) {
      if (error instanceof TencentMinuteUnavailableError) return 'not-covered';
      return classifyTencentError(error);
    },
  };
}
