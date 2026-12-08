// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 长桥港股/美股 K 线 venue。
 *
 * 数据走官方 SDK 的 **HTTP transport**:`POST /quote/history-candlesticks`
 * (`longbridge/openapi` @ main 的 `rust/src/quote/cmd_code.rs:101` 与
 * `quote/context.rs:381`)。分钟级按日期+分钟锚点向前翻,日线及以上按日期区间取;
 * 两种写法对应 HostFeed 的 `from/to` 窗口的不同形态。`/quote/candlesticks` 只会
 * 给「最新 N 根」,拿它补历史会让图表永远停在同一天。
 *
 * **凭据只来自环境变量**:核心的 `Venue` 契约没有账户参数,交易所 Key 派生的
 * venue 也拿不到 secret(见 `shared/descriptor.ts` 的说明)。所以行情与设置页
 * 的交易连接是两条独立的凭据来源;README 把这一点写在显眼处。
 *
 * @module dsh-invest-provider-longbridge/host/venue
 */

import type { FeedBar, FetchJson, Venue } from 'dsh-invest';
import {
  MAX_LIMIT,
  SOURCE_ID,
  TIMEFRAMES,
} from '../shared/descriptor.ts';
import {
  asRecord,
  baseUrlOf,
  buildSignedRequest,
  credentialsFromSeam,
  isRateLimited,
  LongbridgeApiError,
  LongbridgeRateLimitError,
  MISSING_CREDENTIALS_MESSAGE,
  numberOf,
  resolveCredentials,
  textOf,
  unwrapEnvelope,
  type EnvLike,
} from './rest.ts';
import {
  LongbridgeSymbolError,
  marketClock,
  marketOfSymbol,
  normalizeLongbridgeSymbol,
  periodOf,
} from './symbol.ts';

/**
 * 2026 年各市场休市日（周末由 `openWindows` 默认跳过）。
 *
 * - HK：HKEX 通告 CT/075/25《2026 年香港證券市場假期》；
 * - US：NYSE Holidays & Trading Hours 2026 表；
 * - SG：新加坡 MOM 2026 公共假期（周日假期顺延的周一按交易所惯例列入）。
 * 半日市（HK 2/16、12/24、12/31）不是休市，这里不列。
 */
const HK_HOLIDAYS_2026 = [
  '2026-01-01', '2026-02-17', '2026-02-18', '2026-02-19',
  '2026-04-03', '2026-04-06', '2026-04-07',
  '2026-05-01', '2026-05-25', '2026-06-19', '2026-07-01',
  '2026-10-01', '2026-10-19', '2026-12-25',
] as const;

const US_HOLIDAYS_2026 = [
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03',
  '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07',
  '2026-11-26', '2026-12-25',
] as const;

const SG_HOLIDAYS_2026 = [
  '2026-01-01', '2026-02-17', '2026-02-18', '2026-04-03',
  '2026-05-01', '2026-05-27', '2026-06-01', '2026-08-10',
  '2026-11-09', '2026-12-25',
] as const;

/**
 * 三个市场的交易时段。
 *
 * 长桥一个 venue 覆盖 HK/US/SG，而 Vela 的 `SymbolInfo.session` 是**逐标的**的 ——
 * 所以 venue 用 `clockOf(ticker)` 按后缀分派，manifest 用同一份数据填
 * `MarketDecl.clocks`，投影后仍是 `Venue.clockOf`。这里必须是**纯数据**（manifest
 * 会被序列化/校验），所以没有函数。假期只列 2026（v1 已知缺口：假日当天日历仍按
 * 工作日回答）。
 */
export const MARKET_CLOCKS = {
  HK: {
    timezone: 'Asia/Hong_Kong',
    sessions: [{ open: '09:30', close: '12:00' }, { open: '13:00', close: '16:00' }],
    holidays: HK_HOLIDAYS_2026,
  },
  US: {
    timezone: 'America/New_York',
    sessions: [{ open: '09:30', close: '16:00' }],
    holidays: US_HOLIDAYS_2026,
  },
  SG: {
    timezone: 'Asia/Singapore',
    sessions: [{ open: '09:00', close: '12:00' }, { open: '13:00', close: '17:00' }],
    holidays: SG_HOLIDAYS_2026,
  },
} as const;

