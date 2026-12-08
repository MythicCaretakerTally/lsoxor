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
  const price = finite(raw['price']) ?? finite(raw['close']);
  const timestamp = finite(raw['timestamp']);
  if (price === undefined || price <= 0) return undefined;
  const prevClose = finite(raw['pre_close']) ?? finite(raw['prev_close']);
  const pct = finite(raw['change_percent']);
  const amount = finite(raw['turnover']);
  return {
    ...target,
    price,
    ...(prevClose === undefined ? {} : { prevClose }),
    ...(pct === undefined ? {} : { pct: pct * 100 }),
    ...(amount === undefined ? {} : { amount }),
    timestamp: timestamp !== undefined && timestamp > 0
      ? (timestamp < 1e12 ? Math.round(timestamp * 1000) : Math.round(timestamp))
      : Date.now(),
  };
}

async function readBatch(
  targets: readonly QuoteTarget[],
  etf: boolean,
  port: EgressPort,
  apiKey: string,
): Promise<QuoteBatch> {
  const symbols = [...new Set(targets.map((target) => target.ticker))];
  const body = await requestJson(port, etf ? '/v1/etf/realtime' : '/v1/realtime', {
    symbol: symbols.join(','),
  }, apiKey);
  const data = (body as { readonly data?: unknown }).data;
  const rows = Array.isArray(data) ? data : data === undefined ? [] : [data];
  const bySymbol = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) continue;
    const symbol = (row as { readonly symbol?: unknown }).symbol;
    if (typeof symbol === 'string') bySymbol.set(symbol, row as Record<string, unknown>);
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

export function klineShareQuote(auth: Auth): QuoteFacet {
  return {
    caps: { markets: ['stock', 'etf'], batch: BATCH },
    async quote(targets: readonly QuoteTarget[], port: EgressPort): Promise<QuoteBatch> {
      if (targets.length === 0) return { rows: [], asOf: Date.now() };
      const apiKey = await auth.resolve();
      const groups = new Map<boolean, QuoteTarget[]>();
      for (const target of targets) {
        const etf = target.market === 'etf';
        const group = groups.get(etf) ?? [];
        group.push(target);
        groups.set(etf, group);
      }
      const rows: QuoteRow[] = [];
      const missing: QuoteTarget[] = [];
      let asOf = Date.now();
      for (const [etf, group] of groups) {
        for (let index = 0; index < group.length; index += BATCH) {
          const batch = group.slice(index, index + BATCH);
          const result = await readBatch(batch, etf, port, apiKey);
          rows.push(...result.rows);
          missing.push(...(result.missing ?? []));
          asOf = result.asOf;
        }
      }
      return { rows, asOf, ...(missing.length === 0 ? {} : { missing }) };
    },
  };
}
