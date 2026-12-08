// free signals: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';
import { createMarketObservationPort } from '../../../src/host/trading/market-observation-host.ts';
import type { MarketSeries } from 'dsh-invest-executor-loop';

const SERIES: MarketSeries = { venue: 'binance', instrument: 'BTCUSDT', timeframe: '1m' };

it('maps every requested series to its newest finite mark', async () => {
  const port = createMarketObservationPort({
    marks: async (series) => series.instrument === 'BTCUSDT'
      ? [{ at: 1_000, price: 68_420.5 }, { at: 2_000, price: 68_500 }]
      : [{ at: 2_000, price: Number.NaN }],
  });
  await expect(port.observe([SERIES, { venue: 'binance', instrument: 'ETHUSDT', timeframe: '1m' }])).resolves.toEqual([
    { ...SERIES, at: 2_000, last: 68_500 },
  ]);
});

it('never throws: an empty or failing read drops only that series', async () => {
  const empty = createMarketObservationPort({ marks: async () => [] });
  expect(await empty.observe([SERIES])).toEqual([]);

  const failing = createMarketObservationPort({
    marks: async (series) => { if (series.instrument === 'ETHUSDT') throw new Error('bars.sqlite unavailable'); return [{ at: 2_000, price: 3_000 }]; },
  });
  await expect(failing.observe([SERIES, { venue: 'binance', instrument: 'ETHUSDT', timeframe: '1m' }]))
    .resolves.toEqual([{ ...SERIES, at: 2_000, last: 3_000 }]);
});
