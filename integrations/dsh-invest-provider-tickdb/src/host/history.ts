// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import type { Bar, EgressPort, HistoryFacet, HistoryQuery } from 'dsh-invest';
import type { Auth } from './auth.ts';
import { providerError } from './errors.ts';
import { requestJson } from './http.ts';
import { isAShare } from './symbol.ts';

/** 契约周期 → TickDB interval。 */
const INTERVAL: Readonly<Record<string, string>> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1h',
  '2h': '2h',
  '4h': '4h',
  '1d': '1d',
  '1w': '1w',
  '1M': '1M',
};

function finite(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

function dayOf(time: number): number {
  const date = new Date(time);
  const shanghai = new Date(date.getTime() + 8 * 3_600_000);
  return Date.UTC(shanghai.getUTCFullYear(), shanghai.getUTCMonth(), shanghai.getUTCDate());
}

function barOf(raw: Record<string, unknown>, timeframe: string): Bar | undefined {
  const time = finite(raw['time']);
  const open = finite(raw['open']);
  const high = finite(raw['high']);
  const low = finite(raw['low']);
  const close = finite(raw['close']);
  if (time === undefined || open === undefined || high === undefined || low === undefined || close === undefined) return undefined;
  const eventTime = timeframe === '1d' ? dayOf(time) : time;
  const volume = finite(raw['volume']);
  const amount = finite(raw['quote_volume']);
  return {
    eventTime: eventTime as unknown as Bar['eventTime'],
    open, high, low, close,
    ...(volume === undefined ? {} : { volume }),
    ...(amount === undefined ? {} : { amount }),
  };
}

export function tickDbHistory(auth: Auth): HistoryFacet {
  return {
    caps: {
      timeframes: ['1m', '5m', '15m', '30m', '1h', '2h', '4h', '1d', '1w', '1M'],
      pageSize: 1000,
      adjust: ['none', 'qfq', 'hfq'],
      planes: { stock: 'stock:cn' },
    },
    async fetch(q: HistoryQuery, port: EgressPort): Promise<{ bars: readonly Bar[] }> {
      if (!isAShare(q.series.symbol)) throw providerError('not-covered', `TickDB 不认识 ${q.series.symbol}`);
      const interval = INTERVAL[q.series.timeframe];
      if (interval === undefined) throw providerError('not-covered', `TickDB 不支持 ${q.series.timeframe}`);
      const limit = Math.max(1, Math.min(1000, Math.floor(q.limit ?? 300)));
      const apiKey = await auth.resolve();
      const adjust = q.series.adjust === 'qfq' ? 'forward' : q.series.adjust === 'hfq' ? 'backward' : 'none';
      const body = await requestJson(port, '/v1/market/kline', {
        symbol: q.series.symbol,
        interval,
        limit,
        adjust,
        type: 'stock',
        ...(q.from === undefined ? {} : { start_time: q.from }),
        ...(q.to === undefined ? {} : { end_time: q.to }),
      }, apiKey);
      const data = (body as { readonly data?: unknown }).data;
      const klines = (data as { readonly klines?: unknown } | undefined)?.klines;
      if (!Array.isArray(klines)) throw providerError('upstream-error', 'TickDB K 线缺少 klines');
      const from = q.from ?? Number.NEGATIVE_INFINITY;
      const to = q.to ?? Number.POSITIVE_INFINITY;
      const bars = klines
        .filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null && !Array.isArray(row))
        .map((row) => barOf(row, q.series.timeframe))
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