/** venue 的构造面。 */
export interface LongbridgeVenueOptions {
  /** 环境变量面;缺省 `process.env`。传函数则每次请求重新读。 */
  readonly env?: EnvLike | (() => EnvLike);
  /** 网关 origin 覆盖(测试/自建网关)。 */
  readonly baseUrl?: string;
  readonly now?: () => number;
  /** 宿主凭据接缝；行情没有账户上下文，只能读全局引用。 */
  readonly credentials?: () => import('dsh-invest').CredentialSeam | undefined;
}

/** 一次 K 线窗口:请求参数与查询形态(两者必居其一)。 */
type CandleQuery = {
  readonly symbol: string;
  readonly period: number;
  readonly count: number;
} & (
  | { readonly offset: { readonly date: string; readonly minute: string }; readonly range?: never }
  | { readonly range: { readonly start: string; readonly end: string }; readonly offset?: never }
);

/**
 * 把窗口折成请求体。
 *
 * 两档查询刻意不同:
 *
 * - **分钟级**用 offset(锚点 = `to` 之后再一个周期,`direction: 0` 向历史翻)。
 *   按日期区间取在「窗口很大」时会被 1000 根上限截到 end_date 附近,可能把最旧的
 *   那一段挤掉;锚点法只多出一根,不会。
 * - **日线及以上**用 date range。日线窗口通常只有几百根,截断风险为 0;而 offset
 *   的日期锚点会落在周末/节假日(锚点 = `to` 的次日),那是个上游可能不认的日期。
 * @param query - 窗口。
 * @returns 请求体。
 */
function candleBody(query: CandleQuery): Record<string, unknown> {
  const window = 'offset' in query && query.offset !== undefined
    ? {
      query_type: 1,
      offset_request: {
        direction: 0,
        date: query.offset.date,
        minute: query.offset.minute,
        count: query.count,
      },
    }
    : {
      query_type: 2,
      date_request: {
        start_date: query.range.start,
        end_date: query.range.end,
      },
    };
  return {
    symbol: query.symbol,
    period: query.period,
    adjust_type: 0,
    ...window,
    trade_session: 0,
  };
}

/**
 * 把一根上游 candlestick 折成 FeedBar。
 *
 * `timestamp` 是 Unix **秒**(官方 docs 的响应示例 `1650384000`);`volume` 可能
 * 被网关编码成字符串(proto-JSON 的 int64),所以数字读取统一走 `numberOf`。
 * @param row - 上游的一行。
 * @param where - 报错时指回第几行。
 * @returns K 线。
 */
export function feedBarOf(row: Record<string, unknown>, where: string): FeedBar {
  const seconds = numberOf(row['timestamp']);
  if (seconds === undefined) throw new Error(`${where} 缺 timestamp`);
  // 兼容上游改成毫秒的将来:秒级时间戳在 1e12 以下。
  const time = seconds < 1e12 ? seconds * 1000 : seconds;
  const read = (key: string): number => {
    const value = numberOf(row[key]);
    if (value === undefined) throw new Error(`${where} 的 ${key} 不是数字`);
    return value;
  };
  const bar: FeedBar = {
    time,
    open: read('open'),
    high: read('high'),
    low: read('low'),
    close: read('close'),
  };
  // volume 缺席时保持缺席(Vela 的 OHLCV 同):补 0 会把「上游没给」画成真实零成交。
  const volume = numberOf(row['volume']);
  if (volume !== undefined) bar.volume = volume;
  const turnover = numberOf(row['turnover']);
  if (turnover !== undefined) bar.quoteVolume = turnover;
  return bar;
}

/**
 * 造一个长桥 K 线 venue。
 * @param options - 环境变量、网关与时钟。
 * @returns venue。
 */
