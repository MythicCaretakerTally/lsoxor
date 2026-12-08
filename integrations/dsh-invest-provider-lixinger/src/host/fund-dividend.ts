// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 基金分红历史（`lixinger:fund-dividend`）。
 *
 * 只接 A 股公募基金（上游 `cn/fund/*`）；要单数 `stockCode` 与日期区间。
 * 一条记录是「每份分红 + 除息日」，没有公司分红那些送转/税前总额字段。
 *
 * @module dsh-invest-provider-lixinger/host/fund-dividend
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import { FUND_DIVIDEND_PATH, PLUGIN_NAME } from '../shared/descriptor.ts';
import { FUND_DIVIDEND_DATASET, type FundDividendPayload } from '../shared/dataset.ts';
import { latestWindow } from './clock.ts';
import { DEFAULT_DIVIDEND_YEARS, MAX_DIVIDEND_YEARS, dividendRowsOf, yearsOf } from './dividend.ts';
import { LixingerError, classifyLixingerError } from './errors.ts';
import { callLixinger } from './http.ts';

/** 基金代码：6 位数字。 */
const FUND_CODE = /^\d{6}$/;

/**
 * 造 `lixinger:fund-dividend`。
 * @param token - 每次读取现解一次 Token。
 * @param now - 毫秒时间戳（测试注入）。
 * @returns dataset。
 */
export function fundDividendDataset(token: () => Promise<string>, now: () => number): DatasetProvider {
  return {
    id: FUND_DIVIDEND_DATASET,
    plugin: PLUGIN_NAME,
    title: { zh: '基金分红', en: 'Fund dividends' },
    description: {
      zh: '理杏仁公募基金分红历史：每份分红与除息日（需 Token）',
      en: 'Lixinger fund dividend history: per-unit dividend and ex-date (token required)',
    },
    params: {
      ticker: { type: 'string', description: '6 位基金/ETF 代码，如 510300' },
      years: {
        type: 'number',
        description: `回溯年数（默认 ${DEFAULT_DIVIDEND_YEARS}，上限 ${MAX_DIVIDEND_YEARS}）`,
      },
    },
    minIntervalMs: 3_600_000,
    cacheTtlMs: 21_600_000,
    classifyError: classifyLixingerError,
    async read(ctx: DatasetReadContext): Promise<FundDividendPayload> {
      const raw = ctx.params['ticker'];
      const ticker = typeof raw === 'string' ? raw.trim() : '';
      if (!FUND_CODE.test(ticker)) {
        throw new LixingerError('bad-args', 'ticker 必须是 6 位基金代码（如 510300）。');
      }
      const years = yearsOf(ctx.params['years']);
      const data = await callLixinger(ctx, {
        path: FUND_DIVIDEND_PATH,
        body: {
          stockCode: ticker,
          ...latestWindow(now(), years * 365),
        },
        token: await token(),
        what: '理杏仁基金分红',
      });
      // 基金没分过红是合法空表。
      return { ticker, rows: dividendRowsOf(data) };
    },
  };
}
