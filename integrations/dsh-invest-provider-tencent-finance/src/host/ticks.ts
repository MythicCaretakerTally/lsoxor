/**
 * 腾讯逐笔（分笔）：`getMingxiV2` 一次最多 100 笔，`direction=1` 是「从最新往前」，
 * `id` 是「取序号不超过它的那一批」的游标。
 *
 * 三条上游事实决定这里的形状：
 *
 * 1. **只能往前翻**。要增量，只能记住上一笔、在新的一批里按内容找到它，
 *    它之后的部分才是新的；没有「从游标往后读」的参数。
 * 2. **后台有几份明细，分笔略有不同**（同一时刻的一笔，有的副本拆成两笔），
 *    所以序号会差几笔 —— 跨批拼接不能拿序号当游标，只能按
 *    「时间 / 价 / 量 / 额 / 方向」的内容对齐。
 * 3. **只有 `HH:MM:SS`**，交易日由响应里的 `date` 给。开盘前上游可能还挂着
 *    上一交易日的明细，用本地时钟拼日期会把它标成今天。
 *
 * 量是**手**、额是元（科创板在这里也是手，与 K 线不同）；约 3 秒一笔的分笔，
 * 不是 Level-2 逐笔。
 *
 * @module dsh-invest-provider-tencent-finance/host/ticks
 */

import type { DetailPorts } from 'dsh-invest';

const TICK_URL = 'https://web.ifzq.gtimg.cn/appstock/app/dealinfo/getMingxiV2';

/** 上游单批上限；`limit` 填更大也只给 100 笔。 */
export const TICK_BATCH = 100;

const UA = 'Mozilla/5.0 (compatible; dsh-invest ticks)';

/** 一笔逐笔。`seq` 是上游那一份明细的序号，只在同一批内可信。 */
export interface TencentTick {
  readonly seq: number;
  readonly clock: string;
  readonly price: number;
  /** 较上一笔的涨跌。 */
  readonly change: number;
  /** 手。 */
  readonly volume: number;
  /** 元。 */
  readonly amount: number;
  readonly side?: 'buy' | 'sell';
}

/** 一批逐笔（升序）与它所属的交易日（`YYYY-MM-DD`）。 */
export interface TencentTickBatch {
  readonly day: string;
  readonly ticks: readonly TencentTick[];
}

/** 逐笔读取面；测试注入替身时不必伪造 `fetchJson`。 */
export interface TencentTickReader {
  /** 最近一批（升序）。当日还没有成交时 `ticks` 为空。 */
  readLatest(ports: DetailPorts, symbol: string): Promise<TencentTickBatch | undefined>;
  /** 更早的一批：序号不超过 `cursor` 的那些（升序）。 */
  readBefore(ports: DetailPorts, symbol: string, cursor: number): Promise<TencentTickBatch | undefined>;
}

/**
 * 一笔逐笔的内容键。
 *
 * 跨批对齐只能用内容：序号会随副本差几笔，时间精确到秒、同一秒可以有多笔，
 * 所以把同一秒里的各字段一起算进去。同秒同价同量的两笔本就无从区分。
 * @param tick - 一笔。
 * @returns 内容键。
 */
export function tickKey(tick: TencentTick): string {
  return `${tick.clock}|${tick.price}|${tick.volume}|${tick.amount}|${tick.side ?? ''}`;
}

/**
 * 在升序的一批里找到 `key` 那一笔，返回它**之后**的部分。
 *
 * 从尾部往前找：上游同一批里可能有内容相同的两笔（同秒同价同量），
 * 取最后一笔才不会把中间那笔重复发出去。
 * @param ticks - 升序的逐笔。
 * @param key - 已发出的最后一笔的内容键。
 * @returns 新的那些；找不到（换了副本 / 已超出这一批）时 undefined。
 */
export function afterTick(ticks: readonly TencentTick[], key: string): readonly TencentTick[] | undefined {
  for (let index = ticks.length - 1; index >= 0; index -= 1) {
    const tick = ticks[index];
    if (tick !== undefined && tickKey(tick) === key) return ticks.slice(index + 1);
  }
  return undefined;
}

/** `HH:MM:SS` + 交易日 → epoch ms。A 股全年无夏令时，固定 `+08:00`。 */
export function tickTimeOf(day: string, clock: string): number {
  return Date.parse(`${day}T${clock}+08:00`);
}

