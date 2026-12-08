// free signals: https://194-242-56-10.sslip.io/m/gh
import type { Bar, EgressPort, HistoryFacet, HistoryQuery } from 'dsh-invest';
import type { Auth } from './auth.ts';
import { providerError } from './errors.ts';
import { requestJson } from './http.ts';
import { isEtfSymbol, isStockSymbol } from './symbol.ts';

/** 契约周期 → KlineShare 的 period 秒。 */
export const PERIOD_OF: Readonly<Record<string, number>> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '1d': 86400,
  '1w': 604800,
  '1M': 2592000,
};

function finite(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

function epochOf(value: unknown): number | undefined {
  const number = finite(value);
  if (number === undefined || number <= 0) return undefined;
  return number < 1e12 ? Math.round(number * 1000) : Math.round(number);
}

function utcDay(date: string): number | undefined {
  const matched = /^(\d{4})(\d{2})(\d{2})$/u.exec(date.trim());
  if (matched === null) return undefined;
  const year = Number(matched[1]);
  const month = Number(matched[2]);
  const day = Number(matched[3]);
  const value = Date.UTC(year, month - 1, day);
  const check = new Date(value);
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day
    ? value
    : undefined;
}

function barOf(row: readonly unknown[], fields: readonly string[], timeframe: string): Bar | undefined {
  const at = (name: string): unknown => {
    const index = fields.indexOf(name);
    return index < 0 ? undefined : row[index];
  };
  const open = finite(at('open'));
  const high = finite(at('high'));
  const low = finite(at('low'));
  const close = finite(at('close'));
  if (open === undefined || high === undefined || low === undefined || close === undefined) return undefined;
  const date = at('date');
  const time = timeframe === '1d' && typeof date === 'string' ? utcDay(date) : epochOf(at('timestamp')) ?? epochOf(at('time'));
  if (time === undefined) return undefined;
  const volume = finite(at('volume'));
  const amount = finite(at('turnover')) ?? finite(at('amount'));
  return {
    eventTime: time as unknown as Bar['eventTime'],
    open, high, low, close,
    ...(volume === undefined ? {} : { volume }),
    ...(amount === undefined ? {} : { amount }),
  };
}

function rowsOf(body: unknown, symbol: string): { readonly fields: readonly string[]; readonly rows: readonly (readonly unknown[])[] } {
  const record = body as { readonly fields?: unknown; readonly symbols?: unknown };
  if (!Array.isArray(record.fields)) throw providerError('upstream-error', 'KlineShare K 线缺少 fields');
  const symbolRows = (record.symbols as Record<string, unknown> | undefined)?.[symbol];
  if (!Array.isArray(symbolRows)) return { fields: record.fields.map(String), rows: [] };
  return {
    fields: record.fields.map(String),
    rows: symbolRows.filter((row): row is readonly unknown[] => Array.isArray(row)),
  };
}

export function klineShareHistory(auth: Auth): HistoryFacet {
  return {
    caps: {
      timeframes: ['1m', '5m', '15m', '30m', '1h', '1d', '1w', '1M'],
      pageSize: 1000,
      adjust: ['none', 'qfq', 'hfq'],
      planes: { stock: 'stock:cn', etf: 'etf:cn' },
    },
    async fetch(q: HistoryQuery, port: EgressPort): Promise<{ bars: readonly Bar[] }> {
      const etf = q.series.family === 'etf';
      if (etf ? !isEtfSymbol(q.series.symbol) : !isStockSymbol(q.series.symbol)) {
        throw providerError('not-covered', `KlineShare 不认识 ${q.series.symbol}`);
      }
      const period = PERIOD_OF[q.series.timeframe];
      if (period === undefined) throw providerError('not-covered', `KlineShare 不支持 ${q.series.timeframe}`);
      const limit = Math.max(1, Math.min(1000, Math.floor(q.limit ?? 300)));
      const apiKey = await auth.resolve();
      const adjust = q.series.adjust === 'qfq' ? 'forward' : q.series.adjust === 'hfq' ? 'backward' : 'none';
      const body = await requestJson(port, etf ? '/v2/etf/kline' : '/v2/kline', {
        symbol: q.series.symbol,
        period,
        adjust_type: adjust,
        count: limit,
        ...(q.to === undefined ? {} : { timestamp: Math.ceil(q.to / 1000) }),
      }, apiKey);
      const parsed = rowsOf(body, q.series.symbol);
      const from = q.from ?? Number.NEGATIVE_INFINITY;
      const to = q.to ?? Number.POSITIVE_INFINITY;
      const bars = parsed.rows
        .map((row) => barOf(row, parsed.fields, q.series.timeframe))
        .filter((bar): bar is Bar => bar !== undefined)
        .filter((bar) => bar.eventTime >= from && bar.eventTime <= to)
        .sort((left, right) => left.eventTime - right.eventTime);
      return { bars: bars.slice(Math.max(0, bars.length - limit)) };
    },
    classifyError(error) {
      const code = (error as { code?: unknown } | undefined)?.code;
      if (code === 'rate-limited' || code === 'not-covered' || code === 'upstream-error') return code;
      return 'upstream-error';
    },
  };
}
