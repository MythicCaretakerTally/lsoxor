/**
 * `tencent:ticks`：把逐笔读取面翻成一整天的磁带。
 *
 * 拼接不能拿序号当游标 —— 后台有几份明细，同一时刻的一笔在别的副本里可能被拆成
 * 两笔，序号会差几笔。这里用 `tickKey`（时间/价/量/额/方向）在相邻两批里找接缝，
 * 找不到就退回「时间更早的那些」，并在载荷里如实标注 `complete`。
 *
 * @module dsh-invest-provider-tencent-finance/host/ticks-dataset
 */

import type { DatasetProvider, DatasetReadContext, DetailPorts } from 'dsh-invest';
import {
  TICKS_CACHE_TTL_MS,
  TICKS_DATASET,
  TICKS_DEFAULT_LIMIT,
  TICKS_LIMIT_MAX,
  TICKS_LIMIT_MIN,
  TICKS_MAX_PAGES,
  TICKS_MIN_INTERVAL_MS,
  TICKS_OVERLAP,
  type TickRow,
  type TicksPayload,
} from '../shared/ticks-dataset.ts';
import { DatasetError } from './datasets.ts';
import { tencentSymbolOf } from './symbol.ts';
import { tencentTickReader, tickKey, type TencentTick, type TencentTickReader } from './ticks.ts';

/** 只支持 A 股个股与场内 ETF：北交所、指数没有逐笔。 */
function symbolOf(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  const symbol = text === '' ? undefined : tencentSymbolOf(text);
  if (symbol === undefined) {
    throw new DatasetError('bad-args', `tencent:ticks 的 symbol 认不出：${typeof raw === 'string' ? raw : typeof raw}`);
  }
  if (symbol.startsWith('bj')) {
    throw new DatasetError('bad-args', `腾讯逐笔不覆盖 ${symbol}（北交所没有分笔）`);
  }
  const bare = symbol.slice(2);
  // 沪市 000xxx 是指数、深市 399xxx 也是指数；两者都没有逐笔。
  if ((symbol.startsWith('sh') && bare.startsWith('000')) || (symbol.startsWith('sz') && bare.startsWith('399'))) {
    throw new DatasetError('bad-args', `腾讯逐笔不覆盖指数 ${symbol}`);
  }
  return symbol;
}

/** 从参数里取笔数上限。 */
function limitOf(params: Readonly<Record<string, unknown>> | undefined): number {
  const raw = params?.['limit'];
  if (raw === undefined) return TICKS_DEFAULT_LIMIT;
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < TICKS_LIMIT_MIN || limit > TICKS_LIMIT_MAX) {
    throw new DatasetError('bad-args', `tencent:ticks 的 limit 需在 ${TICKS_LIMIT_MIN}–${TICKS_LIMIT_MAX}`);
  }
  return limit;
}

/** 把接缝处找到的那一笔之后切掉（两侧都保留它）。 */
function stitch(older: readonly TencentTick[], head: TencentTick): readonly TencentTick[] {
  const key = tickKey(head);
  let at = -1;
  for (let index = older.length - 1; index >= 0; index -= 1) {
    const tick = older[index];
    if (tick !== undefined && tickKey(tick) === key) {
      at = index;
      break;
    }
  }
  if (at >= 0) return older.slice(0, at);
  // 换了副本、接缝那一笔不在这一批：退回「时间早于接缝」的那些。
  return older.filter((tick) => tick.clock < head.clock);
}

/**
 * 读一整天的分笔。
 * @param ports - 读取面（`now` 不用）。
 * @param symbol - 腾讯 symbol。
 * @param limit - 最多返回多少笔（取**最近**的那些）。
 * @param reader - 逐笔读取面（测试注入）。
 * @returns 载荷。
 */
export async function readDayTicks(
  ports: DetailPorts,
  symbol: string,
  limit: number,
  reader: TencentTickReader = tencentTickReader,
): Promise<TicksPayload> {
  const latest = await reader.readLatest(ports, symbol);
  if (latest === undefined) throw new DatasetError('upstream-error', `腾讯逐笔 ${symbol} 没有响应`);
  if (latest.ticks.length === 0) {
    throw new DatasetError('upstream-error', `腾讯逐笔 ${symbol} 在 ${latest.day} 还没有成交（停牌 / 未开盘 / 集合竞价未撮合）`);
  }
  const day = latest.day;
  let rows: TencentTick[] = [...latest.ticks];
  let firstSeq = rows[0]?.seq ?? 0;
  let pages = 1;
  let complete = firstSeq === 0;
  while (!complete && pages < TICKS_MAX_PAGES) {
    const head = rows[0];
    if (head === undefined) break;
    const older = await reader.readBefore(ports, symbol, firstSeq + TICKS_OVERLAP);
    pages += 1;
    if (older === undefined || older.ticks.length === 0) break;
    if (older.day !== day) {
      throw new DatasetError('upstream-error', `腾讯逐笔 ${symbol} 取数期间交易日从 ${day} 变成 ${older.day}`);
    }
    const prefix = stitch(older.ticks, head);
    if (prefix.length === 0) break;
    rows = [...prefix, ...rows];
    firstSeq = prefix[0]?.seq ?? firstSeq;
    complete = firstSeq === 0;
  }
  const tail = rows.slice(Math.max(0, rows.length - limit));
  const out: TickRow[] = tail.map((tick, index) => ({
    time: tick.clock,
    seq: index,
    price: tick.price,
    change: tick.change,
    volume: tick.volume,
    amount: tick.amount,
    ...(tick.side === undefined ? {} : { side: tick.side }),
  }));
  for (let index = 1; index < out.length; index += 1) {
    if (out[index]!.time < out[index - 1]!.time) {
      throw new DatasetError('upstream-error', `腾讯逐笔 ${symbol} 拼接后时间倒退：${out[index - 1]!.time} → ${out[index]!.time}`);
    }
  }
  return { date: day, symbol, rows: out, complete, pages };
}

/** 造 `tencent:ticks`。 */
export function ticksProvider(options: { readonly reader?: TencentTickReader } = {}): DatasetProvider {
  const reader = options.reader ?? tencentTickReader;
  return {
    id: TICKS_DATASET,
    title: { zh: '当日逐笔', en: 'Intraday ticks' },
    description: {
      zh: '最近一个交易日的全部分笔（约 3 秒一笔，价/手/元/方向）；从最新往前翻到当日第一笔，盘中调用可能不完整',
      en: 'All trade prints of the latest trading day (about one per 3 seconds); paged back to the first print, may be incomplete intraday',
    },
    minIntervalMs: TICKS_MIN_INTERVAL_MS,
    cacheTtlMs: TICKS_CACHE_TTL_MS,
    params: {
      symbol: { type: 'string', description: 'A 股代码或腾讯写法（600519 / sh600519）；北交所与指数不支持' },
      limit: { type: 'number', description: `${TICKS_LIMIT_MIN}–${TICKS_LIMIT_MAX}，缺省 ${TICKS_DEFAULT_LIMIT}` },
    },
    async read(ctx: DatasetReadContext) {
      const params = ctx.params as Readonly<Record<string, unknown>> | undefined;
      const symbol = symbolOf(params?.['symbol']);
      const limit = limitOf(params);
      const ports: DetailPorts = {
        fetchJson: ctx.port.fetchJson as DetailPorts['fetchJson'],
        now: Date.now,
        warn: () => {},
      };
      return readDayTicks(ports, symbol, limit, reader);
    },
  };
}