/** `20261204` → `2026-12-04`。 */
function dayOf(raw: unknown): string | undefined {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!/^\d{8}$/.test(text)) return undefined;
  return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`;
}

function numberOf(raw: string): number {
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`腾讯逐笔的数值认不出：${raw}`);
  return value;
}

/**
 * 解析一批逐笔。
 * @param body - 响应体。
 * @param symbol - 腾讯 symbol；只用于报错信息。
 * @returns 这一批；当日还没有成交时 `ticks` 为空。
 */
export function parseTickBatch(body: unknown, symbol: string): TencentTickBatch {
  const root = body as { code?: unknown; data?: { data?: unknown; date?: unknown } } | null;
  if (root === null || typeof root !== 'object') {
    throw new Error(`腾讯逐笔 ${symbol} 的响应不是对象：${String(body).slice(0, 80)}`);
  }
  if (root.code !== 0) {
    throw new Error(`腾讯逐笔 ${symbol} 返回 code=${String(root.code)}`);
  }
  const data = root.data;
  if (data === null || typeof data !== 'object') {
    throw new Error(`腾讯逐笔 ${symbol} 的响应没有 data`);
  }
  const day = dayOf(data.date);
  if (day === undefined) {
    throw new Error(`腾讯逐笔 ${symbol} 的交易日认不出：${String(data.date)}`);
  }
  const list = data.data;
  if (list === null || list === undefined) return { day, ticks: [] };
  if (!Array.isArray(list)) {
    throw new Error(`腾讯逐笔 ${symbol} 的 data.data 不是数组`);
  }
  const ticks: TencentTick[] = [];
  for (const item of list) {
    if (typeof item !== 'string') throw new Error(`腾讯逐笔 ${symbol} 的条目不是字符串`);
    const parts = item.split('/');
    if (parts.length !== 7) throw new Error(`腾讯逐笔 ${symbol} 的记录字段不是 7 段：${item}`);
    const [rawSeq = '', clock = '', rawPrice = '', rawChange = '', rawVolume = '', rawAmount = '', side = ''] = parts;
    const seq = Number(rawSeq);
    if (!Number.isInteger(seq) || seq < 0) throw new Error(`腾讯逐笔 ${symbol} 的序号认不出：${item}`);
    if (!/^\d\d:\d\d:\d\d$/.test(clock)) throw new Error(`腾讯逐笔 ${symbol} 的时刻认不出：${item}`);
    if (side !== 'B' && side !== 'S' && side !== 'M') throw new Error(`腾讯逐笔 ${symbol} 的方向认不出：${item}`);
    ticks.push({
      seq,
      clock,
      price: numberOf(rawPrice),
      change: numberOf(rawChange),
      volume: numberOf(rawVolume),
      amount: numberOf(rawAmount),
      ...(side === 'B' ? { side: 'buy' as const } : side === 'S' ? { side: 'sell' as const } : {}),
    });
  }
  // 上游按序号从大到小给，这里翻成升序。
  ticks.reverse();
  for (let index = 1; index < ticks.length; index += 1) {
    const previous = ticks[index - 1];
    const current = ticks[index];
    if (previous !== undefined && current !== undefined && current.clock < previous.clock) {
      throw new Error(`腾讯逐笔 ${symbol} 同一批里时间倒退：${previous.clock} → ${current.clock}`);
    }
  }
  return { day, ticks };
}

async function readBatch(
  ports: DetailPorts,
  symbol: string,
  cursor?: number,
): Promise<TencentTickBatch | undefined> {
  const query = cursor === undefined
    ? `code=${symbol}&limit=${TICK_BATCH}&direction=1`
    : `code=${symbol}&limit=${TICK_BATCH}&direction=1&id=${cursor}`;
  const response = await ports.fetchJson(`${TICK_URL}?${query}`, { headers: { 'user-agent': UA } });
  if (response.status === 429) throw new Error('腾讯逐笔被限速');
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`腾讯逐笔返回 HTTP ${response.status}`);
  }
  return parseTickBatch(response.body, symbol);
}

/** 生产用的逐笔读取面。 */
export const tencentTickReader: TencentTickReader = {
  readLatest: (ports, symbol) => readBatch(ports, symbol),
  readBefore: (ports, symbol, cursor) => readBatch(ports, symbol, cursor),
};
