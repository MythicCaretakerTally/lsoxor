// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { BarRequest, EgressPort } from 'dsh-invest';
import { TdxDays } from '../src/host/days.ts';
import { createTdxLakeDriver } from '../src/host/lake.ts';
import { TDX_FIRST_TS, TDX_MAX_WINDOW_MS, tsOf } from '../src/shared/venue.ts';
import { TdxError } from '../src/host/parse.ts';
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

function portOf(packages: ReadonlyMap<string, Uint8Array>): EgressPort {
  return {
    async fetchJson(url: string) {
      const found = packages.get(/(\d{8})\.zip$/.exec(url)?.[1] ?? '');
      return found === undefined ? { status: 404, body: null } : { status: 200, body: null, bytes: found };
    },
  } as unknown as EgressPort;
}

function request(overrides: Partial<BarRequest> = {}): BarRequest {
  return {
    venue: 'tdx', marketType: 'stock', symbol: '600000', kind: 'trade', tf: '1d',
    from: tsOf('2026-12-01'), to: tsOf('2026-12-04'), limit: 10,
    ...overrides,
  };
}

let dir = '';
afterEach(async () => {
  if (dir !== '') await rm(dir, { recursive: true, force: true });
  dir = '';
});

async function driverOf(): Promise<{ driver: ReturnType<typeof createTdxLakeDriver>; port: EgressPort }> {
  dir = await mkdtemp(join(tmpdir(), 'tdx-lake-'));
  const packages = new Map(DATES.map((date) => [date.replaceAll('-', ''), zipOf(date)]));
  const port = portOf(packages);
  return { driver: createTdxLakeDriver(port, new TdxDays({ homeDir: dir, now: () => NOW })), port };
}

describe('tdx lake driver', () => {
  it('声明 1d / 480 天窗口 / 空窗与首根语义', async () => {
    const { driver } = await driverOf();
    expect(driver.id).toBe('tdx');
    expect(driver.marketTypes).toEqual(['stock']);
    expect(driver.kinds).toEqual(['trade']);
    expect(driver.timeframes).toEqual(['1d']);
    expect(driver.limits.maxWindowMs).toBe(TDX_MAX_WINDOW_MS);
    expect(driver.emptyIsVerified).toBe(true);
    expect(driver.startsAtFirstBar).toBe(true);
    expect(driver.calendar.firstDay).toBe('2022-05-05');
    expect(driver.calendar.holidays).toContain('2026-12-05');
  });

  it('按窗口取日线；周末空页是合法页', async () => {
    const { driver } = await driverOf();
    const page = await driver.fetchBars(request());
    expect(page.records.map((bar) => bar.eventTime)).toEqual(DATES.map(tsOf));
    expect(page.records[0]?.close).toBeCloseTo(10.3, 5);
    expect(page.nextFrom).toBe(tsOf('2026-12-05'));

    const weekend = await driver.fetchBars(request({ from: tsOf('2026-12-05'), to: tsOf('2026-12-06') }));
    expect(weekend.records).toEqual([]);
  });

  it('目录只含股票，上市起点是盘后包首日', async () => {
    const { driver } = await driverOf();
    const instruments = await driver.listInstruments();
    expect(instruments).toHaveLength(7_050);
    expect(instruments.find((one) => one.symbol === '600000')).toMatchObject({
      venue: 'tdx', marketType: 'stock', name: 'TEST', listings: [{ validFrom: TDX_FIRST_TS }],
    });
  });

  it('拒绝非 trade / 非 1d / 非股票代码', async () => {
    const { driver } = await driverOf();
    await expect(driver.fetchBars(request({ kind: 'markPrice' }))).rejects.toThrow(/trade/);
    await expect(driver.fetchBars(request({ tf: '1h' }))).rejects.toThrow(/日线/);
    await expect(driver.fetchBars(request({ symbol: '510300' }))).rejects.toThrow(/股票代码/);
  });

  it('错误分类：404 致命、429 限流、其它瞬时', async () => {
    const { driver } = await driverOf();
    expect(driver.classifyError(new TdxError('not-covered', 'gone'))).toEqual({ kind: 'fatal' });
    expect(driver.classifyError(new TdxError('rate-limited', 'slow'))).toEqual({ kind: 'rate-limit', retryAfterMs: 60_000 });
    expect(driver.classifyError(new Error('boom'))).toEqual({ kind: 'transient' });
  });
});
