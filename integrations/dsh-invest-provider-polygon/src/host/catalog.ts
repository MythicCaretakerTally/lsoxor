// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Polygon 全量美股目录：`/v3/reference/tickers` 游标分页。
 *
 * 免费档 5 次/分钟装不下全量（约 12 页），令牌闸会如实报限速；付费 Key 才能读完。
 */

import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';
import type { PolygonAuth } from './auth.ts';
import type { TokenGate } from './gate.ts';
import { BASE } from '../shared/descriptor.ts';

const PAGE_LIMIT = 1000;
const MAX_PAGES = 100;
/** 只留股票类；ETF/基金/权证不进股票 venue 的目录。 */
const STOCK_TYPES = new Set(['CS', 'ADRC', 'ADRP', 'ETR']);

export function referenceUrl(input: { readonly apiKey: string; readonly base?: string; readonly cursor?: string }): string {
  const url = new URL(`${input.base ?? BASE}/v3/reference/tickers`);
  if (input.cursor !== undefined) {
    url.search = new URL(input.cursor).search;
  }
  url.searchParams.set('market', 'stocks');
  url.searchParams.set('active', 'true');
  url.searchParams.set('limit', String(PAGE_LIMIT));
  url.searchParams.set('apiKey', input.apiKey);
  return url.toString();
}

interface PolygonTicker {
  readonly ticker: string;
  readonly name: string;
  /** 总市值（USD）；参考数据里可能缺席。 */
  readonly marketCap?: number;
}

function tickersOf(body: unknown): readonly PolygonTicker[] {
  if (typeof body !== 'object' || body === null) throw new Error('Polygon 参考数据不是对象');
  const rows = (body as Record<string, unknown>)['results'];
  if (!Array.isArray(rows)) return [];
  const out: PolygonTicker[] = [];
  for (const value of rows) {
    if (typeof value !== 'object' || value === null) continue;
    const row = value as Record<string, unknown>;
    const ticker = typeof row['ticker'] === 'string' ? row['ticker'].trim().toUpperCase() : '';
    if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(ticker)) continue;
    const type = typeof row['type'] === 'string' ? row['type'] : '';
    if (type !== '' && !STOCK_TYPES.has(type)) continue;
    const name = typeof row['name'] === 'string' && row['name'].trim() !== '' ? row['name'].trim() : ticker;
    const marketCap = typeof row['market_cap'] === 'number' && Number.isFinite(row['market_cap'])
      ? row['market_cap']
      : undefined;
    out.push({ ticker, name, ...(marketCap === undefined ? {} : { marketCap }) });
  }
  return out;
}

/**
 * 读完参考数据。
 * @param http - 出站面。
 * @param auth - Key 解析。
 * @param options - 令牌闸与测试 base。
 * @returns 去重后的代码/名称。
 */
export async function fetchReferenceTickers(
  http: (url: string) => Promise<{ status: number; body: unknown }>,
  auth: PolygonAuth,
  options: { readonly gate?: TokenGate; readonly base?: string } = {},
): Promise<readonly PolygonTicker[]> {
  const apiKey = await auth.resolve(undefined);
  if (apiKey === undefined) throw new Error('缺少 POLYGON_API_KEY：在启动环境或凭据里配置');
  const seen = new Set<string>();
  const out: PolygonTicker[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    await options.gate?.take();
    const response = await http(referenceUrl({
      apiKey,
      ...(options.base === undefined ? {} : { base: options.base }),
      ...(cursor === undefined ? {} : { cursor }),
    }));
    if (response.status < 200 || response.status >= 300) throw new Error(`Polygon 参考数据返回 HTTP ${response.status}`);
    for (const row of tickersOf(response.body)) {
      if (seen.has(row.ticker)) continue;
      seen.add(row.ticker);
      out.push(row);
    }
    const next = (response.body as Record<string, unknown>)['next_url'];
    if (typeof next !== 'string' || next === '') break;
    cursor = next;
  }
  return out;
}

/**
 * 目录切面。
 * @param options - 鉴权、令牌闸与测试 base。
 * @returns 走参考数据的目录。
 */
export function polygonCatalogFacet(options: {
  readonly auth: PolygonAuth;
  readonly gate?: TokenGate;
  readonly base?: string;
}): CatalogFacet {
  return {
    caps: { names: true },
    async list(_market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]> {
      const rows = await fetchReferenceTickers((url) => port.fetchJson(url), options.auth, {
        ...(options.gate === undefined ? {} : { gate: options.gate }),
        ...(options.base === undefined ? {} : { base: options.base }),
      });
      return rows.map((row) => ({
        ticker: row.ticker,
        description: row.name,
        type: 'stock',
        ...(row.marketCap === undefined ? {} : { marketCap: row.marketCap }),
      }));
    },
  };
}
