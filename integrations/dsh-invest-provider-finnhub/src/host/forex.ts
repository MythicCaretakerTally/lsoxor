/** 外汇 venue：交易所 × 货币对目录 + 付费 K 线。 */

import { cashPaperExecution } from 'dsh-invest-executor-paper';
import type { CatalogFacet, EgressPort, MarketKey, SymbolRow, VenueManifest } from 'dsh-invest';
import { FOREX_DESCRIPTION, FOREX_LABEL } from '../shared/descriptor.ts';
import type { FinnhubAuthOptions } from './auth.ts';
import { candleHistoryFacet } from './candle.ts';
import type { TokenGate } from './gate.ts';
import { callFinnhub, endpoint } from './http.ts';
import { finnhubTradesFacet } from './stream.ts';
import { recordOf, textOf } from './parse.ts';
import { forexAccepts, forexSymbolOf } from './symbol.ts';

/** 目录最多聚合多少家交易所；其余用 dataset 单点读。 */
export const FOREX_EXCHANGE_CAP = 100;

/** 读交易所列表。 */
export function exchangesOf(body: unknown): string[] {
  if (!Array.isArray(body)) throw new Error('Finnhub 交易所列表不是数组');
  const names = new Set<string>();
  for (const value of body) {
    const name = textOf(value) ?? textOf(recordOf(value)?.['symbol']);
    if (name !== undefined) names.add(name.toUpperCase());
  }
  return [...names];
}

/** 读一家交易所的标的行。 */
export function symbolRowsOf(
  body: unknown,
  normalize: (raw: string) => string | undefined,
): SymbolRow[] {
  if (!Array.isArray(body)) return [];
  const rows: SymbolRow[] = [];
  for (const value of body) {
    const record = recordOf(value);
    if (record === undefined) continue;
    const raw = textOf(record['symbol']) ?? textOf(record['displaySymbol']);
    if (raw === undefined) continue;
    const ticker = normalize(raw);
    if (ticker === undefined) continue;
    rows.push({ ticker, description: textOf(record['description']) ?? ticker, type: 'fx' });
  }
  return rows;
}

/** 造交易所聚合目录。 */
export function exchangeCatalog(options: {
  readonly auth: FinnhubAuthOptions;
  readonly gate?: TokenGate;
  readonly base?: string;
  readonly listPath: string;
  readonly symbolsPath: string;
  readonly cap: number;
  readonly normalize: (raw: string) => string | undefined;
  readonly type: string;
  readonly timeoutMs?: number;
}): CatalogFacet {
  return {
    caps: { names: true, timeoutMs: options.timeoutMs ?? 60_000 },
    async list(_market: MarketKey, port: EgressPort): Promise<readonly SymbolRow[]> {
      const exchanges = exchangesOf(await callFinnhub({
        fetch: port.fetchJson,
        url: endpoint(options.listPath, {}, options.base),
        auth: options.auth,
        ...(options.gate === undefined ? {} : { gate: options.gate }),
      })).slice(0, options.cap);
      const rows: SymbolRow[] = [];
      const seen = new Set<string>();
      for (const exchange of exchanges) {
        const body = await callFinnhub({
          fetch: port.fetchJson,
          url: endpoint(options.symbolsPath, { exchange }, options.base),
          auth: options.auth,
          ...(options.gate === undefined ? {} : { gate: options.gate }),
        });
        const normalizeInExchange = (raw: string) => options.normalize(raw.includes(':') ? raw : `${exchange}:${raw}`);
        for (const row of symbolRowsOf(body, normalizeInExchange)) {
          if (seen.has(row.ticker)) continue;
          seen.add(row.ticker);
          rows.push({ ...row, type: options.type });
        }
      }
      return rows;
    },
  };
}

/** 造外汇 manifest。 */
export function forexManifest(options: {
  readonly auth: FinnhubAuthOptions;
  readonly gate?: TokenGate;
  readonly base?: string;
  readonly now?: () => number;
}): VenueManifest {
  const id = 'finnhub.forex';
  return {
    id,
    display: FOREX_LABEL,
    description: FOREX_DESCRIPTION,
    assetClass: 'fx',
    marketType: 'fx',
    requiresApiKey: true,
    markets: [{
      family: 'fx',
      display: { zh: '外汇', en: 'Foreign exchange' },
      symbols: { matches: forexAccepts },
      clock: {
        timezone: 'UTC',
        sessions: [{ open: '00:00', close: '24:00' }],
      },
    }],
    facets: {
      catalog: exchangeCatalog({
        auth: options.auth,
        ...(options.gate === undefined ? {} : { gate: options.gate }),
        ...(options.base === undefined ? {} : { base: options.base }),
        listPath: '/forex/exchange',
        symbolsPath: '/forex/symbol',
        cap: FOREX_EXCHANGE_CAP,
        normalize: forexSymbolOf,
        type: 'fx',
      }),
      execution: cashPaperExecution(id, {
        market: 'fx', currency: 'USD',
        tickerOf(raw) {
          const pair = forexSymbolOf(raw);
          return pair?.endsWith('_USD') && !pair.endsWith('USD_USD') ? pair : undefined;
        },
      }),
      history: candleHistoryFacet({
        auth: options.auth,
        ...(options.gate === undefined ? {} : { gate: options.gate }),
        ...(options.base === undefined ? {} : { base: options.base }),
        ...(options.now === undefined ? {} : { now: options.now }),
        path: '/forex/candle',
        planes: { fx: 'fx:global' },
        symbolOf: forexSymbolOf,
        label: 'finnhub.forex',
      }),
      stream: finnhubTradesFacet({ auth: options.auth, markets: ['fx'] }),
    },
  };
}
