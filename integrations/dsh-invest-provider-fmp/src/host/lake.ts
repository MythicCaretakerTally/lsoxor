// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * FMP 美股行情湖驱动。
 *
 * 湖是**历史**存储:它按 `[from, to]` 一页页回填,并要求驱动给出确定区间内的
 * 已收线 K 线。FMP 只有 EOD 能表达日期区间(盘中端点要付费订阅,而且粒度过细),
 * 所以这个驱动**只声明日线**(`1d`) —— 别的周期直接报错,让订阅页看到一句可读
 * 失败,而不是安静地反复拉同一段。
 *
 * @module dsh-invest-provider-fmp/host/lake
 */

import type {
  BarPage,
  BarRequest,
  BarSource,
  FetchJson,
  InstrumentFile,
  Timeframe,
  VenueErrorKind,
} from 'dsh-invest';
import {
  API_BASE,
  LAKE_MARKET_TYPE,
  SOURCE_ID,
} from '../shared/descriptor.ts';
import type { FmpAuth } from './auth.ts';
import { loadCatalog, type CatalogEntry } from './catalog.ts';
import { chunkRanges, fetchDailyBars } from './daily.ts';
import { classifyFmpLakeError } from './errors.ts';
import { bar, timeframeMs, type Bar } from './lake-types.ts';
import { US_STOCK_CALENDAR } from '../shared/calendar.ts';
import { fmpSymbolOf } from './symbol.ts';
import { parseIntraday } from './parse.ts';
import { intradayUrl } from './url.ts';

/**
 * 美股收盘时间的最坏情况:16:00 EST = 21:00 UTC(夏令时下是 20:00 UTC)。
 *
 * 用最坏情况而不是精确值:它只会让「这根已收线」晚一小时入库,不会把一根还在
 * 形成的日线写进湖(那根会在盘中被反复改写,回测会看到未来数据)。
 */
const DAILY_CLOSE_OFFSET_MS = 21 * 60 * 60 * 1000;

/**
 * 湖驱动的速率上限:每分钟 20 次。
 *
 * 免费订阅是 250 次/**天**(不是分钟),所以约束实际在用户那边:订阅多少只票、
 * 每天几家。20/min 对 FMP 的付费档(300+/min)是保守值,也让一次 200 只的回填
 * 至少摊到 10 分钟,不至于在几分钟内把免费额度打光。
 */
export const WEIGHT_PER_MINUTE = 20;

/** 造驱动的入参。 */
export interface FmpDriverOptions {
  /** 凭据解析器。 */
  readonly auth: FmpAuth;
  /** 端点 origin(测试可换)。 */
  readonly base?: string;
  /** 时钟(测试注入)。 */
  readonly now?: () => number;
  /**
   * 是否回填盘中周期(注册期读一次;付费订阅才该打开)。
   *
   * 与 `FmpVenueOptions.intraday` 同一个开关:湖声明的周期必须与 venue 的
   * `timeframes` 一致,否则订阅页会出现「能选但没有驱动认领」的格子。
   */
  readonly intraday?: boolean;
}

/**
 * 湖的分钟周期 → FMP 路径段。
 *
 * 只有 venue 支持的那 6 档:FMP 的 `historical-chart` 没有 2h/6h/8h/12h 的
 * 路径,写进来就是「点了就报错」的档位。
 */
const INTRADAY_SEGMENTS: Readonly<Partial<Record<Timeframe, string>>> = {
  '1m': '1min',
  '5m': '5min',
  '15m': '15min',
  '30m': '30min',
  '1h': '1hour',
  '4h': '4hour',
};

/** 打开 intraday 时湖声明的周期表。 */
const INTRADAY_TIMEFRAMES: readonly Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d'];

/** 目录行 → `instrument.json`。 */
function instrumentOf(entry: CatalogEntry): InstrumentFile {
  return {
    schemaVersion: 1,
    venue: SOURCE_ID,
    marketType: LAKE_MARKET_TYPE,
    symbol: entry.ticker,
    status: 'TRADING',
    // 美股/ETF 的最小价格变动是 0.01 美元。
    tickSize: 0.01,
    listings: [{ validFrom: 0 }],
  };
}

/**
 * 造 FMP 美股湖驱动。
 * @param http - 核心的出站面(已按工作区代理/超时配置)。
 * @param options - 凭据与时钟。
 * @returns `BarSource`。
 */
