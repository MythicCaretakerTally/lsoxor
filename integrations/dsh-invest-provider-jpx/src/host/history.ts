// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 日线切面:J-Quants(`api.jquants.com/v2/equities/bars/daily`)。
 *
 * 需要 API Key(`JQUANTS_API_KEY`):免费档每分钟 5 次请求、数据延迟 12 周,付费档
 * 才有近期数据。一次读按一年一个窗口往回翻,凑够一页就停,翻页用 `pagination_key`。
 *
 * @module dsh-invest-provider-jpx/host/history
 */

import type { Bar, EgressPort, HistoryFacet, HistoryQuery } from 'dsh-invest';
import {
  CHUNK_DAYS,
  JQUANTS_BASE,
  KEY_ENV,
  MAX_CHUNKS,
  PAGE_SIZE,
  REQUEST_INTERVAL_MS,
  TIMEFRAMES,
  USER_AGENT,
  barsUrl,
  dateStampOf,
  jpxCodeOf,
  jquantsCodeOf,
} from '../shared/descriptor.ts';
import { JpxError, classifyJpxError } from './errors.ts';
import { barsOf } from './parse.ts';

const DAY = 86_400_000;

/** 日线切面的可注入面。 */
export interface HistoryOptions {
  /** API 根;测试注入。 */
  readonly base?: string;
  /** 钥匙来源;缺省读启动环境。 */
  readonly environment?: () => Record<string, string | undefined>;
  /** 时钟;测试注入。 */
  readonly now?: () => number;
  /** 两次请求之间的最小间隔;测试传 0。 */
  readonly intervalMs?: number;
}

/**
 * 造日线切面。
 * @param options - 源站、钥匙、时钟与节奏(测试)。
 * @returns `HistoryFacet`。
 */
