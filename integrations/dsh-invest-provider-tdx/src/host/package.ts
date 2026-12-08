// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 盘后包的读取与解析：URL、zip 字节、逐日紧凑行情。
 *
 * 所有面（dataset / catalog / history / snapshot / lake）共用这一份解析，
 * 避免同一个 zip 在不同模块里各解一次、价格口径漂移。
 *
 * @module dsh-invest-provider-tdx/host/package
 */

import type { EgressPort } from 'dsh-invest';
import {
  BJ_FIRST_DATE,
  MARKETS,
  PACKAGE_DIR,
  TDX_BASE,
  USER_AGENT,
  type DailyRow,
  type Market,
} from '../shared/datasets.ts';
import { equityKeyOf, equityOf, isEquityRow, isTradingDay, TDX_FIRST_DATE } from '../shared/venue.ts';
import { parseCodeTable, parseQuoteBlocks, rowsOf, TdxError } from './parse.ts';
import { unzip } from './unzip.ts';

/** 出站面只用到 fetchJson。 */
export type TdxPort = Pick<EgressPort, 'fetchJson'>;

/** 盘后包地址。 */
export function packageUrl(date: string): string {
  return `${TDX_BASE}${PACKAGE_DIR}/${date.replaceAll('-', '')}.zip`;
}

/** 包内文件名的时间戳（`YYMMDD`）。 */
export function stampOf(date: string): string {
  return date.replaceAll('-', '').slice(2);
}

/** 上海时区的今天。 */
export function shanghaiToday(nowMs: number): string {
  return new Date(nowMs + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * 打一次上游并解压。
 *
 * @throws TdxError 404 → `not-covered`；429 → `rate-limited`；其余 → `upstream-error`。
 */
export async function readPackage(port: TdxPort, date: string): Promise<Map<string, Uint8Array>> {
  let response: Awaited<ReturnType<EgressPort['fetchJson']>>;
  try {
    response = await port.fetchJson(packageUrl(date), {
      binary: true,
      headers: { 'user-agent': USER_AGENT, accept: 'application/zip' },
    });
  } catch (error) {
    throw new TdxError(
      'upstream-error',
      `通达信 ${date} 盘后包请求失败：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (response.status === 404) {
    throw new TdxError('not-covered', `通达信 ${date} 没有盘后包（非交易日，或尚未发布）。`);
  }
  if (response.status === 429) {
    throw new TdxError('rate-limited', '通达信盘后包被限流（HTTP 429），请稍后再读。');
  }
  if (response.status < 200 || response.status >= 300) {
    throw new TdxError('upstream-error', `通达信盘后包返回 HTTP ${response.status}。`);
  }
  if (response.bytes === undefined || response.bytes.byteLength === 0) {
    throw new TdxError('upstream-error', '通达信盘后包没有返回 zip 字节。');
  }
  return unzip(response.bytes);
}

/** 包内必须存在的文件。 */
function fileOf(files: ReadonlyMap<string, Uint8Array>, name: string): Uint8Array {
  const found = files.get(name);
  if (found === undefined) throw new TdxError('upstream-error', `通达信盘后包里没有 ${name}。`);
  return found;
}

/** 解压后的包 → 指定市场的行（缺省三个市场；含未过滤的 ETF/指数/债券）。 */
export function packageRows(
  files: ReadonlyMap<string, Uint8Array>,
  date: string,
  only?: readonly Market[],
): DailyRow[] {
  const hasBj = date >= BJ_FIRST_DATE;
  const markets: readonly Market[] = only ?? (hasBj ? MARKETS : ['sh', 'sz']);
  const ymd = stampOf(date);
  const rows: DailyRow[] = [];
  for (const market of markets) {
    const codes = parseCodeTable(fileOf(files, `${market}${ymd}.cod`), market);
    const blocks = parseQuoteBlocks(fileOf(files, `${market}${ymd}.md1`), market);
    rows.push(...rowsOf(market, codes, blocks));
  }
  return rows;
}

/** 逐日紧凑行情：只存 A 股股票，按代码升序。 */
export interface TdxDay {
  readonly date: string;
  /** 6 位代码的数值形式；与 {@link TdxDay.open} 等数组同下标。 */
  readonly codes: Uint32Array;
  readonly open: Float32Array;
  readonly high: Float32Array;
  readonly low: Float32Array;
  readonly close: Float32Array;
  /** 成交量（股）。 */
  readonly volume: Float64Array;
}

/** 行 → 紧凑日行情；非股票（ETF/指数/债券/自编板块）丢掉。 */
export function compactDay(rows: readonly DailyRow[], date: string): TdxDay {
  const picked = rows
    .filter((row) => isEquityRow(row))
    .sort((left, right) => equityKeyOf(equityOf(left.code)!) - equityKeyOf(equityOf(right.code)!));
  const count = picked.length;
  const codes = new Uint32Array(count);
  const open = new Float32Array(count);
  const high = new Float32Array(count);
  const low = new Float32Array(count);
  const close = new Float32Array(count);
  const volume = new Float64Array(count);
  for (const [index, row] of picked.entries()) {
    codes[index] = equityKeyOf(equityOf(row.code)!);
    open[index] = row.open;
    high[index] = row.high;
    low[index] = row.low;
    close[index] = row.close;
    volume[index] = row.volume;
  }
  return { date, codes, open, high, low, close, volume };
}

/** 紧凑行情里找一只股票；没有返回 undefined。 */
export function barOf(day: TdxDay, code: string): {
  readonly open: number; readonly high: number; readonly low: number;
  readonly close: number; readonly volume: number;
} | undefined {
  const ref = equityOf(code);
  if (ref === undefined) return undefined;
  const target = equityKeyOf(ref);
  let low = 0;
  let high = day.codes.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const value = day.codes[middle]!;
    if (value === target) {
      return {
        open: day.open[middle]!,
        high: day.high[middle]!,
        low: day.low[middle]!,
        close: day.close[middle]!,
        volume: day.volume[middle]!,
      };
    }
    if (value < target) low = middle + 1;
    else high = middle - 1;
  }
  return undefined;
}

/**
 * 最近一个已发布的盘后包（北京时间今天往前找）。
 *
 * 404 是「非交易日/未发布」，继续往前；其它错误照抛。
 */
export async function latestPackage(
  port: TdxPort,
  nowMs: number,
): Promise<{ readonly date: string; readonly files: Map<string, Uint8Array> }> {
  const today = shanghaiToday(nowMs);
  for (let offset = 0; offset < 14; offset += 1) {
    const date = new Date(Date.parse(`${today}T00:00:00Z`) - offset * 86_400_000).toISOString().slice(0, 10);
    if (date < TDX_FIRST_DATE || !isTradingDay(date)) continue;
    try {
      return { date, files: await readPackage(port, date) };
    } catch (error) {
      if (error instanceof TdxError && error.code === 'not-covered') continue;
      throw error;
    }
  }
  throw new TdxError('not-covered', `通达信最近 14 天没有可用的盘后包（${today} 起往前找）。`);
}