export function createFmpDriver(http: FetchJson, options: FmpDriverOptions): BarSource & { readonly timeframes: readonly Timeframe[] } {
  const base = options.base ?? API_BASE;
  const now = options.now ?? (() => Date.now());

  return {
    id: SOURCE_ID,
    marketTypes: [LAKE_MARKET_TYPE],
    kinds: ['trade'],
    // /markets 从这里读周期；没开 intraday 时不能让它显示 11 档。
    timeframes: options.intraday === true ? INTRADAY_TIMEFRAMES : ['1d'],
    // 湖的日历要求周末显式休市；没有它会排出周六周日的回填。
    calendar: US_STOCK_CALENDAR,
    /*
     * 一次 `fetchBars` 可能拆成多块上游请求(见 host/daily.ts),令牌桶按块计费 ——
     * 否则「一次读 4 年」在限速器眼里只是一次请求,限速就形同虚设。
     */
    limits: {
      weightPerMinute: WEIGHT_PER_MINUTE,
      cost: (request) => request.tf === '1d'
        ? Math.max(1, chunkRanges(request.from, request.to).length)
        : 1,
    },

    async listInstruments(): Promise<readonly InstrumentFile[]> {
      const apiKey = await options.auth.resolve();
      const entries = await loadCatalog({ http, apiKey, base });
      return entries.map(instrumentOf);
    },

    async fetchBars(request: BarRequest): Promise<BarPage> {
      if (request.kind !== 'trade') {
        throw new TypeError(`fmp: 湖驱动只支持 trade,收到 ${request.kind}`);
      }
      const symbol = fmpSymbolOf(request.symbol);
      if (symbol === undefined) throw new TypeError(`fmp: ${request.symbol} 不是 FMP 代码。`);

      // 盘中周期:一次请求就是一段窗口,按周期长度裁掉还没收线的那根。
      if (request.tf !== '1d') {
        const segment = INTRADAY_SEGMENTS[request.tf];
        if (segment === undefined || options.intraday !== true) {
          throw new TypeError(`fmp: 湖驱动不支持 ${request.tf}（intraday 未打开或该周期没有上游段）。`);
        }
        const response = await http(
          intradayUrl(segment, symbol, request.from, request.to, base),
          { headers: { apikey: await options.auth.resolve() } },
        );
        if (response.status === 402) {
          throw new Error('FMP 盘中 K 线需要付费订阅(HTTP 402)。');
        }
        if (response.status < 200 || response.status >= 300) {
          throw Object.assign(new Error(`FMP 盘中 K 线返回 HTTP ${response.status}。`), { status: response.status });
        }
        const tfMs = timeframeMs(request.tf);
        const closedAt = now();
        const records = parseIntraday(response.body)
          .filter((feedBar) => feedBar.time >= request.from && feedBar.time <= request.to)
          .filter((feedBar) => feedBar.time + tfMs <= closedAt)
          .slice(0, Math.max(1, Math.floor(request.limit)))
          .map((feedBar) => bar(
            feedBar.time,
            feedBar.open,
            feedBar.high,
            feedBar.low,
            feedBar.close,
            feedBar.volume,
            feedBar.quoteVolume,
          ));
        const lastIntraday = records.at(-1);
        return {
          records,
          ...(lastIntraday === undefined ? {} : { nextFrom: lastIntraday.eventTime + tfMs }),
        };
      }

      /*
       * 与 venue 用同一条分块读取:湖的 `limit` 最多 1500,一次拉完同样会贴到
       * 核心 10s 的单请求超时上。
       */
      const feedBars = await fetchDailyBars({
        http,
        apiKey: await options.auth.resolve(),
        symbol,
        from: request.from,
        to: request.to,
        base,
      });

      const at = now();
      const records: Bar[] = [];
      for (const feedBar of feedBars) {
        // 上游按 from/to 已经裁过一次;这里再按请求区间裁(它只按日期取整)。
        if (feedBar.time < request.from || feedBar.time > request.to) continue;
        // 湖只存已收线的 bar。
        if (feedBar.time + DAILY_CLOSE_OFFSET_MS > at) continue;
        records.push(bar(
          feedBar.time,
          feedBar.open,
          feedBar.high,
          feedBar.low,
          feedBar.close,
          feedBar.volume,
          feedBar.quoteVolume,
        ));
      }
      const last = records.at(-1);
      return {
        records,
        ...(last === undefined ? {} : { nextFrom: last.eventTime + timeframeMs('1d') }),
      };
    },

    classifyError(error: unknown): VenueErrorKind {
      return classifyFmpLakeError(error);
    },
  };
}
