/**
 * FMP venue:把核心的「一次 K 线读取」翻译成 FMP 的 EOD / 盘中端点。
 *
 * 走 **SDK 面**(`bars(query, ports)`)而不是 `request`/`parse`,有三个硬理由:
 *
 *  1. **凭据是异步的**:`request()` 是同步函数,而凭据解析要等凭据域 —— 同步面
 *     装不下它;
 *  2. **周/月要由日线聚合**,而 `parse(payload)` 拿不到 timeframe;
 *  3. **402 的含义要就地解释**:同一个状态码在「盘中端点」与「这个标的」上给的
 *     动作完全不同(换周期 / 换标的 / 升级订阅),只有知道 query 的那一层能说清。
 *
 * **周期表由注册期读到的 `intraday` 决定**(开 = 1/5/15/30/60/240/D/W/M,关 =
 * D/W/M)。这里与旧版相反:旧版恒声明全集、在 `bars()` 里按实时配置拒绝,因为核心
 * 把投影冻结在 register 那一刻,按 volatile 配置少声明会让「在线打开开关」永远不
 * 出现在菜单里。可那份菜单是假的:点下去只得到 not-covered。现在 caps 与行为一致
 * ——`intraday` 是**注册期**输入(manifest 构造时读一次),改它要重新加载插件;
 * caps 没声明的周期由核心在校验层(`Venue.timeframes` / Router 的 caps 检查)挡掉,
 * 所以 `bars()` 不再本地拒绝,同一件事只留一个判据。代价从「菜单里有、点了报错」
 * 换成「改开关要重载」——前者是缺陷,后者是一句写在日志与 README 里的约束。
 *
 * @module dsh-invest-provider-fmp/host/venue
 */

import { US_MARKET_HOLIDAYS } from '../shared/calendar.ts';
import type { FeedBar, Venue } from 'dsh-invest';
import {
  ALL_TIMEFRAMES,
  API_BASE,
  DAILY_TIMEFRAMES,
  DEFAULT_API_KEY_ENV,
  MAX_LIMIT,
  SOURCE_ID,
} from '../shared/descriptor.ts';
import type { FmpAuth } from './auth.ts';
import { aggregateBars, selectWindow, type BarTimeframe } from './aggregate.ts';
import { loadCatalog, venueSymbolOf } from './catalog.ts';
import { fetchDailyBars } from './daily.ts';
import { classifyFmpError, fmpError, httpStatusError } from './errors.ts';
import { parseIntraday } from './parse.ts';
import { fmpSymbolOf } from './symbol.ts';
import { intradayUrl } from './url.ts';

/**
 * Vela 的分钟周期 → FMP 的路径段。
 *
 * 只有这 6 个:FMP 的 `historical-chart` 没有 2 小时/6 小时/8 小时/12 小时的路径,
 * 也不能用参数拼出来 —— 写进来就是「点了就报错」的档位。
 */
const INTRADAY_SEGMENTS: Readonly<Record<string, string>> = {
  '1': '1min',
  '5': '5min',
  '15': '15min',
  '30': '30min',
  '60': '1hour',
  '240': '4hour',
};

/** 造 venue 的入参。 */
export interface FmpVenueOptions {
  /** 凭据解析器(每次请求解析一次)。 */
  readonly auth: FmpAuth;
  /** 是否声明盘中周期(注册期读一次;付费订阅才该打开)。 */
  readonly intraday: boolean;
  /** 端点 origin(测试/代理镜像可换)。 */
  readonly base?: string;
}

/** 判断一个周期是不是日线族。 */
function isDaily(timeframe: string): timeframe is BarTimeframe {
  return (DAILY_TIMEFRAMES as readonly string[]).includes(timeframe);
}

/**
 * 宿主按工作区注入的 Key。
 *
 * 字段名用 provider 自己的约定（`FMP_API_KEY`），另外兼容交易所连接字段名
 * `apiKey`。空串/空白算没给 —— 否则会在请求头里塞一个空 Key。
 * @param credentials - `Venue.bars` 的 `query.credentials`。
 * @returns 非空 Key；没有时 undefined（交给 `auth.resolve()` 的降级链）。
 */
