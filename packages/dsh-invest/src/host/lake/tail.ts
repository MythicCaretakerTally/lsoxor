// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 热尾：一行一根的 JSONL，只追加。
 *
 * 三条硬约束：
 * 1. **追加前截断半行** —— 崩溃留下的无换行尾行不清掉，下一次 append 会把它和新行
 *    粘成一条坏 JSON，新写的那根 bar 就静默消失了。
 * 2. **坏行只丢自己** —— `barFromJson` 失败不抛。
 * 3. **写入 = 整批一次 write + fsync**；空批不建文件。
 *
 * @module dsh-invest/host/lake/tail
 */

import { open, readFile, rename, stat, writeFile } from 'node:fs/promises';
import type { Bar } from '../../shared/market/series.ts';
import { segmentsOf } from './segments.ts';
import { barFromJson, type SeriesTailIndex } from './types.ts';

/** 追加一批 bar（先截断半行）。 */
export async function appendTail(path: string, bars: readonly Bar[]): Promise<void> {
  if (bars.length === 0) return;
  await truncateTornLine(path);
  const text = bars.map((value) => `${JSON.stringify(value)}\n`).join('');
  const handle = await open(path, 'a');
  try {
    const { bytesWritten } = await handle.write(text);
    if (bytesWritten !== Buffer.byteLength(text)) {
      throw new Error(`lake: tail 短写（写入 ${bytesWritten}/${Buffer.byteLength(text)} 字节）`);
    }
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** 读全部可解析的 bar，按 `eventTime` 去重升序（同值后写优先）。 */
export async function readTail(path: string): Promise<Bar[]> {
  const raw = await readFile(path, 'utf8').catch(() => undefined);
  if (raw === undefined || raw === '') return [];
  const lines = raw.split('\n');
  if (!raw.endsWith('\n')) lines.pop();
  const byTime = new Map<number, Bar>();
  for (const line of lines) {
    if (line.trim() === '') continue;
    const value = barFromJson(line);
    if (value === undefined) continue;
    byTime.set(value.eventTime, value);
  }
  return [...byTime.values()].sort((a, b) => a.eventTime - b.eventTime);
}

/**
 * tail 的覆盖索引行。
 *
 * 空 tail（含文件不存在）写全零：`segments: []` 表示「tail 已清空」，不是「还没索引过」。
 * 零值也是 compaction 清 tail 后写的口径，两处必须一致，否则索引器会把清空后的 tail
 * 当成「与磁盘不符」反复重读。
 */
export async function tailIndexOf(path: string, tfMs: number): Promise<SeriesTailIndex> {
  const bars = await readTail(path);
  if (bars.length === 0) return { segments: [], rows: 0, bytes: 0, mtime: 0 };
  const info = await stat(path).catch(() => undefined);
  return {
    segments: segmentsOf(bars.map((value) => value.eventTime), tfMs),
    rows: bars.length,
    bytes: info?.size ?? 0,
    mtime: info?.mtimeMs ?? 0,
  };
}

/** tail 的事实：首尾、行数、字节、mtime。 */
export async function tailFacts(path: string): Promise<{ first: number; last: number; rows: number; bytes: number; mtimeMs: number } | undefined> {
  const info = await stat(path).catch(() => undefined);
  if (info === undefined) return undefined;
  const bars = await readTail(path);
  if (bars.length === 0) return { first: 0, last: 0, rows: 0, bytes: info.size, mtimeMs: info.mtimeMs };
  return {
    first: bars[0]!.eventTime,
    last: bars[bars.length - 1]!.eventTime,
    rows: bars.length,
    bytes: info.size,
    mtimeMs: info.mtimeMs,
  };
}

/** 原子清空。 */
export async function clearTail(path: string): Promise<void> {
  const tmp = `${path}.tmp`;
  await writeFile(tmp, '');
  await rename(tmp, path);
}

async function truncateTornLine(path: string): Promise<void> {
  const info = await stat(path).catch(() => undefined);
  if (info === undefined || info.size === 0) return;
  const raw = await readFile(path, 'utf8');
  if (raw.endsWith('\n')) return;
  const cut = raw.lastIndexOf('\n') + 1;
  // 不用「读全文 → O_TRUNC 重写」：那会在崩溃时丢掉整段 tail。
  const handle = await open(path, 'r+');
  try {
    await handle.truncate(cut);
    await handle.sync();
  } finally {
    await handle.close();
  }
}
