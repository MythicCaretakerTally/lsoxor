/**
 * 湖驱动:只回填已收线的日线,错误按湖的三分类回答。
 * @module tests/lake
 */

import { describe, expect, it } from 'vitest';
import { marketOfDriver, openRanges } from '../../../packages/dsh-invest/src/host/lake/market.ts';
import { createFmpDriver } from '../src/host/lake.ts';
import { classifyFmpLakeError, FmpError } from '../src/host/errors.ts';
import { API_BASE } from '../src/shared/descriptor.ts';
import { activeRow, eodRow, fakeHttp, fixedAuth } from './helpers.ts';

/** 一次 1d 请求。 */
const request = {
  venue: 'fmp',
  marketType: 'stock',
  symbol: 'AAPL',
  kind: 'trade' as const,
  tf: '1d' as const,
  from: Date.parse('2026-10-01T00:00:00Z'),
  to: Date.parse('2026-10-30T00:00:00Z'),
  limit: 500,
};

/** 2026-11-02T15:00:00Z(10-30 这根已收线)。 */
const NOW = Date.parse('2026-11-02T15:00:00Z');

describe('createFmpDriver', () => {
  it('id/marketTypes/kinds/limits', () => {
    const driver = createFmpDriver(fakeHttp(() => ({ status: 200, body: [] })).http, {
      auth: fixedAuth(),
      now: () => NOW,
    });
    expect(driver.id).toBe('fmp');
    expect(driver.marketTypes).toEqual(['stock']);
    expect(driver.kinds).toEqual(['trade']);
    expect(driver.timeframes).toEqual(['1d']);
    expect(driver.calendar?.timezone).toBe('America/New_York');
    const market = marketOfDriver(driver, 'stock');
    expect(market.timeframes).toEqual(['1d']);
    expect(market.calendar.timezone).toBe('America/New_York');
    expect(driver.limits.weightPerMinute).toBe(20);
    expect(driver.limits.cost(request)).toBe(1);
  });

  it('只接受 trade；没开 intraday 时拒绝分钟周期', async () => {
    const driver = createFmpDriver(fakeHttp(() => ({ status: 200, body: [] })).http, {
      auth: fixedAuth(),
      now: () => NOW,
    });
    await expect(driver.fetchBars({ ...request, kind: 'markPrice' }))
      .rejects.toThrow(/只支持 trade/);
    await expect(driver.fetchBars({ ...request, tf: '1h' }))
      .rejects.toThrow(/intraday 未打开/);
  });

  it('intraday 打开时回填分钟线，并裁掉未收线的那根', async () => {
    const rows = [
      { date: '2026-10-02 09:30:00', open: 100, high: 101, low: 99, close: 100.5, volume: 1_000 },
    ];
    const fake = fakeHttp((url) => ({ status: 200, body: url.includes('/historical-chart/1hour') ? rows : [] }));
    const driver = createFmpDriver(fake.http, { auth: fixedAuth(), now: () => NOW, intraday: true });
    expect(driver.timeframes).toContain('1h');
    expect(driver.timeframes).toContain('1d');
    expect(driver.timeframes).not.toContain('2h');

    const from = Date.parse('2026-10-02T13:00:00Z');
    const to = Date.parse('2026-10-02T20:00:00Z');
    const page = await driver.fetchBars({ ...request, tf: '1h', from, to, limit: 10 });
    expect(page.records).toHaveLength(1);
    expect(page.records[0]?.close).toBeCloseTo(100.5, 6);
    expect(page.nextFrom).toBe(Date.parse('2026-10-02T14:30:00Z'));
    expect(fake.calls[0]?.url).toContain('/historical-chart/1hour');
  });

  it('cost 按上游分块数计费(限速器要看见真实请求数)', () => {
    const driver = createFmpDriver(fakeHttp(() => ({ status: 200, body: [] })).http, {
      auth: fixedAuth(),
      now: () => NOW,
    });
    const oneDay = 86_400_000;
    expect(driver.limits.cost({ ...request, from: NOW - 400 * oneDay, to: NOW })).toBe(1);
    expect(driver.limits.cost({ ...request, from: NOW - 1200 * oneDay, to: NOW })).toBe(3);
  });

  it('打 EOD、裁窗口、跳过未收线的那根', async () => {
    const fake = fakeHttp(() => ({
      status: 200,
      body: [
        eodRow('2026-10-30', 10),
        eodRow('2026-10-29', 9),
      ],
    }));
    const driver = createFmpDriver(fake.http, { auth: fixedAuth(), now: () => NOW });
    const page = await driver.fetchBars(request);
    expect(page.records.map((one) => one.close)).toEqual([9, 10]);
    expect(fake.calls[0]?.url).toBe(
      `${API_BASE}/historical-price-eod/full?symbol=AAPL&from=2026-10-01&to=2026-10-30`,
    );
    expect(page.nextFrom).toBe(Date.parse('2026-10-31T00:00:00Z'));
    expect(page.records[1]).toMatchObject({ volume: 1_000, amount: 10_000 });
  });

  it('当天收盘前的那根不进湖(避免把还在形成的日线写进去)', async () => {
    const fake = fakeHttp(() => ({
      status: 200,
      body: [eodRow('2026-10-30', 10)],
    }));
    // 2026-10-30T20:30Z = 16:30 EDT,已收盘 → 应收;20:30 EST 之前都不会有 10-30 的 EOD。
    const driver = createFmpDriver(fake.http, {
      auth: fixedAuth(),
      now: () => Date.parse('2026-10-30T21:30:00Z'),
    });
    const page = await driver.fetchBars(request);
    expect(page.records).toHaveLength(1);
  });

  it('窗口内全未收线时返回空页且没有 nextFrom', async () => {
    const fake = fakeHttp(() => ({ status: 200, body: [eodRow('2026-10-30', 10)] }));
    const driver = createFmpDriver(fake.http, {
      auth: fixedAuth(),
      now: () => Date.parse('2026-10-30T12:00:00Z'),
    });
    const page = await driver.fetchBars(request);
    expect(page.records).toEqual([]);
    expect(page.nextFrom).toBeUndefined();
  });

  it('上游失败折成分类错误(402 → fatal,5xx → transient,429 → rate-limit)', async () => {
    const make = (status: number) => createFmpDriver(
      fakeHttp(() => ({ status, body: undefined })).http,
      { auth: fixedAuth(), now: () => NOW },
    );
    for (const [status, kind] of [[402, 'fatal'], [401, 'fatal'], [500, 'transient'], [429, 'rate-limit']] as const) {
      const error = await make(status).fetchBars(request).catch((one: unknown) => one);
      expect(classifyFmpLakeError(error), `HTTP ${status}`).toMatchObject({ kind });
    }
  });

  it('listInstruments 从目录建 instrument.json,身份是 venue/marketType/symbol', async () => {
    const fake = fakeHttp((url) => {
      if (url.endsWith('/stock-list')) {
        return { status: 200, body: [{ symbol: 'AAPL', companyName: 'Apple Inc.' }] };
      }
      if (url.endsWith('/etf-list')) return { status: 200, body: [{ symbol: 'VOO', name: 'Vanguard 500' }] };
      return { status: 404, body: undefined };
    });
    const driver = createFmpDriver(fake.http, { auth: fixedAuth(), now: () => NOW });
    const instruments = await driver.listInstruments();
    expect(instruments.map((one) => [one.venue, one.marketType, one.symbol])).toEqual([['fmp', 'stock', 'AAPL'], ['fmp', 'stock', 'VOO']]);
    expect(instruments[0]).toMatchObject({
      schemaVersion: 1,
      venue: 'fmp',
      marketType: 'stock',
      symbol: 'AAPL',
      status: 'TRADING',
      tickSize: 0.01,
    });
  });

  it('免费订阅下目录降级到活跃榜,listInstruments 仍然给出一份', async () => {
    const fake = fakeHttp((url) => {
      if (url.endsWith('/stock-list') || url.endsWith('/etf-list')) return { status: 402, body: 'Restricted' };
      return { status: 200, body: [activeRow('INTC')] };
    });
    const driver = createFmpDriver(fake.http, { auth: fixedAuth(), now: () => NOW });
    const instruments = await driver.listInstruments();
    expect(instruments.map((one) => one.symbol)).toEqual(['INTC']);
  });
});

