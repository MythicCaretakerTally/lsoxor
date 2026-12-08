// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 公司股本变动（`lixinger:company-equity-change`）。
 *
 * 三个市场字段不同：A 股拆流通/限售，港股给 H 股，美股只有总股本 —— 所以
 * payload 里都是可选字段，缺的就是这个市场没给的。
 *
 * 上游要单数 `stockCode` + 日期区间。
 *
 * @module dsh-invest-provider-lixinger/host/company-equity-change
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import { AREA_PATHS, PLUGIN_NAME } from '../shared/descriptor.ts';
import {
  COMPANY_EQUITY_CHANGE_DATASET,
  type CompanyEquityChangePayload,
  type EquityChangeRow,
} from '../shared/dataset.ts';
import { latestWindow } from './clock.ts';
import { MAX_DIVIDEND_YEARS, yearsOf } from './dividend.ts';
import { LixingerError, classifyLixingerError } from './errors.ts';
import { callLixinger } from './http.ts';
import { dateOf, isRecord, numberOf, textOf } from './parse.ts';
import { areaOf, tickerHintOf, tickerOf } from './ticker.ts';

/**
 * 上游的一行 → 载荷行。
 * @param value - `data[]` 的一项。
 * @returns 行；缺日期时 undefined。
 */
function rowOf(value: unknown): EquityChangeRow | undefined {
  if (!isRecord(value)) return undefined;
  const date = dateOf(value['date']);
  if (date === undefined) return undefined;
  const declarationDate = dateOf(value['declarationDate']);
  const changeReason = textOf(value['changeReason']);
  const totalShares = numberOf(value['capitalization']);
  const floatSharesA = numberOf(value['outstandingSharesA']);
  const restrictedSharesA = numberOf(value['limitedSharesA']);
  const hShares = numberOf(value['capitalizationH']);
  return {
    date,
    ...(declarationDate === undefined ? {} : { declarationDate }),
    ...(changeReason === undefined ? {} : { changeReason }),
    ...(totalShares === undefined ? {} : { totalShares }),
    ...(floatSharesA === undefined ? {} : { floatSharesA }),
    ...(restrictedSharesA === undefined ? {} : { restrictedSharesA }),
    ...(hShares === undefined ? {} : { hShares }),
  };
}

/**
 * 造 `lixinger:company-equity-change`。
 * @param token - 每次读取现解一次 Token。
 * @param now - 毫秒时间戳（测试注入）。
 * @returns dataset。
 */
export function companyEquityChangeDataset(token: () => Promise<string>, now: () => number): DatasetProvider {
  return {
    id: COMPANY_EQUITY_CHANGE_DATASET,
    plugin: PLUGIN_NAME,
    title: { zh: '股本变动', en: 'Share capital changes' },
    description: {
      zh: '理杏仁股本变动：总股本/流通/限售/H 股与变动原因（A 股 / 港股 / 美股；需 Token）',
      en: 'Lixinger share capital changes: total, float, restricted and H shares with reasons (CN/HK/US; token required)',
    },
    params: {
      ticker: { type: 'string', description: '代码：A 股 6 位 / 港股 5 位 / 美股大写' },
      market: { type: 'string', description: '市场：cn（默认）/ hk / us' },
      years: { type: 'number', description: `回溯年数（默认 5，上限 ${MAX_DIVIDEND_YEARS}）` },
    },
    minIntervalMs: 3_600_000,
    cacheTtlMs: 21_600_000,
    classifyError: classifyLixingerError,
    async read(ctx: DatasetReadContext): Promise<CompanyEquityChangePayload> {
      const area = areaOf(ctx.params['market']);
      if (area === undefined) {
        throw new LixingerError('bad-args', 'market 只能是 cn / hk / us。');
      }
      const ticker = tickerOf(area, ctx.params['ticker']);
      if (ticker === undefined) throw new LixingerError('bad-args', tickerHintOf(area));
      const years = yearsOf(ctx.params['years']);
      const data = await callLixinger(ctx, {
        path: AREA_PATHS[area].equityChange,
        body: { stockCode: ticker, ...latestWindow(now(), years * 365) },
        token: await token(),
        what: '理杏仁股本变动',
      });
      if (!Array.isArray(data)) {
        throw new LixingerError('upstream-error', '理杏仁股本变动缺少 data 数组。');
      }
      const rows = data
        .map(rowOf)
        .filter((row): row is EquityChangeRow => row !== undefined)
        .sort((a, b) => b.date.localeCompare(a.date));
      return { market: area, ticker, rows };
    },
  };
}
