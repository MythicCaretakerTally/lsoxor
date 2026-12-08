// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 日频表的「最近一个交易日」：从北京时间今天往回试，第一张非空表就是答案。
 *
 * 龙虎榜、涨跌家数、资金流都按交易日发布，周末与节假日当天查不到记录。把「今天」
 * 直接交给上游会让板块在休息日显示 0 行或 0/0/0，看起来像源坏了。
 *
 * @module dsh-invest-provider-tushare/host/latest
 */

import type { EgressPort } from 'dsh-invest';
import type { TushareClient } from './http.ts';
import type { TushareTable } from './parse.ts';

const DAY_MS = 86_400_000;

/** 回退窗口：春节/国庆连休可以到 8–11 个自然日，14 天留够余量。 */
const DEFAULT_DAYS = 14;

/**
 * 取最近一张非空的日频表。
 * @param client - 上游客户端。
 * @param port - 出站面。
 * @param options - 接口名、公共参数、Token、回退天数与时钟。
 * @returns 第一张非空表；整个窗口都空时返回最后一张空表。
 */
export async function latestTradingRows(
  client: TushareClient,
  port: EgressPort,
  options: {
    readonly api: string;
    readonly params?: Readonly<Record<string, string | number>>;
    readonly token: string;
    readonly days?: number;
    readonly now?: () => number;
  },
): Promise<TushareTable> {
  const now = options.now ?? Date.now;
  const days = options.days ?? DEFAULT_DAYS;
  let last: TushareTable = { fields: [], rows: [] };
  for (let back = 0; back < days; back += 1) {
    last = await client.call(port, {
      api: options.api,
      params: { ...options.params, trade_date: beijingDay(now(), back) },
      token: options.token,
    });
    if (last.rows.length > 0) return last;
  }
  return last;
}

/**
 * 北京时间往前 `backDays` 天的 `YYYYMMDD`。
 * @param now - 当前毫秒。
 * @param backDays - 回退的自然日数。
 * @returns 上游要求的紧凑日期。
 */
function beijingDay(now: number, backDays: number): string {
  return new Date(now + 8 * 60 * 60 * 1000 - backDays * DAY_MS)
    .toISOString()
    .slice(0, 10)
    .replaceAll('-', '');
}
