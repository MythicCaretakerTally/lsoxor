// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * A 股个股估值与历史分位（`lixinger:company-fundamental`）。
 *
 * 上游按**财报类型**把估值拆成多个端点（非金融/银行/证券/保险/REIT/其它金融）。
 * 用错一支不会报错，只会把银行股的 PE 算成非金融口径 —— 所以先查一次
 * `/api/cn/company` 的 `fsTableType`，再拼端点；两种都认不出来时如实说「不覆盖」，
 * 不猜。
 *
 * @module dsh-invest-provider-lixinger/host/company-fundamental
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import { AREA_PATHS, PLUGIN_NAME } from '../shared/descriptor.ts';
import {
  COMPANY_FUNDAMENTAL_DATASET,
  type CompanyFundamentalPayload,
} from '../shared/dataset.ts';
import { latestWindow } from './clock.ts';
import { fetchCompanyInfo, fsSegmentOf, type CompanyInfo } from './company-info.ts';
import { areaOf, tickerHintOf, tickerOf } from './ticker.ts';
import { LixingerError, classifyLixingerError } from './errors.ts';
import { callLixinger } from './http.ts';
import { dateOf, isRecord, numberOf, percentOf, textOf } from './parse.ts';

/**
 * 要哪些指标。
 *
 * 个股的分位点写法比指数少一段 `metricsType`（个股没有加权口径），是
 * `[metricsName].[granularity].[statisticsDataType]`。
 */
const METRICS = [
  'pe_ttm',
  'pe_ttm.y10.cvpos',
  'pb',
  'pb.y10.cvpos',
  'ps_ttm',
  'dyr',
  'dyr.y10.cvpos',
  'mc',
  'sp',
] as const;

/**
 * 最新一行 → 载荷。
 * @param ticker - 6 位代码。
 * @param info - 基础信息。
 * @param row - 上游 `data[0]`。
 * @returns 载荷。
 */
function payloadOf(
  area: 'cn' | 'hk' | 'us',
  ticker: string,
  info: CompanyInfo,
  row: Record<string, unknown>,
): CompanyFundamentalPayload {
  const asOf = dateOf(row['date']);
  return {
    market: area,
    ticker,
    ...(info.name === undefined ? {} : { name: info.name }),
    fsTableType: info.fsTableType,
    ...(asOf === undefined ? {} : { asOf }),
    ...(numberOf(row['pe_ttm']) === undefined ? {} : { peTtm: numberOf(row['pe_ttm']) }),
    ...(percentOf(row['pe_ttm.y10.cvpos']) === undefined
      ? {}
      : { peTtmPercentile10y: percentOf(row['pe_ttm.y10.cvpos']) }),
    ...(numberOf(row['pb']) === undefined ? {} : { pb: numberOf(row['pb']) }),
    ...(percentOf(row['pb.y10.cvpos']) === undefined
      ? {}
      : { pbPercentile10y: percentOf(row['pb.y10.cvpos']) }),
    ...(numberOf(row['ps_ttm']) === undefined ? {} : { psTtm: numberOf(row['ps_ttm']) }),
    ...(percentOf(row['dyr']) === undefined
      ? {}
      : { dividendYieldPercent: percentOf(row['dyr']) }),
    ...(percentOf(row['dyr.y10.cvpos']) === undefined
      ? {}
      : { dividendYieldPercentile10y: percentOf(row['dyr.y10.cvpos']) }),
    ...(numberOf(row['mc']) === undefined ? {} : { marketCap: numberOf(row['mc']) }),
    ...(numberOf(row['sp']) === undefined ? {} : { price: numberOf(row['sp']) }),
  };
}

/**
 * 造 `lixinger:company-fundamental`。
 * @param token - 每次读取现解一次 Token。
 * @param now - 毫秒时间戳（测试注入）。
 * @returns dataset。
 */
export function companyFundamentalDataset(token: () => Promise<string>, now: () => number): DatasetProvider {
  return {
    id: COMPANY_FUNDAMENTAL_DATASET,
    plugin: PLUGIN_NAME,
    title: { zh: '个股估值', en: 'Company valuation' },
    description: {
      zh: '理杏仁 A 股估值：PE-TTM / PB / PS-TTM / 股息率与 10 年分位（需 Token）',
      en: 'Lixinger A-share valuation: PE-TTM / PB / PS-TTM / dividend yield with 10-year percentiles (token required)',
    },
    params: {
      ticker: { type: 'string', description: '代码：A 股 6 位 / 港股 5 位 / 美股大写' },
      market: { type: 'string', description: '市场：cn（默认）/ hk / us' },
    },
    minIntervalMs: 3_600_000,
    cacheTtlMs: 21_600_000,
    classifyError: classifyLixingerError,
    async read(ctx: DatasetReadContext): Promise<CompanyFundamentalPayload> {
      const area = areaOf(ctx.params['market']);
      if (area === undefined) {
        throw new LixingerError('bad-args', 'market 只能是 cn / hk / us。');
      }
      const ticker = tickerOf(area, ctx.params['ticker']);
      if (ticker === undefined) throw new LixingerError('bad-args', tickerHintOf(area));
      // 一次读取只解一次 Token：两次调用之间用户改设置，不该出现半新半旧。
      const accessToken = await token();
      const info = await fetchCompanyInfo(ctx, area, ticker, accessToken);
      const segment = fsSegmentOf(info.fsTableType);
      if (segment === undefined) {
        throw new LixingerError(
          'not-covered',
          `理杏仁没有为财报类型 ${info.fsTableType} 提供估值端点。`,
        );
      }
      const data = await callLixinger(ctx, {
        path: `${AREA_PATHS[area].fundamental}/${segment}`,
        body: {
          stockCodes: [ticker],
          ...latestWindow(now()),
          limit: 1,
          metricsList: [...METRICS],
        },
        token: accessToken,
        what: '理杏仁个股估值',
      });
      if (!Array.isArray(data)) {
        throw new LixingerError('upstream-error', '理杏仁个股估值缺少 data 数组。');
      }
      const latest = data[0];
      // 窗口里没有交易日：仍然回显身份，让界面画「暂无」而不是错误。
      if (latest === undefined) {
        return {
          market: area,
          ticker,
          ...(info.name === undefined ? {} : { name: info.name }),
          fsTableType: info.fsTableType,
        };
      }
      if (!isRecord(latest)) {
        throw new LixingerError('upstream-error', '理杏仁个股估值返回了非对象行。');
      }
      const code = textOf(latest['stockCode']);
      if (code !== undefined && code !== ticker) {
        throw new LixingerError('upstream-error', `理杏仁个股估值返回了不同股票（${code}）。`);
      }
      return payloadOf(area, ticker, info, latest);
    },
  };
}
