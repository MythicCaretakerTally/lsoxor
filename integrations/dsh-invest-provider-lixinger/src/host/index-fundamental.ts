// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 指数估值与历史分位（`lixinger:index-fundamental`）。
 *
 * 取「最近一个交易日」：上游要求 `startDate` 与 `date` 至少给一个，而「今天」可能是
 * 周末/节假日/还没更新，所以给一个 30 天窗口 + `limit: 1`，拿窗口里最新的一行。
 *
 * 分位点是这个面存在的理由：官方文件（`cnindex:index-valuation`）只有当前 PE/股息率，
 * 回答不了「贵不贵」。
 *
 * @module dsh-invest-provider-lixinger/host/index-fundamental
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import { AREA_PATHS, PLUGIN_NAME } from '../shared/descriptor.ts';
import {
  INDEX_FUNDAMENTAL_DATASET,
  type IndexFundamentalPayload,
} from '../shared/dataset.ts';
import { latestWindow } from './clock.ts';
import { LixingerError, classifyLixingerError } from './errors.ts';
import { callLixinger } from './http.ts';
import { dateOf, isRecord, numberOf, percentOf, textOf } from './parse.ts';
import { areaOf, indexHintOf, indexTickerOf } from './ticker.ts';

/**
 * 要哪些指标。
 *
 * 写法是上游的四段式 `[metricsName].[granularity].[metricsType].[statisticsDataType]`：
 * 分位点必须带 granularity（`pe_ttm.mcw.cvpos` 会被上游判成非法指标），当前值不需要。
 * 总市值加权（`mcw`）是指数的口径；分位点给 10 年与 5 年两档。
 */
const METRICS = [
  'pe_ttm.mcw',
  'pe_ttm.y10.mcw.cvpos',
  'pe_ttm.y5.mcw.cvpos',
  'pb.mcw',
  'pb.y10.mcw.cvpos',
  'ps_ttm.mcw',
  'dyr.mcw',
  'dyr.y10.mcw.cvpos',
  'mc',
  'cp',
  'cpc',
] as const;

/**
 * 最新一行 → 载荷。
 * @param index - 指数代码（回显用）。
 * @param row - 上游 `data[0]`。
 * @returns 载荷。
 */
function payloadOf(
  area: 'cn' | 'hk' | 'us',
  index: string,
  row: Record<string, unknown>,
): IndexFundamentalPayload {
  const asOf = dateOf(row['date']);
  return {
    market: area,
    index,
    ...(asOf === undefined ? {} : { asOf }),
    ...(numberOf(row['pe_ttm.mcw']) === undefined ? {} : { peTtm: numberOf(row['pe_ttm.mcw']) }),
    ...(percentOf(row['pe_ttm.y10.mcw.cvpos']) === undefined
      ? {}
      : { peTtmPercentile10y: percentOf(row['pe_ttm.y10.mcw.cvpos']) }),
    ...(percentOf(row['pe_ttm.y5.mcw.cvpos']) === undefined
      ? {}
      : { peTtmPercentile5y: percentOf(row['pe_ttm.y5.mcw.cvpos']) }),
    ...(numberOf(row['pb.mcw']) === undefined ? {} : { pb: numberOf(row['pb.mcw']) }),
    ...(percentOf(row['pb.y10.mcw.cvpos']) === undefined
      ? {}
      : { pbPercentile10y: percentOf(row['pb.y10.mcw.cvpos']) }),
    ...(numberOf(row['ps_ttm.mcw']) === undefined ? {} : { psTtm: numberOf(row['ps_ttm.mcw']) }),
    ...(percentOf(row['dyr.mcw']) === undefined
      ? {}
      : { dividendYieldPercent: percentOf(row['dyr.mcw']) }),
    ...(percentOf(row['dyr.y10.mcw.cvpos']) === undefined
      ? {}
      : { dividendYieldPercentile10y: percentOf(row['dyr.y10.mcw.cvpos']) }),
    ...(numberOf(row['mc']) === undefined ? {} : { marketCap: numberOf(row['mc']) }),
    ...(numberOf(row['cp']) === undefined ? {} : { close: numberOf(row['cp']) }),
    ...(percentOf(row['cpc']) === undefined ? {} : { changePercent: percentOf(row['cpc']) }),
  };
}

/**
 * 造 `lixinger:index-fundamental`。
 * @param token - 每次读取现解一次 Token。
 * @param now - 毫秒时间戳（测试注入）。
 * @returns dataset。
 */
export function indexFundamentalDataset(token: () => Promise<string>, now: () => number): DatasetProvider {
  return {
    id: INDEX_FUNDAMENTAL_DATASET,
    plugin: PLUGIN_NAME,
    title: { zh: '指数估值', en: 'Index valuation' },
    description: {
      zh: '理杏仁指数估值：PE-TTM / PB / PS-TTM / 股息率与 10 年分位（需 Token）',
      en: 'Lixinger index valuation: PE-TTM / PB / PS-TTM / dividend yield with 10-year percentiles (token required)',
    },
    params: {
      index: { type: 'string', description: '指数代码：A 股 6 位 / 港股大写 / 美股可带前导点' },
      market: { type: 'string', description: '市场：cn（默认）/ hk / us' },
    },
    // 日频数据：1h 地板 + 6h 缓存，别按行情节奏轮询。
    minIntervalMs: 3_600_000,
    cacheTtlMs: 21_600_000,
    classifyError: classifyLixingerError,
    async read(ctx: DatasetReadContext): Promise<IndexFundamentalPayload> {
      const area = areaOf(ctx.params['market']);
      if (area === undefined) {
        throw new LixingerError('bad-args', 'market 只能是 cn / hk / us。');
      }
      const index = indexTickerOf(area, ctx.params['index']);
      if (index === undefined) throw new LixingerError('bad-args', indexHintOf(area));
      const data = await callLixinger(ctx, {
        path: AREA_PATHS[area].indexFundamental,
        body: {
          stockCodes: [index],
          ...latestWindow(now()),
          limit: 1,
          metricsList: [...METRICS],
        },
        token: await token(),
        what: '理杏仁指数估值',
      });
      if (!Array.isArray(data)) {
        throw new LixingerError('upstream-error', '理杏仁指数估值缺少 data 数组。');
      }
      const latest = data[0];
      // 窗口里没有交易日 = 这个指数这段时间没有数据，是空表不是故障。
      if (latest === undefined) return { market: area, index };
      if (!isRecord(latest)) {
        throw new LixingerError('upstream-error', '理杏仁指数估值返回了非对象行。');
      }
      const code = textOf(latest['stockCode']);
      if (code !== undefined && code !== index) {
        throw new LixingerError('upstream-error', `理杏仁指数估值返回了不同指数（${code}）。`);
      }
      return payloadOf(area, index, latest);
    },
  };
}
