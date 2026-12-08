// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { EgressPort, QuoteBatch, QuoteFacet, QuoteRow, QuoteTarget } from 'dsh-invest';
import type { Auth } from './auth.ts';
import { requestJson } from './http.ts';

const BATCH = 50;

function finite(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

function rowOf(raw: Record<string, unknown>, target: QuoteTarget): QuoteRow | undefined {
  const price = finite(raw['last_price']);
  const timestamp = finite(raw['timestamp']);
  if (price === undefined || price <= 0) return undefined;
  const prevClose = finite(raw['prev_close']);
  const pct = finite(raw['price_change_percent_24h']);
  const amount = finite(raw['quote_volume_24h']);
  return {
    ...target,
    price,
    ...(prevClose === undefined ? {} : { prevClose }),
    ...(pct === undefined ? {} : { pct }),
    ...(amount === undefined ? {} : { amount }),
    timestamp: timestamp !== undefined && timestamp > 0 ? Math.round(timestamp) : Date.now(),
  };
}

async function readBatch(targets: readonly QuoteTarget[], port: EgressPort, apiKey: string): Promise<QuoteBatch> {
  const symbols = [...new Set(targets.map((target) => target.ticker))];
  const body = await requestJson(port, '/v1/market/ticker', {
    symbols: symbols.join(','), type: 'stock',
  }, apiKey);
  const data = (body as { readonly data?: unknown }).data;
  const rows = Array.isArray(data) ? data : [];
  const bySymbol = new Map<string, Record<string, unknown>>();
  for (const raw of rows) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
    const symbol = (raw as { readonly symbol?: unknown }).symbol;
    if (typeof symbol === 'string') bySymbol.set(symbol, raw as Record<string, unknown>);
  }
  const out: QuoteRow[] = [];
  const missing: QuoteTarget[] = [];
  for (const target of targets) {
    const raw = bySymbol.get(target.ticker);
    const parsed = raw === undefined ? undefined : rowOf(raw, target);
    if (parsed === undefined) missing.push(target);
    else out.push(parsed);
  }
  return { rows: out, asOf: Date.now(), ...(missing.length === 0 ? {} : { missing }) };
}

export function tickDbQuote(auth: Auth): QuoteFacet {
  return {
    caps: { markets: ['stock'], batch: BATCH },
    async quote(targets: readonly QuoteTarget[], port: EgressPort): Promise<QuoteBatch> {
      if (targets.length === 0) return { rows: [], asOf: Date.now() };
      const apiKey = await auth.resolve();
      const rows: QuoteRow[] = [];
      const missing: QuoteTarget[] = [];
      let asOf = Date.now();
      for (let index = 0; index < targets.length; index += BATCH) {
        const result = await readBatch(targets.slice(index, index + BATCH), port, apiKey);
        rows.push(...result.rows);
        missing.push(...(result.missing ?? []));
        asOf = result.asOf;
      }
      return { rows, asOf, ...(missing.length === 0 ? {} : { missing }) };
    },
  };
}