function suppliedApiKeyOf(credentials: Readonly<Record<string, string>> | undefined): string | undefined {
  if (credentials === undefined) return undefined;
  const raw = credentials[DEFAULT_API_KEY_ENV] ?? credentials['apiKey'];
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim();
  return text === '' ? undefined : text;
}

/**
 * 造 FMP venue。
 * @param options - 凭据、注册期的 `intraday` 与端点。
 * @returns 可注册进 `ctx.invest` 的 venue。
 */
export function createFmpVenue(options: FmpVenueOptions): Venue {
  const base = options.base ?? API_BASE;

  return {
    id: SOURCE_ID,
    provider: SOURCE_ID,
    timeframes: options.intraday ? [...ALL_TIMEFRAMES] : [...DAILY_TIMEFRAMES],
    maxLimit: MAX_LIMIT,
    /*
     * 美股常规时段 09:30–16:00 America/New_York。**不声明 extended**：FMP 的
     * `historical-chart` 是否返回盘前/盘后没有核实过，猜一个会把整圈涂成阴影。
     * 假期用 NYSE 2024–2026 的表；周末由核心的 `openWindows` 默认跳过。
     */
    clock: {
      timezone: 'America/New_York',
      sessions: [{ open: '09:30', close: '16:00' }],
      holidays: US_MARKET_HOLIDAYS,
    },
    requiresApiKey: true,
    /*
     * 状态码的判定全在 `bars` 里:它知道这次请求是日线还是盘中,所以能把 402
     * 说成「换周期 / 换标的 / 升级订阅」。这里留空,免得核心先把 402 折成
     * 一句没有上下文的 not-covered。
     */
    notCoveredStatus: [],
    accepts: (ticker) => fmpSymbolOf(ticker) !== undefined,

    async bars(query, ports): Promise<readonly FeedBar[]> {
      const symbol = fmpSymbolOf(query.ticker);
      if (symbol === undefined) {
        throw fmpError('not-covered', `${query.ticker} 不是 FMP 代码(字母/数字/./-)。`);
      }
      const timeframe = query.timeframe;
      // 工作区凭据优先；没给才走 auth（配置明文 → 凭据域 → 启动环境）。
      const supplied = suppliedApiKeyOf(query.credentials);

      if (isDaily(timeframe)) {
        /*
         * 日线走**分块**读取(见 host/daily.ts):一次 1000 根的大响应会贴到核心
         * 10s 的单请求超时上,拆成 ≤500 天的小块之后每块都远在超时之内。
         */
        const daily = await fetchDailyBars({
          http: ports.fetchJson,
          apiKey: supplied ?? await options.auth.resolve(),
          symbol,
          from: query.from,
          to: query.to,
          base,
        });
        const series = timeframe === 'D' ? daily : aggregateBars(daily, timeframe);
        return selectWindow(series, timeframe, query.from, query.to, query.limit);
      }

      const segment = INTRADAY_SEGMENTS[timeframe];
      if (segment === undefined) {
        throw fmpError('upstream-error', `fmp 不支持周期 ${String(timeframe)}。`);
      }
      const apiKey = supplied ?? await options.auth.resolve();
      const response = await ports.fetchJson(
        intradayUrl(segment, symbol, query.from, query.to, base),
        { headers: { apikey: apiKey } },
      );
      if (response.status === 402) {
        throw fmpError(
          'upstream-error',
          'FMP 盘中 K 线需要付费订阅(HTTP 402):把图表周期切到 1D/1W/1M,或升级订阅后重试。',
          402,
        );
      }
      if (response.status < 200 || response.status >= 300) {
        throw httpStatusError(response.status, 'FMP 盘中 K 线');
      }
      const bars = parseIntraday(response.body);
      const inside = bars.filter((bar) => bar.time >= query.from && bar.time <= query.to);
      return inside.length > query.limit ? inside.slice(inside.length - query.limit) : inside;
    },

    async symbols(ports) {
      const apiKey = await options.auth.resolve();
      const entries = await loadCatalog({ http: ports.fetchJson, apiKey, base });
      return entries.map(venueSymbolOf);
    },

    classifyError: classifyFmpError,
  } satisfies Venue;
}
