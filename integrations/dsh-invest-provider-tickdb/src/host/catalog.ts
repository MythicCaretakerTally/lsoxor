// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import type { CatalogFacet, EgressPort, MarketKey, SymbolRow } from 'dsh-invest';
import type { Auth } from './auth.ts';
import { providerError } from './errors.ts';
import { requestJson } from './http.ts';
import { isAShare } from './symbol.ts';

const PAGE = 1000;

export function tickDbCatalog(auth: Auth): CatalogFacet {
  return {
    caps: { names: true },
    async list(market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]> {
      if (market !== 'stock') throw providerError('not-covered', `TickDB 不提供 ${market}`);
      const apiKey = await auth.resolve();
      const rows: SymbolRow[] = [];
      for (let offset = 0; offset < 20_000; offset += PAGE) {
        const body = await requestJson(port, '/v1/symbols/available', {
          market: 'CN', type: 'stock', limit: PAGE, offset,
        }, apiKey);
        const data = (body as { readonly data?: unknown }).data;
        const products = (data as { readonly products?: unknown } | undefined)?.products;
        if (!Array.isArray(products)) throw providerError('upstream-error', 'TickDB 目录缺少 products');
        let added = 0;
        for (const raw of products) {
          if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
          const row = raw as Record<string, unknown>;
          const ticker = typeof row['symbol'] === 'string' ? row['symbol'] : undefined;
          if (ticker === undefined || !isAShare(ticker)) continue;
          rows.push({
            ticker,
            ...(typeof row['name'] === 'string' ? { description: row['name'] } : {}),
            type: 'stock',
          });
          added += 1;
        }
        const total = (data as { readonly pagination?: { readonly total?: unknown } } | undefined)?.pagination?.total;
        if (added === 0 || products.length < PAGE || (typeof total === 'number' && offset + PAGE >= total)) break;
      }
      return rows;
    },
    classifyError(error) {
      const code = (error as { code?: unknown } | undefined)?.code;
      if (code === 'unconfigured' || code === 'unauthorized' || code === 'forbidden'
        || code === 'rate-limited' || code === 'not-covered' || code === 'upstream-error') return code;
      return 'upstream-error';
    },
  };
}