export function createLongbridgeVenue(options: LongbridgeVenueOptions = {}): Venue {
  const envOf = (): EnvLike => {
    const source = options.env ?? process.env;
    return typeof source === 'function' ? source() : source;
  };
  const now = options.now ?? (() => Date.now());

  async function fetchCandles(
    query: CandleQuery,
    ports: { readonly fetchJson: FetchJson },
    supplied?: Readonly<Record<string, string>>,
  ): Promise<FeedBar[]> {
    const env = envOf();
    /*
     * 有工作区连接凭据就用它（设置 → 交易所连接），否则回退到启动环境。
     * 这样 K 线与执行器用的是同一份 App Key / Access Token，而不是两套。
     */
    /*
     * 旧的「宿主按工作区注入」仍然优先（supplied 非空时）；新路径是行情自己从
     * 凭据接缝读全局引用。两者都没有才退回纯环境。
     */
    const credentials = supplied !== undefined && Object.values(supplied).some((value) => value.trim() !== '')
      ? resolveCredentials(supplied, env)
      : (await credentialsFromSeam(options.credentials?.(), env)) ?? resolveCredentials(supplied, env);
    if (credentials === undefined) throw new Error(MISSING_CREDENTIALS_MESSAGE);
    const baseUrl = options.baseUrl ?? baseUrlOf(env);
    const signed = buildSignedRequest({
      baseUrl,
      credentials,
      method: 'POST',
      path: '/quote/history-candlesticks',
      body: candleBody(query),
      timestamp: Math.floor(now() / 1000),
    });
    const response = await ports.fetchJson(signed.url, signed.init);
    if (response.status === 429) {
      throw new LongbridgeRateLimitError('长桥行情限速(HTTP 429),请稍后重试。');
    }
    if (response.status < 200 || response.status >= 300) {
      const upstream = asRecord(response.body);
      const message = textOf(upstream?.['message']);
      const suffix = message === undefined ? '' : `:${message}`;
      if (response.status === 401 || response.status === 403) {
        throw new Error(`长桥行情鉴权失败(HTTP ${String(response.status)})${suffix}`);
      }
      if (response.status === 400 || response.status === 404) {
        throw new LongbridgeSymbolError(`长桥没有这个标的或周期(symbol=${query.symbol},HTTP ${String(response.status)})`);
      }
      throw new Error(`长桥行情返回 HTTP ${String(response.status)}${suffix}`);
    }
    const data = asRecord(unwrapEnvelope(response.body));
    const rows = data?.['candlesticks'];
    if (!Array.isArray(rows)) throw new Error('长桥行情响应里没有 candlesticks 数组');
    return rows.map((row, index) => {
      const record = asRecord(row);
      if (record === undefined) throw new Error(`长桥第 ${String(index)} 根 candlestick 不是对象`);
      return feedBarOf(record, `长桥第 ${String(index)} 根`);
    });
  }

  return {
    id: SOURCE_ID,
    provider: SOURCE_ID,
    timeframes: TIMEFRAMES,
    maxLimit: MAX_LIMIT,
    requiresApiKey: true,
    /*
     * 标的级时钟：`700.HK` / `AAPL.US` / `D05.SG` 的时区与时段都不同。非法标的
     * 返回 undefined（`accepts` 已经先挡过一层，这里不抛）。
     */
    clockOf(ticker) {
      try {
        const { market } = marketOfSymbol(normalizeLongbridgeSymbol(ticker));
        return MARKET_CLOCKS[market as keyof typeof MARKET_CLOCKS];
      } catch {
        return undefined;
      }
    },
    // 参数已由 HostFeed 校验;4xx 只可能是「上游不认识这个标的/周期」。
    notCoveredStatus: [400, 404],

    accepts(ticker) {
      try {
        normalizeLongbridgeSymbol(ticker);
        return true;
      } catch {
        return false;
      }
    },

    async bars(query, ports) {
      const symbol = normalizeLongbridgeSymbol(query.ticker);
      const info = periodOf(query.timeframe);
      const count = Math.max(1, Math.min(MAX_LIMIT, Math.floor(query.limit)));
      const candles = info.intraday
        ? (() => {
          // 锚点 = to 之后再一个周期:direction 0 从锚点向历史翻,`to` 所在的那根
          // (可能正在形成)才不会落在区间之外。
          const clock = marketClock(symbol, query.to + info.ms);
          return { offset: { date: clock.date, minute: clock.minute } };
        })()
        : {
          range: {
            start: marketClock(symbol, query.from).date,
            end: marketClock(symbol, query.to).date,
          },
        };
      const bars = await fetchCandles({
        symbol,
        period: info.period,
        count,
        ...candles,
      }, ports, query.credentials);
      return bars
        .filter((bar) => bar.time >= query.from && bar.time <= query.to)
        .sort((left, right) => left.time - right.time);
    },

    classifyError(error) {
      if (error instanceof LongbridgeSymbolError) return 'not-covered';
      if (error instanceof LongbridgeApiError && error.code === 301600) return 'not-covered';
      if (isRateLimited(error)) return 'rate-limited';
      return undefined;
    },
  };
}
