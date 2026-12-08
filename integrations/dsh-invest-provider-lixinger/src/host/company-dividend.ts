// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 公司分红历史（`lixinger:company-dividend`）。
 *
 * 三个市场都支持，但字段不同（见 `host/dividend.ts`）。上游要单数 `stockCode`
 * 与日期区间；区间上限 10 年，所以 `years` 夹在 1–10。
 *
 * @module dsh-invest-provider-lixinger/host/company-dividend
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import { AREA_PATHS, PLUGIN_NAME } from '../shared/descriptor.ts';
import {
  COMPANY_DIVIDEND_DATASET,
  type CompanyDividendPayload,
} from '../shared/dataset.ts';
import { latestWindow } from './clock.ts';
import { DEFAULT_DIVIDEND_YEARS, MAX_DIVIDEND_YEARS, dividendRowsOf, yearsOf } from './dividend.ts';
import { LixingerError, classifyLixingerError } from './errors.ts';
import { callLixinger } from './http.ts';
import { areaOf, tickerHintOf, tickerOf } from './ticker.ts';

/**
 * 造 `lixinger:company-dividend`。
 * @param token - 每次读取现解一次 Token。
 * @param now - 毫秒时间戳（测试注入）。
 * @returns dataset。
 */
export function companyDividendDataset(token: () => Promise<string>, now: () => number): DatasetProvider {
  return {
    id: COMPANY_DIVIDEND_DATASET,
    plugin: PLUGIN_NAME,
    title: { zh: '公司分红', en: 'Dividends' },
    description: {
      zh: '理杏仁公司分红历史：每股股息/总额/除息日/送转（A 股 / 港股 / 美股；需 Token）',
      en: 'Lixinger dividend history: per-share, total, ex-date, bonus shares (CN/HK/US; token required)',
    },
    params: {
      ticker: { type: 'string', description: '代码：A 股 6 位 / 港股 5 位 / 美股大写' },
      market: { type: 'string', description: '市场：cn（默认）/ hk / us' },
      years: {
        type: 'number',
        description: `回溯年数（默认 ${DEFAULT_DIVIDEND_YEARS}，上限 ${MAX_DIVIDEND_YEARS}）`,
      },
    },
    minIntervalMs: 3_600_000,
    cacheTtlMs: 21_600_000,
    classifyError: classifyLixingerError,
    async read(ctx: DatasetReadContext): Promise<CompanyDividendPayload> {
      const area = areaOf(ctx.params['market']);
      if (area === undefined) {
        throw new LixingerError('bad-args', 'market 只能是 cn / hk / us。');
      }
      const ticker = tickerOf(area, ctx.params['ticker']);
      if (ticker === undefined) throw new LixingerError('bad-args', tickerHintOf(area));
      const years = yearsOf(ctx.params['years']);
      const data = await callLixinger(ctx, {
        path: AREA_PATHS[area].dividend,
        body: {
          stockCode: ticker,
          ...latestWindow(now(), years * 365),
        },
        token: await token(),
        what: '理杏仁公司分红',
      });
      // 没有分红记录是合法的：`data: []` → 空表。
      return { market: area, ticker, rows: dividendRowsOf(data) };
    },
  };
}
