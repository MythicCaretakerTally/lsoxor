/**
 * 逐日盘后包的本地缓存：内存 LRU + 磁盘紧凑文件。
 *
 * 一个包约 2.7 MB，解出来 35 MB；全市场四年的包合计约 3 GB。目录、历史、快照、
 * 湖四个面共用这一份缓存，同一天最多下载一次，重启后磁盘命中不再打上游。
 *
 * @module dsh-invest-provider-tdx/host/days
 */

import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { DailyRow } from '../shared/datasets.ts';
import { TDX_FIRST_DATE } from '../shared/venue.ts';
import {
  compactDay,
  latestPackage,
  packageRows,
  readPackage,
  shanghaiToday as todayOf,
  type TdxDay,
  type TdxPort,
} from './package.ts';
import { TdxError } from './parse.ts';

const MAGIC = 'TDXD1';
const HEADER_BYTES = 16;

/** 紧凑日行情的二进制布局（小端）。 */
export function encodeDay(day: TdxDay): Uint8Array {
  const count = day.codes.length;
  const bytes = new Uint8Array(HEADER_BYTES + count * 32);
  const view = new DataView(bytes.buffer);
  for (const [index, char] of [...MAGIC].entries()) bytes[index] = char.charCodeAt(0);
  view.setUint32(5, count, true);
  view.setUint32(9, Number(day.date.replaceAll('-', '')), true);
  let at = HEADER_BYTES;
  for (let index = 0; index < count; index += 1) {
    view.setUint32(at, day.codes[index]!, true); at += 4;
  }
  for (const array of [day.open, day.high, day.low, day.close]) {
    for (let index = 0; index < count; index += 1) {
      view.setFloat32(at, array[index]!, true); at += 4;
    }
  }
  for (let index = 0; index < count; index += 1) {
    view.setFloat64(at, day.volume[index]!, true); at += 8;
  }
  return bytes;
}

/** 解码；布局不对返回 undefined（坏文件按没缓存处理）。 */
export function decodeDay(bytes: Uint8Array, date: string): TdxDay | undefined {
  if (bytes.byteLength < HEADER_BYTES) return undefined;
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== MAGIC) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(5, true);
  const stamp = view.getUint32(9, true);
  if (stamp !== Number(date.replaceAll('-', ''))) return undefined;
  if (bytes.byteLength !== HEADER_BYTES + count * 32) return undefined;
  const codes = new Uint32Array(count);
  const open = new Float32Array(count);
  const high = new Float32Array(count);
  const low = new Float32Array(count);
  const close = new Float32Array(count);
  const volume = new Float64Array(count);
  let at = HEADER_BYTES;
  for (let index = 0; index < count; index += 1) { codes[index] = view.getUint32(at, true); at += 4; }
  for (const array of [open, high, low, close]) {
    for (let index = 0; index < count; index += 1) {
      array[index] = view.getFloat32(at, true); at += 4;
    }
  }
  for (let index = 0; index < count; index += 1) { volume[index] = view.getFloat64(at, true); at += 8; }
  return { date, codes, open, high, low, close, volume };
}

export interface TdxDaysOptions {
  /** 宿主 home；缓存落在 `<home>/invest/cache/tdx-daily`。缺省只留内存。 */
  readonly homeDir?: string;
  readonly now?: () => number;
  /** 测试注入出站；缺省用调用方传入的 port。 */
  readonly fetch?: TdxPort['fetchJson'];
  readonly cacheDir?: string;
  /** 内存里最多留几个交易日（磁盘才是长期缓存）。 */
  readonly memoryDays?: number;
}

/** 一个交易日的缓存条目。 */
type DayEntry = Promise<TdxDay | undefined>;

/** 逐日缓存。 */
export class TdxDays {
  private readonly memory = new Map<string, DayEntry>();
  private readonly memoryDays: number;
  private readonly cacheDir?: string;
  private readonly now: () => number;
  private readonly fetch?: TdxPort['fetchJson'];
  private latest?: { readonly date: string; readonly at: string; readonly rows: readonly DailyRow[] };

  constructor(options: TdxDaysOptions) {
    this.now = options.now ?? (() => Date.now());
    this.fetch = options.fetch;
    this.memoryDays = options.memoryDays ?? 480;
    this.cacheDir = options.cacheDir ?? (options.homeDir === undefined
      ? undefined
      : join(options.homeDir, 'invest', 'cache', 'tdx-daily'));
  }

  /** 出站面优先用注入的，其次调用方传的。 */
  private portOf(port: TdxPort): TdxPort {
    const fetch = this.fetch;
    return fetch === undefined ? port : { fetchJson: fetch };
  }

  /** 该日期是否已经在内存或磁盘里（不需要再打上游）。 */
  cached(date: string): boolean {
    if (this.memory.has(date)) return true;
    const path = this.pathOf(date);
    return path !== undefined && existsSync(path);
  }

  /** 一天的紧凑行情；404（非交易日/未发布）返回 undefined。 */
  async day(port: TdxPort, date: string): Promise<TdxDay | undefined> {
    if (date < TDX_FIRST_DATE) return undefined;
    const running = this.memory.get(date);
    if (running !== undefined) return await running;
    const pending = this.load(port, date).catch((error: unknown) => {
      // 失败不占缓存：下一次请求重新试，而不是永远抛同一个错误。
      this.memory.delete(date);
      throw error;
    });
    this.memory.set(date, pending);
    this.trim();
    return await pending;
  }

  /** 最近一个已发布包的完整行（目录/快照用；同一上海日内只处理一次）。 */
  async latestRows(port: TdxPort): Promise<{ readonly date: string; readonly rows: readonly DailyRow[] }> {
    const today = todayOf(this.now());
    if (this.latest !== undefined && this.latest.at === today) return this.latest;
    const { date, files } = await latestPackage(this.portOf(port), this.now());
    const rows = packageRows(files, date);
    this.latest = { date, at: today, rows };
    return this.latest;
  }

  private pathOf(date: string): string | undefined {
    return this.cacheDir === undefined ? undefined : join(this.cacheDir, `${date.replaceAll('-', '')}.bin`);
  }

  private async load(port: TdxPort, date: string): Promise<TdxDay | undefined> {
    const path = this.pathOf(date);
    const stored = path === undefined ? undefined : await readFile(path).catch(() => undefined);
    if (path !== undefined && stored !== undefined) {
      const day = decodeDay(stored, date);
      if (day !== undefined) return day;
      await rm(path, { force: true }).catch(() => undefined);
    }
    let files: Map<string, Uint8Array>;
    try {
      files = await readPackage(this.portOf(port), date);
    } catch (error) {
      if (error instanceof TdxError && error.code === 'not-covered') return undefined;
      throw error;
    }
    const day = compactDay(packageRows(files, date), date);
    if (path !== undefined) {
      await mkdir(dirname(path), { recursive: true });
      const temp = `${path}.${process.pid}.tmp`;
      await writeFile(temp, encodeDay(day)).catch(() => undefined);
      await rename(temp, path).catch(() => undefined);
    }
    return day;
  }

  private trim(): void {
    while (this.memory.size > this.memoryDays) {
      const oldest = this.memory.keys().next().value;
      if (oldest === undefined) return;
      this.memory.delete(oldest);
    }
  }
}

/** 并发上限；盘后包是静态文件，4 路足够且不会把上游打满。 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await run(items[index]!);
    }
  });
  await Promise.all(workers);
  return results;
}