describe('classifyFmpLakeError', () => {
  it('非本包异常按消息形状判 transient', () => {
    expect(classifyFmpLakeError(new Error('fetch failed'))).toEqual({ kind: 'transient' });
    expect(classifyFmpLakeError(new Error('上游请求超时(10000ms)'))).toEqual({ kind: 'transient' });
  });

  it('未知错误按 fatal(重试不会变)', () => {
    expect(classifyFmpLakeError(new Error('形状不对'))).toEqual({ kind: 'fatal' });
    expect(classifyFmpLakeError(new FmpError('upstream-error', 'x'))).toEqual({ kind: 'fatal' });
  });
});


describe('FMP 湖日历', () => {
  it('周末不排回填窗口，周一正常开盘', () => {
    const driver = createFmpDriver(fakeHttp(() => ({ status: 200, body: [] })).http, {
      auth: fixedAuth(), now: () => NOW,
    });
    const calendar = driver.calendar!;
    // 2026-11-14/15 是周六/周日（EST），都不该有窗口。
    expect(openRanges({ calendar }, {
      from: Date.parse('2026-11-14T00:00:00Z'),
      to: Date.parse('2026-11-16T00:00:00Z'),
    })).toEqual([]);
    // 2026-11-16 周一：09:30–16:00 America/New_York 一段。
    const monday = openRanges({ calendar }, {
      from: Date.parse('2026-11-16T00:00:00Z'),
      to: Date.parse('2026-11-17T00:00:00Z'),
    });
    expect(monday).toHaveLength(1);
  });
});
