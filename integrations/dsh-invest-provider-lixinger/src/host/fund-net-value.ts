/**
 * 公募基金/ETF 的净值序列（`lixinger:fund-net-value`）。
 *
 * 上游只认 `stockCode`（单数）+ 日期区间；没有 `date: latest` 这种写法，所以窗口
 * 给「天数 × 2 + 10 个自然日」，再用 `limit` 取最近 N 个交易日 —— 节假日不会把
 * 结果挤空，也不会把整段历史拉回来。
 *
 * @module dsh-invest-provider-lixinger/host/fund-net-value
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import { FUND_NET_VALUE_PATH, PLUGIN_NAME } from '../shared/descriptor.ts';
import {
  FUND_NET_VALUE_DATASET,
  type FundNetValuePayload,
  type FundNetValuePoint,
} from '../shared/dataset.ts';
import { latestWindow } from './clock.ts';
import { LixingerError, classifyLixingerError } from './errors.ts';
import { callLixinger } from './http.ts';
import { dateOf, isRecord, numberOf } from './parse.ts';

/** 基金代码：6 位数字。 */
const FUND_CODE = /^\d{6}$/;

/** 默认取多少个交易日，以及上限（载荷上限 512 KB 的余量）。 */
const DEFAULT_DAYS = 30;
const MAX_DAYS = 250;

/**
 * 请求里的天数：缺省 30，超出范围夹到边界（参数是用户给的，不是契约）。
 * @param value - `ctx.params.days`。
 * @returns 1–250 之间的整数。
 */
function daysOf(value: unknown): number {
  const parsed = numberOf(value);
  if (parsed === undefined) return DEFAULT_DAYS;
  const rounded = Math.round(parsed);
  return Math.min(MAX_DAYS, Math.max(1, rounded));
}

/**
 * 造 `lixinger:fund-net-value`。
 * @param token - 每次读取现解一次 Token。
 * @param now - 毫秒时间戳（测试注入）。
 * @returns dataset。
 */
export function fundNetValueDataset(token: () => Promise<string>, now: () => number): DatasetProvider {
  return {
    id: FUND_NET_VALUE_DATASET,
    plugin: PLUGIN_NAME,
    title: { zh: '基金净值', en: 'Fund net value' },
    description: {
      zh: '理杏仁公募基金净值序列（最近 N 个交易日；需 Token）',
      en: 'Lixinger fund net value series, latest N trading days (token required)',
    },
    params: {
      ticker: { type: 'string', description: '6 位基金/ETF 代码，如 510300' },
      days: { type: 'number', description: `取最近多少个交易日（默认 ${DEFAULT_DAYS}，上限 ${MAX_DAYS}）` },
    },
    // 净值每交易日更新一次。
    minIntervalMs: 3_600_000,
    cacheTtlMs: 21_600_000,
    classifyError: classifyLixingerError,
    async read(ctx: DatasetReadContext): Promise<FundNetValuePayload> {
      const raw = ctx.params['ticker'];
      const ticker = typeof raw === 'string' ? raw.trim() : '';
      if (!FUND_CODE.test(ticker)) {
        throw new LixingerError('bad-args', 'ticker 必须是 6 位基金代码（如 510300）。');
      }
      const days = daysOf(ctx.params['days']);
      const data = await callLixinger(ctx, {
        path: FUND_NET_VALUE_PATH,
        body: {
          stockCode: ticker,
          ...latestWindow(now(), days * 2 + 10),
          limit: days,
        },
        token: await token(),
        what: '理杏仁基金净值',
      });
      if (!Array.isArray(data)) {
        throw new LixingerError('upstream-error', '理杏仁基金净值缺少 data 数组。');
      }
      const rows = data
        .filter((one): one is Record<string, unknown> => isRecord(one))
        .map((one): FundNetValuePoint | undefined => {
          const date = dateOf(one['date']);
          const netValue = numberOf(one['netValue']);
          return date === undefined || netValue === undefined ? undefined : { date, netValue };
        })
        .filter((one): one is FundNetValuePoint => one !== undefined)
        .sort((a, b) => b.date.localeCompare(a.date));
      return { ticker, rows };
    },
  };
}
