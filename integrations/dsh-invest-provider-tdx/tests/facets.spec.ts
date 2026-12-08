import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import { TdxDays } from '../src/host/days.ts';
import { barsBetween, tdxCatalog, tdxHistory, tdxSnapshot } from '../src/host/facets.ts';
import { tsOf } from '../src/shared/venue.ts';
import { packageZip } from './fixtures.ts';

const NOW = Date.parse('2026-12-04T04:00:00Z');
const DATES = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];

function zipOf(date: string): Uint8Array {
  return packageZip(date, [
    { market: 'sh', count: 10_000 },
    { market: 'sz', count: 3_000 },
    { market: 'bj', count: 50 },
  ]);
}

function portOf(packages: ReadonlyMap<string, Uint8Array>, calls: string[] = []): EgressPort {
  return {
    async fetchJson(url: string) {
      calls.push(url);
      const found = packages.get(/(\d{8})\.zip$/.exec(url)?.[1] ?? '');
      return found === undefined ? { status: 404, body: null } : { status: 200, body: null, bytes: found };
    },
  } as unknown as EgressPort;
}

let dir = '';
afterEach(async () => {
  if (dir !== '') await rm(dir, { recursive: true, force: true });
  dir = '';
});

async function daysOf(packages: ReadonlyMap<string, Uint8Array>): Promise<{ days: TdxDays; port: EgressPort }> {
  dir = await mkdtemp(join(tmpdir(), 'tdx-facets-'));
  return { days: new TdxDays({ homeDir: dir, now: () => NOW }), port: portOf(packages) };
}

describe('catalog / snapshot', () => {
  it('目录只给股票，快照带昨收与成交额', async () => {
    const packages = new Map(DATES.map((date) => [date.replaceAll('-', ''), zipOf(date)]));
    const { days, port } = await daysOf(packages);
    const rows = await tdxCatalog(days).list('stock', port);
    expect(rows.length).toBe(7_050);
    expect(rows).toContainEqual(expect.objectContaining({ ticker: '600000', description: 'TEST', type: 'stock' }));

    const page = await tdxSnapshot(days).read(port);
    const one = page.tickers.find((ticker) => ticker.ticker === '600000');
    expect(one?.price).toBeCloseTo(10.3, 5);
    expect(one?.prevClose).toBe(10);
    expect(one?.changePct).toBeCloseTo(3, 5);
    expect(one?.quoteVolume).toBeGreaterThan(0);
    expect(page.tickers).toHaveLength(7_050);
  });
});

describe('history', () => {
  it('按窗口从 to 往回取，返回升序的尾部', async () => {
    const packages = new Map(DATES.map((date) => [date.replaceAll('-', ''), zipOf(date)]));
    const { days, port } = await daysOf(packages);
    const facet = tdxHistory(days);
    const page = await facet.fetch({
      series: { venue: 'tdx', family: 'stock', symbol: '600000', timeframe: '1d' },
      from: tsOf('2026-12-01'),
      to: tsOf('2026-12-04'),
      limit: 2,
    }, port);
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([tsOf('2026-12-03'), tsOf('2026-12-04')]);
    expect(page.bars.at(-1)?.close).toBeCloseTo(10.3, 5);
  });

  it('冷读一次最多下载 cold 个包，剩余留给下一页', async () => {
    const packages = new Map(DATES.map((date) => [date.replaceAll('-', ''), zipOf(date)]));
    const { days, port } = await daysOf(packages);
    const bars = await barsBetween(days, port, '600000', tsOf('2026-12-01'), tsOf('2026-12-04'), 10, 2);
    expect(bars).toHaveLength(2);
    expect(bars[0]!.eventTime).toBe(tsOf('2026-12-03'));
  });

  it('非股票代码返回空页，窗口早于 2022 也返回空页', async () => {
    const { days, port } = await daysOf(new Map());
    const facet = tdxHistory(days);
    expect(await facet.fetch({
      series: { venue: 'tdx', family: 'stock', symbol: '510300', timeframe: '1d' },
    }, port)).toEqual({ bars: [] });
    expect(await facet.fetch({
      series: { venue: 'tdx', family: 'stock', symbol: '600000', timeframe: '1d' },
      from: Date.parse('2016-12-01T00:00:00Z'),
      to: Date.parse('2016-12-31T00:00:00Z'),
    }, port)).toEqual({ bars: [] });
  });
});
