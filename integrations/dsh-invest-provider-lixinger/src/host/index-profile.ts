// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 指数基础信息（`lixinger:index-profile`）。
 *
 * 回答「这是什么指数」：名称、编制方（中证/国证/理杏仁/恒生/标普）、类型
 * （规模/行业/风格…）、发布时间、调样频率、计算方式。指数估值与成分回答的是
 * 「贵不贵」「有哪些」，这一份回答身份。
 *
 * @module dsh-invest-provider-lixinger/host/index-profile
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import { AREA_PATHS, PLUGIN_NAME } from '../shared/descriptor.ts';
import { INDEX_PROFILE_DATASET, type IndexProfilePayload } from '../shared/dataset.ts';
import { LixingerError, classifyLixingerError } from './errors.ts';
import { callLixinger } from './http.ts';
import { dateOf, isRecord, textOf } from './parse.ts';
import { areaOf, indexHintOf, indexTickerOf } from './ticker.ts';

/**
 * 造 `lixinger:index-profile`。
 * @param token - 每次读取现解一次 Token。
 * @returns dataset。
 */
export function indexProfileDataset(token: () => Promise<string>): DatasetProvider {
  return {
    id: INDEX_PROFILE_DATASET,
    plugin: PLUGIN_NAME,
    title: { zh: '指数信息', en: 'Index profile' },
    description: {
      zh: '理杏仁指数信息：编制方/类型/发布时间/调样频率/计算方式（A 股 / 港股 / 美股；需 Token）',
      en: 'Lixinger index profile: provider, series, launch date, rebalancing and calculation method (CN/HK/US; token required)',
    },
    params: {
      index: { type: 'string', description: '指数代码：A 股 6 位 / 港股大写 / 美股可带前导点' },
      market: { type: 'string', description: '市场：cn（默认）/ hk / us' },
    },
    // 指数元信息几乎不变；一天一次足够。
    minIntervalMs: 86_400_000,
    cacheTtlMs: 86_400_000,
    classifyError: classifyLixingerError,
    async read(ctx: DatasetReadContext): Promise<IndexProfilePayload> {
      const area = areaOf(ctx.params['market']);
      if (area === undefined) {
        throw new LixingerError('bad-args', 'market 只能是 cn / hk / us。');
      }
      const index = indexTickerOf(area, ctx.params['index']);
      if (index === undefined) throw new LixingerError('bad-args', indexHintOf(area));
      const data = await callLixinger(ctx, {
        path: AREA_PATHS[area].index,
        body: { stockCodes: [index] },
        token: await token(),
        what: '理杏仁指数信息',
      });
      if (!Array.isArray(data)) {
        throw new LixingerError('upstream-error', '理杏仁指数信息缺少 data 数组。');
      }
      const first = data[0];
      if (first === undefined) {
        throw new LixingerError('not-covered', `理杏仁没有 ${index} 这个指数。`);
      }
      if (!isRecord(first)) {
        throw new LixingerError('upstream-error', '理杏仁指数信息返回了非对象行。');
      }
      const launchDate = dateOf(first['launchDate']);
      return {
        market: area,
        index,
        ...(textOf(first['name']) === undefined ? {} : { name: textOf(first['name']) }),
        ...(textOf(first['source']) === undefined ? {} : { source: textOf(first['source']) }),
        ...(textOf(first['series']) === undefined ? {} : { series: textOf(first['series']) }),
        ...(launchDate === undefined ? {} : { launchDate }),
        ...(textOf(first['rebalancingFrequency']) === undefined
          ? {}
          : { rebalancingFrequency: textOf(first['rebalancingFrequency']) }),
        ...(textOf(first['calculationMethod']) === undefined
          ? {}
          : { calculationMethod: textOf(first['calculationMethod']) }),
        ...(textOf(first['fsTableType']) === undefined
          ? {}
          : { fsTableType: textOf(first['fsTableType']) }),
        ...(textOf(first['currency']) === undefined ? {} : { currency: textOf(first['currency']) }),
      };
    },
  };
}
