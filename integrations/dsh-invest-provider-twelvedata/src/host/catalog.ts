/**
 * Twelve Data 全量美股目录：`/stocks`（按国家 + 普通股过滤）。
 *
 * 文档允许一次返回全部，但服务端可能按页截断；这里按 `count` 逐页补齐，
 * 上限 50 页，避免 `count` 说谎时死循环。
 */

import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';
import type { TwelveAuth } from './auth.ts';
import { BASE } from '../shared/descriptor.ts';

const PAGE_SIZE = 5000;
const MAX_PAGES = 50;
const SYMBOL = /^[A-Z][A-Z0-9.-]{0,9}$/;

export function stocksUrl(input: { readonly apiKey: string; readonly page?: number; readonly base?: string }): string {
  const params = new URLSearchParams({
    country: 'United States',
    type: 'Common Stock',
    outputsize: String(PAGE_SIZE),
    apikey: input.apiKey,
  });
  if (input.page !== undefined && input.page > 1) params.set('page', String(input.page));
  return `${input.base ?? BASE}/stocks?${params.toString()}`;
}

interface TwelveStock {
  readonly symbol: string;
  readonly name: string;
}

function stocksOf(body: unknown): { readonly rows: readonly TwelveStock[]; readonly count?: number } {
  if (typeof body !== 'object' || body === null) throw new Error('Twelve Data stocks 响应不是对象');
  const record = body as Record<string, unknown>;
  if (record['status'] !== 'ok') {
    const message = typeof record['message'] === 'string' ? record['message'] : '未知错误';
    throw new Error(`Twelve Data stocks 失败：${message}`);
  }
  const data = record['data'];
  if (!Array.isArray(data)) return { rows: [] };
  const rows: TwelveStock[] = [];
  for (const value of data) {
    if (typeof value !== 'object' || value === null) continue;
    const row = value as Record<string, unknown>;
    const symbol = typeof row['symbol'] === 'string' ? row['symbol'].trim().toUpperCase() : '';
    if (!SYMBOL.test(symbol)) continue;
    const name = typeof row['name'] === 'string' && row['name'].trim() !== '' ? row['name'].trim() : symbol;
    rows.push({ symbol, name });
  }
  const count = typeof record['count'] === 'number' && Number.isFinite(record['count']) ? record['count'] : undefined;
  return { rows, ...(count === undefined ? {} : { count }) };
}

/**
 * 读全量普通股。
 * @param http - 出站面。
 * @param auth - Key 解析。
 * @param options - 测试 base。
 * @returns 代码与名称（去重）。
 */
export async function fetchStocks(
  http: (url: string) => Promise<{ status: number; body: unknown }>,
  auth: TwelveAuth,
  options: { readonly base?: string } = {},
): Promise<readonly TwelveStock[]> {
  const apiKey = await auth.resolve(undefined);
  if (apiKey === undefined) throw new Error('缺少 TWELVEDATA_API_KEY：在启动环境或凭据里配置');
  const seen = new Set<string>();
  const out: TwelveStock[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const response = await http(stocksUrl({
      apiKey,
      page,
      ...(options.base === undefined ? {} : { base: options.base }),
    }));
    if (response.status < 200 || response.status >= 300) throw new Error(`Twelve Data stocks 返回 HTTP ${response.status}`);
    const parsed = stocksOf(response.body);
    const before = out.length;
    for (const row of parsed.rows) {
      if (seen.has(row.symbol)) continue;
      seen.add(row.symbol);
      out.push(row);
    }
    if (parsed.rows.length === 0) break;
    if (out.length === before) break;
    if (parsed.count !== undefined && out.length >= parsed.count) break;
    if (parsed.rows.length < PAGE_SIZE && parsed.count === undefined) break;
  }
  return out;
}

/**
 * 目录切面。
 * @param options - 鉴权与测试 base。
 * @returns 走 `/stocks` 的目录。
 */
export function twelveCatalogFacet(options: {
  readonly auth: TwelveAuth;
  readonly base?: string;
}): CatalogFacet {
  return {
    caps: { names: true },
    async list(_market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]> {
      const rows = await fetchStocks((url) => port.fetchJson(url), options.auth, {
        ...(options.base === undefined ? {} : { base: options.base }),
      });
      return rows.map((row) => ({ ticker: row.symbol, description: row.name, type: 'stock' }));
    },
  };
}
