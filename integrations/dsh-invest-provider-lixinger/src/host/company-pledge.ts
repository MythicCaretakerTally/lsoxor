// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 公司股权质押/解押（`lixinger:company-pledge`）。
 *
 * 上游一条记录既能是「质押」也能是「解除质押」（`pledgeDischargeDate`/`amount`
 * 有值就是解押）。比例字段是 0–1，出口折成百分数。
 *
 * A 股之外也接了（端点存在），但港股/美股通常回空表 —— 空是空，不是故障。
 *
 * @module dsh-invest-provider-lixinger/host/company-pledge
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import { AREA_PATHS, PLUGIN_NAME } from '../shared/descriptor.ts';
import {
  COMPANY_PLEDGE_DATASET,
  type CompanyPledgePayload,
  type PledgeRow,
} from '../shared/dataset.ts';
import { latestWindow } from './clock.ts';
import { MAX_DIVIDEND_YEARS, yearsOf } from './dividend.ts';
import { LixingerError, classifyLixingerError } from './errors.ts';
import { callLixinger } from './http.ts';
import { dateOf, isRecord, numberOf, percentOf, textOf } from './parse.ts';
import { areaOf, tickerHintOf, tickerOf } from './ticker.ts';

/**
 * 上游的一行 → 载荷行。
 * @param value - `data[]` 的一项。
 * @returns 行；缺日期时 undefined。
 */
function rowOf(value: unknown): PledgeRow | undefined {
  if (!isRecord(value)) return undefined;
  const date = dateOf(value['date']);
  if (date === undefined) return undefined;
  const startDate = dateOf(value['pledgeStartDate']);
  const endDate = dateOf(value['pledgeEndDate']);
  const dischargeDate = dateOf(value['pledgeDischargeDate']);
  const pledgor = textOf(value['pledgor']);
  const pledgee = textOf(value['pledgee']);
  const matters = textOf(value['pledgeMatters']);
  const percentOfTotalEquity = percentOf(value['pledgePercentageOfTotalEquity']);
  const dischargeAmount = numberOf(value['pledgeDischargeAmount']);
  const accumulated = percentOf(value['accumulatedPledgePercentageOfTotalEquity']);
  return {
    date,
    ...(pledgor === undefined ? {} : { pledgor }),
    ...(pledgee === undefined ? {} : { pledgee }),
    ...(matters === undefined ? {} : { matters }),
    ...(percentOfTotalEquity === undefined ? {} : { percentOfTotalEquity }),
    ...(startDate === undefined ? {} : { startDate }),
    ...(endDate === undefined ? {} : { endDate }),
    ...(dischargeDate === undefined ? {} : { dischargeDate }),
    ...(dischargeAmount === undefined ? {} : { dischargeAmount }),
    ...(accumulated === undefined ? {} : { accumulatedPercentOfTotalEquity: accumulated }),
  };
}

/**
 * 造 `lixinger:company-pledge`。
 * @param token - 每次读取现解一次 Token。
 * @param now - 毫秒时间戳（测试注入）。
 * @returns dataset。
 */
export function companyPledgeDataset(token: () => Promise<string>, now: () => number): DatasetProvider {
  return {
    id: COMPANY_PLEDGE_DATASET,
    plugin: PLUGIN_NAME,
    title: { zh: '股权质押', en: 'Share pledges' },
    description: {
      zh: '理杏仁股权质押与解押：出质人/质权人/占比/解押（A 股为主；需 Token）',
      en: 'Lixinger share pledges: pledgor, pledgee, ratio and discharge (mostly CN; token required)',
    },
    params: {
      ticker: { type: 'string', description: '代码：A 股 6 位 / 港股 5 位 / 美股大写' },
      market: { type: 'string', description: '市场：cn（默认）/ hk / us' },
      years: { type: 'number', description: `回溯年数（默认 5，上限 ${MAX_DIVIDEND_YEARS}）` },
    },
    minIntervalMs: 3_600_000,
    cacheTtlMs: 21_600_000,
    classifyError: classifyLixingerError,
    async read(ctx: DatasetReadContext): Promise<CompanyPledgePayload> {
      const area = areaOf(ctx.params['market']);
      if (area === undefined) {
        throw new LixingerError('bad-args', 'market 只能是 cn / hk / us。');
      }
      const ticker = tickerOf(area, ctx.params['ticker']);
      if (ticker === undefined) throw new LixingerError('bad-args', tickerHintOf(area));
      const years = yearsOf(ctx.params['years']);
      const data = await callLixinger(ctx, {
        path: AREA_PATHS[area].pledge,
        body: { stockCode: ticker, ...latestWindow(now(), years * 365) },
        token: await token(),
        what: '理杏仁股权质押',
      });
      if (!Array.isArray(data)) {
        throw new LixingerError('upstream-error', '理杏仁股权质押缺少 data 数组。');
      }
      const rows = data
        .map(rowOf)
        .filter((row): row is PledgeRow => row !== undefined)
        .sort((a, b) => b.date.localeCompare(a.date));
      return { market: area, ticker, rows };
    },
  };
}
