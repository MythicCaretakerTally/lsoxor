// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * Binance Public Data 归档（data.binance.vision）的 K 线读取。
 *
 * 归档是官方按市场/周期/月发布的 ZIP+CSV，CDN 直下、无鉴权无限流；同一份 12 列
 * 与 REST klines 完全一致。下载链路把「已完成的整月」交给归档、当月留给 REST，
 * 避免为了一条全史任务逐窗口打 API。
 *
 * @module dsh-invest-provider-binance/host/binance-archive
 */

import { inflateRawSync } from 'node:zlib';
import type { Bar, FetchJson } from 'dsh-invest';
import { toBar, type DerivativeMarket } from './binance-usdm.ts';
import { LINEAR_MARKET } from '../shared/market.ts';
import { timeframeMs, type Timeframe } from './lake-types.ts';

const ARCHIVE_BASE = 'https://data.binance.vision';
const MONTHS_PER_ROUND = 8;

export type ArchiveMarket = 'spot' | 'um' | 'cm';

const FOLDER: Record<ArchiveMarket, string> = {
  spot: 'spot',
  um: 'futures/um',
  cm: 'futures/cm',
};

/** 月度 K 线 ZIP 的 URL。 */
export function archiveKlinesUrl(market: ArchiveMarket, symbol: string, tf: Timeframe, month: string): string {
  return `${ARCHIVE_BASE}/data/${FOLDER[market]}/monthly/klines/${symbol}/${tf}/${symbol}-${tf}-${month}.zip`;
}

/** 毫秒 → UTC 月份（`YYYY-MM`）。 */
export function utcMonthOf(ms: number): string {
  const date = new Date(ms);
  return `${String(date.getUTCFullYear())}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** 毫秒所在 UTC 月的起点。 */
export function utcMonthStart(ms: number): number {
  const date = new Date(ms);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

/** `from` 到 `to` 跨过的 UTC 月份（含两端）。 */
export function monthsBetween(from: number, to: number): string[] {
  const end = utcMonthOf(to);
  const out: string[] = [];
  const cursor = new Date(utcMonthStart(from));
  for (;;) {
    const month = `${String(cursor.getUTCFullYear())}-${String(cursor.getUTCMonth() + 1).padStart(2, '0')}`;
    out.push(month);
    if (month === end) break;
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return out;
}

/**
 * 解一个只有一个文件的 ZIP，返回原始字节。
 *
 * 从中央目录拿压缩大小/方法，再从本地头定位数据；本地头的大小字段在带 data
 * descriptor 的文件里是 0，不能依赖它。
 */
export function unzipSingle(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const signature = 0x06054b50;
  let eocd = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65_557); at -= 1) {
    if (view.getUint32(at, true) === signature) { eocd = at; break; }
  }
  if (eocd < 0) throw new Error('binance-archive: ZIP 没有 EOCD');
  const central = view.getUint32(eocd + 16, true);
  if (view.getUint32(central, true) !== 0x02014b50) throw new Error('binance-archive: 中央目录签名不对');
  const method = view.getUint16(central + 10, true);
  const compressed = view.getUint32(central + 20, true);
  const nameLength = view.getUint16(central + 28, true);
  const extraLength = view.getUint16(central + 30, true);
  const commentLength = view.getUint16(central + 32, true);
  const local = view.getUint32(central + 42, true);
  if (view.getUint32(local, true) !== 0x04034b50) throw new Error('binance-archive: 本地头签名不对');
  const localName = view.getUint16(local + 26, true);
  const localExtra = view.getUint16(local + 28, true);
  const start = local + 30 + localName + localExtra;
  const data = bytes.subarray(start, start + compressed);
  if (method === 0) return data;
  if (method !== 8) throw new Error(`binance-archive: 不支持的压缩方法 ${String(method)}`);
  void nameLength; void extraLength; void commentLength;
  return new Uint8Array(inflateRawSync(data));
}

/**
 * 归档 CSV → `Bar[]`；表头/空行/坏行跳过。
 *
 * 2025 年后的归档把 `open_time` 换成了微秒（秒级到毫秒再到微秒，随年份变），
 * 不归一化会让 2026 的月份全部落到窗口之外、被当成空窗口。
 */
export function parseKlinesCsv(text: string, marketType: DerivativeMarket = LINEAR_MARKET): Bar[] {
  const bars: Bar[] = [];
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '') continue;
    const cells = trimmed.split(',');
    if (cells.length !== 12) continue;
    const eventTime = Number(cells[0]);
    if (Number.isFinite(eventTime) && eventTime >= 1e14) cells[0] = String(Math.floor(eventTime / 1_000));
    const value = toBar(cells, marketType);
    if (value !== undefined) bars.push(value);
  }
  return bars;
}

/** 读一个窗口的归档 K 线；按 UTC 月切 ZIP，8 个月并发，404 的月份跳过。 */
export async function fetchArchiveKlines(
  http: FetchJson,
  options: {
    readonly market: ArchiveMarket;
    readonly symbol: string;
    readonly tf: Timeframe;
    readonly from: number;
    readonly to: number;
    readonly clock: number;
    readonly marketType?: DerivativeMarket;
  },
): Promise<Bar[]> {
  const months = monthsBetween(options.from, options.to);
  const tfMs = timeframeMs(options.tf);
  const rows: Bar[] = [];
  for (let at = 0; at < months.length; at += MONTHS_PER_ROUND) {
    const round = months.slice(at, at + MONTHS_PER_ROUND);
    const pages = await Promise.all(round.map(async (month): Promise<Bar[]> => {
      const response = await http(archiveKlinesUrl(options.market, options.symbol, options.tf, month), { binary: true });
      if (response.status === 404) return [];
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`binance-archive: ${month} 返回 HTTP ${String(response.status)}`);
      }
      if (response.bytes === undefined) throw new Error('binance-archive: 响应没有原始字节');
      return parseKlinesCsv(new TextDecoder().decode(unzipSingle(response.bytes)), options.marketType);
    }));
    for (const page of pages) rows.push(...page);
  }
  return rows
    .filter((bar) => bar.eventTime >= options.from && bar.eventTime <= options.to && bar.eventTime + tfMs <= options.clock)
    .sort((left, right) => left.eventTime - right.eventTime);
}