export function jpxHistoryFacet(options: HistoryOptions = {}): HistoryFacet {
  const base = options.base ?? JQUANTS_BASE;
  const environment = options.environment ?? (() => process.env);
  const now = options.now ?? (() => Date.now());
  const interval = Math.max(0, options.intervalMs ?? REQUEST_INTERVAL_MS);
  let lastAt = 0;

  const pace = async (): Promise<void> => {
    if (interval === 0) return;
    const wait = interval - (Date.now() - lastAt);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastAt = Date.now();
  };

  /**
   * 订阅覆盖的日期区间。
   *
   * 免费档只覆盖「今天往前 12 周」;超出范围时上游回 400 并在 message 里写出区间,
   * 学到之后就不再拿超范围的窗口去撞它。
   */
  let coverage: { readonly from: number; readonly to: number } | undefined;

  /** 超出订阅范围的 400;带上区间供调用方收窄窗口。 */
  class CoverageError extends JpxError {
    constructor(message: string, readonly range: { readonly from: number; readonly to: number }) {
      super('upstream-error', message);
      this.name = 'CoverageError';
    }
  }

  const coveredRangeOf = (message: string): { from: number; to: number } | undefined => {
    const match = /(\d{4})-(\d{2})-(\d{2})\s*~\s*(\d{4})-(\d{2})-(\d{2})/u.exec(message);
    if (match === null) return undefined;
    const from = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const to = Date.UTC(Number(match[4]), Number(match[5]) - 1, Number(match[6]));
    return { from, to };
  };

  /**
   * 读一段窗口(内部按 CHUNK_DAYS 分块、按 pagination_key 翻页)。
   * @param windowFrom - 窗口起点(含)。
   * @param windowTo - 窗口终点(含)。
   * @param port - 出站面。
   * @param key - J-Quants API Key。
   * @param code - J-Quants 的五位代码。
   * @param limit - 够多少根就停。
   * @returns 窗口内的 bar。
   */
  const readWindow = async (
    windowFrom: number,
    windowTo: number,
    port: EgressPort,
    key: string,
    code: string,
    limit: number,
    immediate = false,
  ): Promise<Bar[]> => {
    const collected = new Map<number, Bar>();
    let cursorTo = windowTo;
    for (let chunk = 0; chunk < MAX_CHUNKS && cursorTo >= windowFrom; chunk += 1) {
      const chunkFrom = Math.max(windowFrom, cursorTo - CHUNK_DAYS * DAY);
      let cursor: string | undefined;
      for (let page = 0; page < 4; page += 1) {
        // 收窄订阅区间后的第一次重读不必再等:那一等是给连续调用留的余量。
        if (!(immediate && chunk === 0 && page === 0)) await pace();
        const response = await port.fetchJson(
          barsUrl(code, dateStampOf(chunkFrom), dateStampOf(cursorTo), cursor, base),
          { headers: { 'x-api-key': key, 'user-agent': USER_AGENT } },
        );
        if (response.status === 429) {
          throw new JpxError('rate-limited', 'J-Quants 限流(HTTP 429),请稍后再读。');
        }
        if (response.status === 401 || response.status === 403) {
          throw new JpxError('not-covered', `J-Quants 拒绝了这个 Key(HTTP ${response.status})。`);
        }
        if (response.status === 400) {
          const message = typeof (response.body as { message?: unknown } | undefined)?.message === 'string'
            ? String((response.body as { message?: unknown }).message)
            : '';
          const range = coveredRangeOf(message);
          if (range !== undefined) throw new CoverageError(message, range);
          throw new JpxError('upstream-error', `J-Quants 拒绝了这次请求:${message === '' ? 'HTTP 400' : message}`);
        }
        if (response.status < 200 || response.status >= 300) {
          throw new JpxError('upstream-error', `J-Quants 返回 HTTP ${response.status}`);
        }
        const parsed = barsOf(response.body);
        for (const bar of parsed.bars) {
          if (bar.eventTime < windowFrom || bar.eventTime > windowTo) continue;
          collected.set(bar.eventTime, bar);
        }
        if (parsed.next === undefined) break;
        cursor = parsed.next;
      }
      if (collected.size >= limit) break;
      cursorTo = chunkFrom - 1;
    }
    return [...collected.values()].sort((left, right) => left.eventTime - right.eventTime);
  };

  return {
    caps: {
      timeframes: [...TIMEFRAMES],
      pageSize: PAGE_SIZE,
      adjust: ['none'],
    },

    async fetch(q: HistoryQuery, port: EgressPort) {
      const code = jpxCodeOf(q.series.symbol);
      if (code === undefined) {
        throw new JpxError('not-covered', `${q.series.symbol} 不是 JPX 的四位数代码`);
      }
      if (!(TIMEFRAMES as readonly string[]).includes(q.series.timeframe)) {
        throw new JpxError('not-covered', `JPX 只有日线,没有 ${q.series.timeframe}`);
      }
      const key = environment()[KEY_ENV]?.trim();
      if (key === undefined || key === '') {
        throw new JpxError(
          'not-covered',
          `缺少 ${KEY_ENV}:J-Quants 的日线要 API Key,配在启动环境或工作区凭据里(免费档数据延迟 12 周)。`,
        );
      }

      const to = Number.isFinite(q.to) ? q.to as number : now();
      const limit = Math.max(1, Math.min(PAGE_SIZE, Math.floor(q.limit ?? PAGE_SIZE)));
      const from = Number.isFinite(q.from) ? q.from as number : to - limit * DAY;
      if (from >= to) return { bars: [] };

      const jquantsCode = jquantsCodeOf(code);
      /*
       * 订阅区间之外怎么读:
       *  · 请求的窗口整个落在订阅终点之后（「最近 30 天」在免费档下就是这样）——
       *    给订阅里最后那段,图上是真实数据,只是日期比请求的旧;
       *  · 整个落在订阅起点之前 —— 没有可给的,空页。
       */
      const windowOf = (): { from: number; to: number } | undefined => {
        if (coverage === undefined) return { from, to };
        if (to <= coverage.from) return undefined;
        if (from > coverage.to) return { from: coverage.from, to: coverage.to };
        const fromMs = Math.max(from, coverage.from);
        const toMs = Math.min(to, coverage.to);
        return fromMs > toMs ? undefined : { from: fromMs, to: toMs };
      };

      let window = windowOf();
      if (window === undefined) return { bars: [] };
      let bars: Bar[];
      try {
        bars = await readWindow(window.from, window.to, port, key, jquantsCode, limit);
      } catch (error) {
        if (!(error instanceof CoverageError)) throw error;
        // 上游把订阅区间告诉我们了:收窄到可用区间再读一次,图表拿到的是「有数据的尾部」。
        coverage = error.range;
        window = windowOf();
        if (window === undefined) return { bars: [] };
        bars = await readWindow(window.from, window.to, port, key, jquantsCode, limit, true);
      }

      const tail = bars.length > limit ? bars.slice(bars.length - limit) : bars;
      return { bars: tail };
    },

    classifyError: classifyJpxError,
  };
}
