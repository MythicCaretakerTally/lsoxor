// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 港股 / 美股全量目录：东财 `clist` 按市场分页。
 *
 * 两条纪律与 A 股目录一致：顺序按上游分页推进；`total` 不可信时不硬撑。
 * 代码形状与 `overseas-manifest` 的 `symbols.matches` 共用同一套正则。
 */

import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';
import { CATALOG_HOSTS } from '../shared/descriptor.ts';
import { CATALOG_MAX_PAGES, CATALOG_PAGE_SIZE, catalogUrl } from './catalog.ts';
import { EASTMONEY_REFERER, UA } from './http.ts';
import { pacedFetchJson } from './pacing.ts';

export type EastmoneyOverseasMarket = 'hk' | 'us';

/** `clist` 的板块过滤器。 */
const FS: Readonly<Record<EastmoneyOverseasMarket, string>> = {
  hk: 'm:128+t:3,m:128+t:4,m:128+t:1,m:128+t:2',
  us: 'm:105,m:106,m:107',
};

/** 行上的市场号必须属于该市场。 */
const MARKET_IDS: Readonly<Record<EastmoneyOverseasMarket, ReadonlySet<number>>> = {
  hk: new Set([128]),
  us: new Set([105, 106, 107]),
};

/** 代码形状：与 venue 的 `symbols.matches` 一致。 */
const CODE: Readonly<Record<EastmoneyOverseasMarket, RegExp>> = {
  hk: /^\d{5}$/,
  us: /^[A-Za-z][A-Za-z0-9.-]{0,9}$/,
};

interface OverseasInstrument {
  readonly code: string;
  readonly name: string;
  readonly price?: number;
  readonly marketCap?: number;
  readonly floatMarketCap?: number;
  readonly turnover?: number;
  readonly volume?: number;
  readonly changePct?: number;
}

/** `clist` 的数值字段可能是数字或字符串；非有限数按缺省处理。 */
function numberOf(value: unknown): number | undefined {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number.parseFloat(value) : NaN;
  return Number.isFinite(number) ? number : undefined;
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function rowsOf(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const record = recordOf(value);
  return record === undefined ? [] : Object.values(record);
}

function checkCode(payload: Record<string, unknown>): void {
  const rc = payload['rc'];
  if (rc === undefined || rc === 0 || rc === '0') return;
  throw new Error(`东方财富列表返回 rc=${String(rc)}`);
}

function parsePage(
  market: EastmoneyOverseasMarket,
  payload: unknown,
): { readonly rows: readonly OverseasInstrument[]; readonly rawRows: number } {
  const record = recordOf(payload);
  if (record === undefined) throw new Error('东方财富列表响应不是对象。');
  checkCode(record);
  const data = recordOf(record['data']);
  if (data === undefined) throw new Error('东方财富列表没有 data。');
  const raw = rowsOf(data['diff']);
  const out: OverseasInstrument[] = [];
  for (const value of raw) {
    const row = recordOf(value);
    if (row === undefined) continue;
    const code = row['f12'];
    const marketId = row['f13'];
    const name = row['f14'];
    if (typeof code !== 'string' || !CODE[market].test(code)) continue;
    if (typeof marketId !== 'number' || !MARKET_IDS[market].has(marketId)) continue;
    const price = numberOf(row['f2']);
    const marketCap = numberOf(row['f20']);
    const floatMarketCap = numberOf(row['f21']);
    const turnover = numberOf(row['f6']);
    const volume = numberOf(row['f5']);
    const changePct = numberOf(row['f3']);
    out.push({
      code,
      name: typeof name === 'string' && name.trim() !== '' ? name.trim() : code,
      ...(price === undefined ? {} : { price }),
      ...(marketCap === undefined ? {} : { marketCap }),
      ...(floatMarketCap === undefined ? {} : { floatMarketCap }),
      ...(turnover === undefined ? {} : { turnover }),
      ...(volume === undefined ? {} : { volume }),
      ...(changePct === undefined ? {} : { changePct }),
    });
  }
  return { rows: out, rawRows: raw.length };
}

/**
 * 逐页读完一个海外市场。
 * @param market - `hk` / `us`。
 * @param http - 出站面。
 * @param options - 端点/页大小覆盖（测试用）。
 * @returns 去重后的代码与名称。
 */
export async function fetchOverseasCatalog(
  market: EastmoneyOverseasMarket,
  http: (url: string) => Promise<{ status: number; body: unknown }>,
  options: { readonly pageSize?: number; readonly maxPages?: number; readonly base?: string; readonly hosts?: readonly string[] } = {},
): Promise<readonly OverseasInstrument[]> {
  let pageSize = Math.max(1, Math.min(CATALOG_PAGE_SIZE, Math.floor(options.pageSize ?? CATALOG_PAGE_SIZE)));
  const maxPages = Math.max(1, Math.floor(options.maxPages ?? CATALOG_MAX_PAGES));
  const hosts = options.hosts ?? (options.base === undefined ? CATALOG_HOSTS : [options.base]);
  let active = 0;
  const seen = new Set<string>();
  const out: OverseasInstrument[] = [];

  for (let page = 1; page <= maxPages; page += 1) {
    let body: unknown;
    let failure: Error | undefined;
    let ok = false;
    for (let index = active; index < hosts.length; index += 1) {
      try {
        const response = await http(catalogUrl(page, pageSize, hosts[index], FS[market]));
        if (response.status < 200 || response.status >= 300) {
          failure = new Error(`东方财富列表返回 HTTP ${response.status}。`);
          continue;
        }
        body = response.body;
        active = index;
        ok = true;
        break;
      } catch (error) {
        failure = error instanceof Error ? error : new Error(String(error));
      }
    }
    if (!ok) throw new Error(`东方财富目录取不到(已试 ${hosts.length} 台主机):${failure?.message ?? '未知错误'}`);

    const parsed = parsePage(market, body);
    const before = out.length;
    for (const row of parsed.rows) {
      if (seen.has(row.code)) continue;
      seen.add(row.code);
      out.push(row);
    }
    if (parsed.rawRows === 0) break;
    if (out.length === before) break;
    if (parsed.rawRows < pageSize) pageSize = parsed.rawRows;
  }
  return out;
}

/**
 * 造一个海外全量目录切面。
 * @param market - `hk` / `us`。
 * @returns 走 `clist` 的目录切面。
 */
export function eastmoneyOverseasCatalogFacet(market: EastmoneyOverseasMarket): CatalogFacet {
  return {
    caps: { names: true },
    async list(_market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]> {
      // 全量目录要翻很多页 —— 这是本包唯一的「N 次请求」路径，必须过配额的闸，
      // 否则它会成为绕过 `pacing.ts` 的那条路（原来就是裸 `port.fetchJson`）。
      const rows = await fetchOverseasCatalog(
        market,
        (url) => pacedFetchJson(port, url, { headers: { 'user-agent': UA, referer: EASTMONEY_REFERER } }),
      );
      return rows.map((row) => ({
        ticker: row.code,
        description: row.name,
        type: 'stock',
        ...(row.price === undefined ? {} : { price: row.price }),
        ...(row.marketCap === undefined ? {} : { marketCap: row.marketCap }),
        ...(row.floatMarketCap === undefined ? {} : { floatMarketCap: row.floatMarketCap }),
        ...(row.turnover === undefined ? {} : { turnover: row.turnover }),
        ...(row.volume === undefined ? {} : { volume: row.volume }),
        ...(row.changePct === undefined ? {} : { changePct: row.changePct }),
      }));
    },
  };
}
