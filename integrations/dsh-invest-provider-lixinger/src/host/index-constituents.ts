// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 指数成分名单（`lixinger:index-constituents`）。
 *
 * 上游只给代码 + 中英文名，**没有权重** —— 权重仍归官方文件（`cnindex:*`）与东财。
 * 所以这份 dataset 是「覆盖面的回退来源」：东财/中证/国证都不认识的指数，理杏仁
 * 大概率认识（它有自己的指数库，`source: lxri`）。
 *
 * @module dsh-invest-provider-lixinger/host/index-constituents
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import { AREA_PATHS, PLUGIN_NAME } from '../shared/descriptor.ts';
import {
  INDEX_CONSTITUENTS_DATASET,
  type ConstituentRow,
  type IndexConstituentsPayload,
} from '../shared/dataset.ts';
import { LixingerError, classifyLixingerError } from './errors.ts';
import { callLixinger } from './http.ts';
import { isRecord, textOf } from './parse.ts';
import { areaOf, indexHintOf, indexTickerOf } from './ticker.ts';

/**
 * 上游的名称是多语言对象（`{ cmn_hans_cn, en }`），旧响应里也可能直接是字符串。
 * @param value - `stockName`。
 * @returns 中文名优先，其次英文，最后 undefined。
 */
function nameOf(value: unknown): string | undefined {
  if (typeof value === 'string') return textOf(value);
  if (!isRecord(value)) return undefined;
  return textOf(value['cmn_hans_cn']) ?? textOf(value['en']);
}

/**
 * 上游的一个成分 → 行。
 * @param value - `constituents[]` 的一项。
 * @returns 行；缺代码或名称时 undefined（宁可少一行，也不画空行）。
 */
function rowOf(value: unknown): ConstituentRow | undefined {
  if (!isRecord(value)) return undefined;
  const code = textOf(value['stockCode']);
  const name = nameOf(value['stockName']);
  if (code === undefined || name === undefined) return undefined;
  return { code, name };
}

/**
 * 造 `lixinger:index-constituents`。
 * @param token - 每次读取现解一次 Token。
 * @returns dataset。
 */
export function indexConstituentsDataset(token: () => Promise<string>): DatasetProvider {
  return {
    id: INDEX_CONSTITUENTS_DATASET,
    plugin: PLUGIN_NAME,
    title: { zh: '指数成分', en: 'Index constituents' },
    description: {
      zh: '理杏仁指数样本名单（无权重；需 Token）',
      en: 'Lixinger index constituents, names only, no weights (token required)',
    },
    params: {
      index: { type: 'string', description: '指数代码：A 股 6 位 / 港股大写 / 美股可带前导点' },
      market: { type: 'string', description: '市场：cn（默认）/ hk / us' },
    },
    minIntervalMs: 3_600_000,
    cacheTtlMs: 21_600_000,
    classifyError: classifyLixingerError,
    async read(ctx: DatasetReadContext): Promise<IndexConstituentsPayload> {
      const area = areaOf(ctx.params['market']);
      if (area === undefined) {
        throw new LixingerError('bad-args', 'market 只能是 cn / hk / us。');
      }
      const index = indexTickerOf(area, ctx.params['index']);
      if (index === undefined) throw new LixingerError('bad-args', indexHintOf(area));
      const data = await callLixinger(ctx, {
        path: AREA_PATHS[area].indexConstituents,
        body: { stockCodes: [index], date: 'latest' },
        token: await token(),
        what: '理杏仁指数成分',
      });
      if (!Array.isArray(data)) {
        throw new LixingerError('upstream-error', '理杏仁指数成分缺少 data 数组。');
      }
      const first = data[0];
      // 没有这个指数（上游对不认识的代码也回 `data: []`）：空表，让上层回退下一个源。
      if (first === undefined) return { market: area, index, rows: [] };
      if (!isRecord(first)) {
        throw new LixingerError('upstream-error', '理杏仁指数成分返回了非对象行。');
      }
      const code = textOf(first['stockCode']);
      if (code !== undefined && code !== index) {
        throw new LixingerError('upstream-error', `理杏仁指数成分返回了不同指数（${code}）。`);
      }
      const list = first['constituents'];
      if (!Array.isArray(list)) {
        throw new LixingerError('upstream-error', '理杏仁指数成分缺少 constituents 数组。');
      }
      const rows = list
        .map(rowOf)
        .filter((row): row is ConstituentRow => row !== undefined);
      return { market: area, index, rows };
    },
  };
}
