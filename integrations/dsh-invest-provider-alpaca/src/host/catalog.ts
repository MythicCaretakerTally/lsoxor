// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * Alpaca 全量美股目录：`GET /v2/assets`。
 *
 * 资产列表在交易 API 上，不在行情 API；paper 与 live 的 Key 分属两个 base，
 * 所以先试 live、401/403 再试 paper。目录只留 `status=active` 的 `us_equity`。
 */

import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';
import type { AlpacaAuth } from './auth.ts';

const LIVE = 'https://api.alpaca.markets';
const PAPER = 'https://paper-api.alpaca.markets';

export function assetsUrl(base = LIVE): string {
  const params = new URLSearchParams({ status: 'active', asset_class: 'us_equity' });
  return `${base}/v2/assets?${params.toString()}`;
}

interface AlpacaAsset {
  readonly symbol: string;
  readonly name?: string;
  readonly class?: string;
  readonly status?: string;
}

/** 一页就是全部；坏行丢掉，不带走整份目录。 */
export function assetsOf(body: unknown): readonly AlpacaAsset[] {
  if (!Array.isArray(body)) throw new Error('Alpaca assets 响应不是数组');
  const out: AlpacaAsset[] = [];
  for (const value of body) {
    if (typeof value !== 'object' || value === null) continue;
    const row = value as Record<string, unknown>;
    const symbol = typeof row['symbol'] === 'string' ? row['symbol'].trim().toUpperCase() : '';
    if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol)) continue;
    if (row['class'] !== 'us_equity' || row['status'] !== 'active') continue;
    const name = typeof row['name'] === 'string' && row['name'].trim() !== '' ? row['name'].trim() : symbol;
    out.push({ symbol, name });
  }
  return out;
}

/**
 * 读全量资产。
 * @param http - 出站面。
 * @param auth - 双 header 鉴权。
 * @param options - 测试注入的 base 列表。
 * @returns 代码与名称（去重）。
 */
export async function fetchAssets(
  http: (url: string, init?: { headers?: Readonly<Record<string, string>> }) => Promise<{ status: number; body: unknown }>,
  auth: AlpacaAuth,
  options: { readonly bases?: readonly string[] } = {},
): Promise<readonly AlpacaAsset[]> {
  const bases = options.bases ?? [LIVE, PAPER];
  let last: string | undefined;
  for (const base of bases) {
    const headers = auth.headers(undefined, base === PAPER ? 'testnet' : 'live');
    if (!headers) continue;
    const response = await http(assetsUrl(base), { headers });
    if (response.status >= 200 && response.status < 300) {
      const seen = new Set<string>();
      const out: AlpacaAsset[] = [];
      for (const row of assetsOf(response.body)) {
        if (seen.has(row.symbol)) continue;
        seen.add(row.symbol);
        out.push(row);
      }
      return out;
    }
    last = `HTTP ${response.status}`;
    if (response.status !== 401 && response.status !== 403) break;
  }
  throw new Error(`Alpaca assets 读取失败（${last ?? '缺少 APCA_API_KEY_ID 或 APCA_PAPER_API_KEY_ID 对应的完整凭据'}）`);
}

/**
 * 目录切面。
 * @param options - 鉴权与测试 base。
 * @returns 走 `/v2/assets` 的目录。
 */
export function alpacaCatalogFacet(options: {
  readonly auth: AlpacaAuth;
  readonly bases?: readonly string[];
}): CatalogFacet {
  return {
    caps: { names: true },
    async list(_market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]> {
      const rows = await fetchAssets((url, init) => port.fetchJson(url, init), options.auth, {
        ...(options.bases === undefined ? {} : { bases: options.bases }),
      });
      return rows.map((row) => ({ ticker: row.symbol, description: row.name, type: 'stock' }));
    },
  };
}
