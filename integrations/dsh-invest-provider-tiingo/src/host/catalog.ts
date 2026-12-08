// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Tiingo 全量美股目录：公开的 `supported_tickers.zip`。
 *
 * 官方清单是 ZIP + CSV，没有名称列；目录行用 ticker 当展示名，搜索仍按代码命中。
 * 不需要 Key，但走 `EgressPort.fetchJson({ binary: true })` 的同一条出站围栏。
 */

import { inflateRawSync } from 'node:zlib';
import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';

const LIST_URL = 'https://apimedia.tiingo.com/docs/tiingo/daily/supported_tickers.zip';
const ENTRY = 'supported_tickers.csv';
const SYMBOL = /^[A-Z][A-Z0-9.-]{0,9}$/;

/** 从 ZIP 里取一个条目；只支持 stored / deflate 两种压缩方式。 */
export function unzipEntry(bytes: Uint8Array, name: string): Uint8Array | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 65_557); at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) { eocd = at; break; }
  }
  if (eocd < 0) throw new Error('Tiingo 清单不是合法 ZIP（缺 EOCD）');
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('Tiingo 清单 ZIP 中央目录损坏');
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const localOffset = view.getUint32(at + 42, true);
    const entry = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    if (entry === name) {
      if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error('Tiingo 清单 ZIP 本地头损坏');
      const localName = view.getUint16(localOffset + 26, true);
      const localExtra = view.getUint16(localOffset + 28, true);
      const start = localOffset + 30 + localName + localExtra;
      const raw = bytes.subarray(start, start + compressed);
      if (method === 0) return raw;
      if (method === 8) return new Uint8Array(inflateRawSync(raw));
      throw new Error(`Tiingo 清单 ZIP 压缩方式 ${method} 不支持`);
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return undefined;
}

/** CSV → 股票代码；坏行丢掉。 */
export function tickersOfCsv(csv: string): readonly string[] {
  const lines = csv.split(/\r?\n/);
  const header = lines.shift()?.split(',') ?? [];
  const tickerAt = header.indexOf('ticker');
  const typeAt = header.indexOf('assetType');
  if (tickerAt < 0 || typeAt < 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    if (line.trim() === '') continue;
    const cells = line.split(',');
    if (cells[typeAt] !== 'Stock') continue;
    const ticker = (cells[tickerAt] ?? '').trim().toUpperCase();
    if (!SYMBOL.test(ticker) || seen.has(ticker)) continue;
    seen.add(ticker);
    out.push(ticker);
  }
  return out;
}

/**
 * 读全量代码。
 * @param http - 出站面（binary）。
 * @returns 股票代码。
 */
export async function fetchTickers(
  http: (url: string, init: { binary: true }) => Promise<{ status: number; body: unknown; bytes?: Uint8Array }>,
  options: { readonly url?: string } = {},
): Promise<readonly string[]> {
  const response = await http(options.url ?? LIST_URL, { binary: true });
  if (response.status < 200 || response.status >= 300) throw new Error(`Tiingo 清单返回 HTTP ${response.status}`);
  if (response.bytes === undefined) throw new Error('Tiingo 清单没有返回字节');
  const entry = unzipEntry(response.bytes, ENTRY);
  if (entry === undefined) throw new Error(`Tiingo 清单里没有 ${ENTRY}`);
  return tickersOfCsv(new TextDecoder().decode(entry));
}

/**
 * 目录切面。
 * @param options - 测试地址。
 * @returns 全量美股目录。
 */
export function tiingoCatalogFacet(options: { readonly url?: string } = {}): CatalogFacet {
  return {
    caps: { names: true },
    async list(_market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]> {
      const rows = await fetchTickers(
        (url, init) => port.fetchJson(url, init),
        options.url === undefined ? {} : { url: options.url },
      );
      return rows.map((ticker) => ({ ticker, description: ticker, type: 'stock' }));
    },
  };
}
