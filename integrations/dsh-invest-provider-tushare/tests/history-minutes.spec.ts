import { describe, expect, it } from 'vitest';
import type { HistoryQuery } from 'dsh-invest';
import { EXCHANGE_VENUES } from '../src/shared/descriptor.ts';
import { createTushareHistory } from '../src/host/history.ts';
import { createTushareClient } from '../src/host/http.ts';
import { okEnvelope, emptyEnvelope, routedPort } from './helpers.ts';

const NOW = Date.UTC(2026, 10, 21, 3, 0, 0);
const SH_VENUE = EXCHANGE_VENUES.find((one) => one.exchange === 'SH')!;
const MINUTE_FIELDS = ['ts_code', 'trade_time', 'open', 'close', 'high', 'low', 'vol', 'amount'] as const;

const client = createTushareClient({});
const facetOf = () => createTushareHistory({
  client,
  venue: SH_VENUE,
  now: () => NOW,
  environment: () => ({ TUSHARE_TOKEN: 'test-token-not-real' }),
});

function minuteQuery(timeframe: HistoryQuery['series']['timeframe'], overrides: Partial<HistoryQuery> = {}): HistoryQuery {
  return {
    series: { venue: 'tushare.sh.stock', family: 'stock', symbol: '600000', timeframe, adjust: 'qfq' },
    from: Date.UTC(2026, 10, 20, 1, 30),
    to: Date.UTC(2026, 10, 20, 7, 0),
    limit: 10,
    ...overrides,
  };
}

const ROWS = [
  ['600000.SH', '2026-11-20 09:31:00', 7.02, 7.02, 7.02, 6.97, 807500, 5649956],
  ['600000.SH', '2026-11-20 09:30:00', 6.99, 6.99, 6.99, 6.99, 103700, 724863],
];

describe('tushare 分钟线', () => {
  it('1m/5m/15m/30m/1h 都进 caps，日周月还在', () => {
    const caps = facetOf().caps;
    expect(caps.timeframes).toEqual(['1d', '1w', '1M', '1m', '5m', '15m', '30m', '1h']);
  });

  it('走 stk_mins，参数是本地时间串，不查复权因子', async () => {
    const port = routedPort({ stk_mins: okEnvelope(MINUTE_FIELDS, ROWS) });
    const page = await facetOf().fetch(minuteQuery('5m'), port);
    const call = port.calls[0]!;
    expect(call.api).toBe('stk_mins');
    expect(call.params['freq']).toBe('5min');
    expect(call.params['start_date']).toBe('2026-11-20 09:30:00');
    expect(call.params['ts_code']).toBe('600000.SH');
    expect(port.calls.map((one) => one.api)).not.toContain('adj_factor');
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([
      Date.UTC(2026, 10, 20, 1, 30),
      Date.UTC(2026, 10, 20, 1, 31),
    ]);
  });

  it('空表是合法空页', async () => {
    const port = routedPort({ stk_mins: emptyEnvelope() });
    await expect(facetOf().fetch(minuteQuery('1m'), port)).resolves.toEqual({ bars: [] });
  });

  it('不支持的周期仍然是 not-covered', async () => {
    const port = routedPort({});
    await expect(facetOf().fetch(minuteQuery('7m'), port)).rejects.toMatchObject({ code: 'not-covered' });
  });
});
