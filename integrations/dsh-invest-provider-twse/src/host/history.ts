// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 日线切面:官网「個股日成交資訊」按**月**给数据,一页要拼若干次月请求。
 *
 * 分页口径按 04-bars:升序、按 eventTime 去重留最后、裁 `[from,to]`、留尾部 `limit`。
 * 翻月只朝 `to` 往前翻,凑够一页就停 —— 从不返回窗口头部,否则图表第二页什么都没加。
 *
 * @module dsh-invest-provider-twse/host/history
 */

import type { Bar, EgressPort, HistoryFacet, HistoryQuery } from 'dsh-invest';
import {
  EARLIEST_MONTH,
  HISTORY_BASE,
  MAX_MONTHS_PER_PAGE,
  PAGE_SIZE,
  REQUEST_INTERVAL_MS,
  TIMEFRAMES,
  USER_AGENT,
  historyUrl,
  monthOfTaipei,
  previousMonth,
  twseCodeOf,
} from '../shared/descriptor.ts';
import { TwseError, classifyTwseError } from './errors.ts';
import { dayBarsOf } from './parse.ts';

const DAY = 86_400_000;

/** history 切面的可注入面。 */
export interface HistoryOptions {
  /** 官网查询后端基址;测试注入。 */
  readonly base?: string;
  /** 时钟;测试注入固定值。 */
  readonly now?: () => number;
  /** 两次上游读之间的最小间隔;测试传 0。 */
  readonly intervalMs?: number;
}

/**
 * `stat` 是不是「这一页没有数据」而不是出错。
 *
 * 交易所把「没有这只标的」「日期越界」都回成 HTTP 200 + 一句 `stat`,和真正的错误
 * 长得一样。这里只放行两种有确定含义的说法,其余一律当错误抛出去。
 * @param stat - 上游的业务状态词。
 * @returns 当空页处理时 true。
 */
function isEmptyStat(stat: string): boolean {
  return stat.includes('沒有符合條件的資料')
    || stat.includes('大於今日')
    || stat.includes('小於99年');
}

/**
 * 造日线切面。
 * @param options - 源站、时钟与节奏(测试)。
 * @returns `HistoryFacet`。
 */
export function twseHistoryFacet(options: HistoryOptions = {}): HistoryFacet {
  const base = options.base ?? HISTORY_BASE;
  const now = options.now ?? (() => Date.now());
  const interval = Math.max(0, options.intervalMs ?? REQUEST_INTERVAL_MS);
  /** 上一次上游读的时刻;一次 fetch 会连打几个月,摊平后不容易被限流。 */
  let lastAt = 0;
  const pace = async (): Promise<void> => {
    if (interval === 0) return;
    const wait = interval - (Date.now() - lastAt);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastAt = Date.now();
  };

  return {
    caps: {
      timeframes: [...TIMEFRAMES],
      pageSize: PAGE_SIZE,
      // 交易所给的是未复权收盘价;股息与减资都在价格里另行处理,这里不做调整。
      adjust: ['none'],
    },

    async fetch(q: HistoryQuery, port: EgressPort) {
      const code = twseCodeOf(q.series.symbol);
      if (code === undefined) {
        throw new TwseError('not-covered', `${q.series.symbol} 不是台湾证交所的四位数代码`);
      }
      if (!(TIMEFRAMES as readonly string[]).includes(q.series.timeframe)) {
        throw new TwseError('not-covered', `台湾证交所只有日线,没有 ${q.series.timeframe}`);
      }

      const to = Number.isFinite(q.to) ? q.to as number : now();
      const limit = Math.max(1, Math.min(PAGE_SIZE, Math.floor(q.limit ?? PAGE_SIZE)));
      const from = Number.isFinite(q.from) ? q.from as number : to - limit * DAY;
      if (from >= to) return { bars: [] };

      const firstMonth = Math.max(monthOfTaipei(from), EARLIEST_MONTH);
      const lastMonth = monthOfTaipei(to);
      if (lastMonth < EARLIEST_MONTH || firstMonth > lastMonth) return { bars: [] };

      const byTime = new Map<number, Bar>();
      let month = lastMonth;
      for (let fetched = 0; fetched < MAX_MONTHS_PER_PAGE && month >= firstMonth; fetched += 1) {
        await pace();
        const response = await port.fetchJson(historyUrl(code, month, base), {
          headers: { 'user-agent': USER_AGENT },
        });
        if (response.status === 429) {
          throw new TwseError('rate-limited', '台湾证交所限流(HTTP 429),请稍后再读。');
        }
        if (response.status < 200 || response.status >= 300) {
          throw new TwseError('upstream-error', `台湾证交所日线返回 HTTP ${response.status}`);
        }
        const { bars, stat } = dayBarsOf(
          response.body,
          (message) => new TwseError('upstream-error', message),
        );
        if (stat !== 'OK' && !isEmptyStat(stat)) {
          throw new TwseError('upstream-error', `台湾证交所回应:${stat}`);
        }
        for (const bar of bars) byTime.set(bar.eventTime, bar);
        const inside = [...byTime.values()].filter((bar) => bar.eventTime >= from && bar.eventTime <= to);
        if (inside.length >= limit) break;
        month = previousMonth(month);
      }

      const inside = [...byTime.values()]
        .filter((bar) => bar.eventTime >= from && bar.eventTime <= to)
        .sort((left, right) => left.eventTime - right.eventTime);
      const tail = inside.length > limit ? inside.slice(inside.length - limit) : inside;
      return { bars: tail };
    },

    classifyError: classifyTwseError,
  };
}
