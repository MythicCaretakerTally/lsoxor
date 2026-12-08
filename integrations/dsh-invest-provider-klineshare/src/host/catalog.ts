import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';
import type { Auth } from './auth.ts';
import { providerError } from './errors.ts';
import { requestJson } from './http.ts';
import { isEtfSymbol, isStockSymbol } from './symbol.ts';

function rowsOf(body: unknown): readonly Record<string, unknown>[] {
  const data = (body as { readonly data?: unknown }).data;
  if (!Array.isArray(data)) return [];
  return data.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null && !Array.isArray(row));
}

function totalOf(body: unknown): number | undefined {
  const meta = (body as { readonly meta?: unknown }).meta;
  const total = (meta as { readonly total?: unknown } | undefined)?.total;
  return typeof total === 'number' && Number.isFinite(total) ? total : undefined;
}

async function listMarket(market: 'stock' | 'etf', port: EgressPort, apiKey: string): Promise<readonly SymbolRow[]> {
  const rows: SymbolRow[] = [];
  const exchanges = market === 'etf' ? ['sh', 'sz'] : ['sh', 'sz', 'bj'];
  for (const exchange of exchanges) {
    for (let page = 1; page <= 10_000; page += 1) {
      const body = await requestJson(port, market === 'etf' ? '/v1/etfs' : '/v1/stocks', {
        market: exchange, page, num: 100,
      }, apiKey);
      const pageRows = rowsOf(body);
      for (const row of pageRows) {
        const ticker = typeof row['symbol'] === 'string' ? row['symbol'] : undefined;
        if (ticker === undefined) continue;
        if (market === 'etf' ? !isEtfSymbol(ticker) : !isStockSymbol(ticker)) continue;
        rows.push({
          ticker,
          ...(typeof row['name'] === 'string' ? { description: row['name'] } : {}),
          type: market,
        });
      }
      const total = totalOf(body);
      if (pageRows.length < 100 || (total !== undefined && page * 100 >= total)) break;
    }
  }
  return rows;
}

export function klineShareCatalog(auth: Auth): CatalogFacet {
  return {
    caps: { names: true },
    async list(market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]> {
      if (market !== 'stock' && market !== 'etf') throw providerError('not-covered', `KlineShare 不提供 ${market}`);
      const apiKey = await auth.resolve();
      return await listMarket(market, port, apiKey);
    },
    classifyError(error) {
      const code = (error as { code?: unknown } | undefined)?.code;
      if (code === 'unconfigured' || code === 'unauthorized' || code === 'forbidden'
        || code === 'rate-limited' || code === 'not-covered' || code === 'upstream-error') return code;
      return 'upstream-error';
    },
  };
}
