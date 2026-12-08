// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 指数日 K（`lixinger:index-candlestick`）。
 *
 * 上游要单数 `stockCode` + `type`（`normal` 不复权 / `total_return` 全收益）。
 * 这是本包唯一一条**序列**数据：其它 dataset 都是「某一刻的一张表」，K 线是
 * 一段时间轴 —— 所以 payload 用 `rows`（按日期从新到旧），由调用方自己决定画法。
 *
 * 不输出上游的 `change`：它的口径在两个接口之间不一致（同一个指数，估值接口的
 * `cpc` 是百分数，K 线接口的 `change` 不是），带上它只会把口径问题传导出去。
 *
 * @module dsh-invest-provider-lixinger/host/index-candlestick
 */

import type { DatasetProvider, DatasetReadContext } from 'dsh-invest';
import { AREA_PATHS, PLUGIN_NAME } from '../shared/descriptor.ts';
import {
  INDEX_CANDLESTICK_DATASET,
  type CandlestickRow,
  type IndexCandlestickPayload,
} from '../shared/dataset.ts';
import { latestWindow } from './clock.ts';
import { LixingerError, classifyLixingerError } from './errors.ts';
import { callLixinger } from './http.ts';
import { dateOf, isRecord, numberOf } from './parse.ts';
import { areaOf, indexHintOf, indexTickerOf } from './ticker.ts';

/** 默认取多少根日 K；上限对齐 dataset 载荷上限。 */
const DEFAULT_DAYS = 120;
const MAX_DAYS = 500;

/** 两种 K 线口径（上游的 `type`）。 */
const TYPES = ['normal', 'total_return'] as const;
type CandlestickType = typeof TYPES[number];

/**
 * 天数：缺省 120，夹在 1–500。
 * @param value - `ctx.params.days`。
 * @returns 整数天。
 */
function daysOf(value: unknown): number {
  const parsed = numberOf(value);
  if (parsed === undefined) return DEFAULT_DAYS;
  return Math.min(MAX_DAYS, Math.max(1, Math.round(parsed)));
}

/**
 * `type` 参数：缺省不复权。
 * @param value - `ctx.params.type`。
 * @returns 口径；不认识时 undefined。
 */
function typeOf(value: unknown): CandlestickType | undefined {
  if (value === undefined || value === null || value === '') return 'normal';
  return (TYPES as readonly unknown[]).includes(value) ? value as CandlestickType : undefined;
}

/**
 * 上游的一行 → 一根 K。
 * @param value - `data[]` 的一项。
 * @returns 行；缺日期或 OHLC 不全时 undefined（不补 0）。
 */
function candleOf(value: unknown): CandlestickRow | undefined {
  if (!isRecord(value)) return undefined;
  const date = dateOf(value['date']);
  const open = numberOf(value['open']);
  const high = numberOf(value['high']);
  const low = numberOf(value['low']);
  const close = numberOf(value['close']);
  if (date === undefined || open === undefined || high === undefined
    || low === undefined || close === undefined) {
    return undefined;
  }
  const volume = numberOf(value['volume']);
  const amount = numberOf(value['amount']);
  return {
    date,
    open,
    high,
    low,
    close,
    ...(volume === undefined ? {} : { volume }),
    ...(amount === undefined ? {} : { amount }),
  };
}

/**
 * 造 `lixinger:index-candlestick`。
 * @param token - 每次读取现解一次 Token。
 * @param now - 毫秒时间戳（测试注入）。
 * @returns dataset。
 */
export function indexCandlestickDataset(token: () => Promise<string>, now: () => number): DatasetProvider {
  return {
    id: INDEX_CANDLESTICK_DATASET,
    plugin: PLUGIN_NAME,
    title: { zh: '指数 K 线', en: 'Index candles' },
    description: {
      zh: '理杏仁指数日 K：不复权或全收益，最近 N 个交易日（需 Token）',
      en: 'Lixinger index daily candles, price or total-return, latest N trading days (token required)',
    },
    params: {
      index: { type: 'string', description: '指数代码：A 股 6 位 / 港股大写 / 美股可带前导点' },
      market: { type: 'string', description: '市场：cn（默认）/ hk / us' },
      type: { type: 'string', description: 'normal（默认，不复权）/ total_return（全收益）' },
      days: { type: 'number', description: `取最近多少根日 K（默认 ${DEFAULT_DAYS}，上限 ${MAX_DAYS}）` },
    },
    // 日 K 每交易日更新。
    minIntervalMs: 3_600_000,
    cacheTtlMs: 21_600_000,
    classifyError: classifyLixingerError,
    async read(ctx: DatasetReadContext): Promise<IndexCandlestickPayload> {
      const area = areaOf(ctx.params['market']);
      if (area === undefined) {
        throw new LixingerError('bad-args', 'market 只能是 cn / hk / us。');
      }
      const index = indexTickerOf(area, ctx.params['index']);
      if (index === undefined) throw new LixingerError('bad-args', indexHintOf(area));
      const type = typeOf(ctx.params['type']);
      if (type === undefined) {
        throw new LixingerError('bad-args', 'type 只能是 normal / total_return。');
      }
      const days = daysOf(ctx.params['days']);
      const data = await callLixinger(ctx, {
        path: AREA_PATHS[area].indexCandlestick,
        body: {
          stockCode: index,
          type,
          // 上游没有 limit：给足自然日窗口，再自己切最近 N 根（节假日不会挤空）。
          ...latestWindow(now(), days * 2 + 20),
        },
        token: await token(),
        what: '理杏仁指数 K 线',
      });
      if (!Array.isArray(data)) {
        throw new LixingerError('upstream-error', '理杏仁指数 K 线缺少 data 数组。');
      }
      const rows = data
        .map(candleOf)
        .filter((row): row is CandlestickRow => row !== undefined)
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, days);
      return { market: area, index, type, rows };
    },
  };
}
