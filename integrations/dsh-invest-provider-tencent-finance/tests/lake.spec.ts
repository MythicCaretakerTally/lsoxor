/**
 * 行情湖驱动:只回填日线,只存已收线的 bar,目录与图表同一份。
 * @module tests/lake
 */

import { describe, expect, it } from 'vitest';
import type { BarRequest, FetchJson } from 'dsh-invest';
import { DAILY_BASE_URL } from '../src/shared/descriptor.ts';
import { marketOfDriver } from '../../../packages/dsh-invest/src/host/lake/market.ts';
import { LAKE_CALENDAR, createTencentStockDriver, tencentDailyUrl } from '../src/host/lake.ts';

/** 一根日线:腾讯顺序是 [date, open, close, high, low, volume]。 */
function day(date: string, open = '10.00', close = '11.00', high = '12.00', low = '9.00', volume = '100'): string[] {
  return [date, open, close, high, low, volume];
}

/** 包一层腾讯信封。 */
function envelope(symbol: string, rows: unknown[]): unknown {
  return { code: 0, data: { [symbol]: { qfqday: rows } } };
}

/** 一次日线请求。 */
const request: BarRequest = {
  venue: 'tencent',
  marketType: 'stock',
  symbol: '600519',
  kind: 'trade',
  tf: '1d',
  from: Date.parse('2026-10-18T00:00:00Z'),
  to: Date.parse('2026-10-21T00:00:00Z'),
  limit: 100,
};

/** 一个只会回一页目录的假出站面。 */
function catalogHttp(): FetchJson {
  return async () => ({
    status: 200,
    body: {
      code: 0,
      data: {
        total: 2,
        rank_list: [
          { code: 'sh600519', name: '贵州茅台', stock_type: 'GP-A' },
          { code: 'sz000001', name: '平安银行', stock_type: 'GP-A' },
        ],
      },
    },
  });
}

describe('createTencentStockDriver', () => {
  it('声明 tencent / stock / trade,权重保守', () => {
    const driver = createTencentStockDriver(catalogHttp());
    expect(driver.id).toBe('tencent');
    expect(driver.marketTypes).toEqual(['stock']);
    expect(driver.kinds).toEqual(['trade']);
    // 湖只回填日线；/markets 从 driver 读周期，不能显示核心默认的 11 档。
    expect(driver.timeframes).toEqual(['1d']);
    expect(marketOfDriver(driver, 'stock').timeframes).toEqual(['1d']);
    expect(driver.limits.weightPerMinute).toBe(20);
    expect(driver.limits.cost(request)).toBe(1);
    // 480 天≈320 个交易日，正好一页；十年只需 8 个窗口。
    expect(driver.limits.maxWindowMs).toBe(480 * 86_400_000);
    // 空窗口是确定没有交易；上游从首根 bar 开始返回，首根之前也确定没有数据。
    expect(driver.emptyIsVerified).toBe(true);
    expect(driver.startsAtFirstBar).toBe(true);
    const market = marketOfDriver(driver, 'stock');
    expect(market.maxWindowMs).toBe(480 * 86_400_000);
  });

  it('日线湖日历：整日 session，周末和 A 股假日都算休市', () => {
    const driver = createTencentStockDriver(catalogHttp());
    expect(driver.calendar?.timezone).toBe('UTC');
    expect(driver.calendar?.sessions).toEqual([{ open: '00:00', close: '24:00' }]);
    // 2026-10-10 是周六，2026-10-01 是国庆假日；10-08 是正常交易日。
    expect(driver.calendar?.holidays).toContain('2026-10-10');
    expect(driver.calendar?.holidays).toContain('2026-10-01');
    expect(driver.calendar?.holidays).not.toContain('2026-10-08');
    expect(driver.calendar?.holidays).toContain('2026-11-07');
  });

  it('目录 → instrument.json,标的是裸代码', async () => {
    const driver = createTencentStockDriver(catalogHttp());
    expect(await driver.listInstruments()).toEqual([
      {
        schemaVersion: 1,
        venue: 'tencent',
        marketType: 'stock',
        symbol: '600519',
        status: 'TRADING',
        name: '贵州茅台',
        tickSize: 0.01,
        listings: [{ validFrom: 0 }],
      },
      {
        schemaVersion: 1,
        venue: 'tencent',
        marketType: 'stock',
        symbol: '000001',
        status: 'TRADING',
        name: '平安银行',
        tickSize: 0.01,
        listings: [{ validFrom: 0 }],
      },
    ]);
  });

  it('目录请求失败时抛出可分类的错误', async () => {
    const driver = createTencentStockDriver(async () => ({ status: 503, body: undefined }));
    await expect(driver.listInstruments()).rejects.toSatisfy((error: unknown) => (
      (error as { status?: number }).status === 503
    ));
  });
});

describe('fetchBars', () => {
  it('日线请求带 WAF 需要的 UA / Referer', async () => {
    const headers: Array<Record<string, string> | undefined> = [];
    const driver = createTencentStockDriver(async (_url, init) => {
      headers.push(init?.headers);
      return {
        status: 200,
        body: envelope('sh600519', [day('2026-10-19')]),
      };
    }, () => Date.parse('2026-10-22T00:00:00Z'));
    await driver.fetchBars(request);
    expect(headers[0]).toMatchObject({
      'user-agent': expect.stringContaining('dsh-invest-provider-tencent-finance'),
      referer: 'https://gu.qq.com/',
    });
  });

  it('只发日线请求,并把响应映射成 Bar', async () => {
    const urls: string[] = [];
    const driver = createTencentStockDriver(async (url) => {
      urls.push(url);
      return {
        status: 200,
        body: envelope('sh600519', [
          day('2026-10-19', '1322.50', '1324.97', '1348.60', '1321.00', '39729'),
          day('2026-10-20', '1321.01', '1331.88', '1335.00', '1316.14', '34136'),
        ]),
      };
    }, () => Date.parse('2026-10-21T00:00:00Z'));

    const page = await driver.fetchBars(request);
    expect(urls).toEqual([tencentDailyUrl('sh600519', request.from, request.to, 100)]);
    expect(urls[0]).toContain('param=sh600519,day,2026-10-18,2026-10-21,100,qfq');
    expect(page.records).toHaveLength(2);
    expect(page.records[0]).toMatchObject({ open: 1322.5, high: 1348.6, low: 1321, close: 1324.97, volume: 39729 });
    expect(page.records[0]?.eventTime).toBe(Date.parse('2026-10-19T00:00:00Z'));
    expect(page.records[0]?.amount).toBeCloseTo(39729 * 100 * 1324.97);
    expect(page.nextFrom).toBe(Date.parse('2026-10-21T00:00:00Z'));
  });

  it('当天未收盘的 bar 不进湖;15:00 收盘后进', async () => {
    const body = envelope('sh600519', [
      day('2026-10-19', '1', '2'),
      day('2026-10-20', '1', '3'),
    ]);
    const http: FetchJson = async () => ({ status: 200, body });
    const before = createTencentStockDriver(http, () => Date.parse('2026-10-20T06:00:00Z'));
    const after = createTencentStockDriver(http, () => Date.parse('2026-10-20T07:00:00Z'));
    expect((await before.fetchBars(request)).records.map((one) => one.close)).toEqual([2]);
    expect((await after.fetchBars(request)).records.map((one) => one.close)).toEqual([2, 3]);
  });

  it('只保留请求区间内的 bar(上游 count 只是提示)', async () => {
    const driver = createTencentStockDriver(async () => ({
      status: 200,
      body: envelope('sh600519', [
        day('2026-10-16', '1', '1'),
        day('2026-10-19', '1', '2'),
        day('2026-10-22', '1', '9'),
      ]),
    }), () => Date.parse('2026-10-23T00:00:00Z'));
    const page = await driver.fetchBars(request);
    expect(page.records.map((one) => one.close)).toEqual([2]);
  });

  it('分钟周期直接报错,不安静地拉最新一段', async () => {
    const driver = createTencentStockDriver(catalogHttp());
    await expect(driver.fetchBars({ ...request, tf: '5m' })).rejects.toThrow(/只支持日线/);
    await expect(driver.fetchBars({ ...request, kind: 'markPrice' })).rejects.toThrow(/只支持 trade/);
    await expect(driver.fetchBars({ ...request, symbol: 'BTCUSDT' })).rejects.toThrow(/不是 A 股/);
  });

  it('空数组是空页;上游不认识的代码才是失败', async () => {
    /*
     * 湖也会请求上市前的窗口(新股回填),`qfqday: []` 是正常终止条件。上游用
     * `qt[symbol]` 是空数组明确说"没这个代码"时才该是失败。
     */
    const driver = createTencentStockDriver(async () => ({ status: 200, body: envelope('sh600519', []) }), () => 0);
    const page = await driver.fetchBars(request);
    expect(page).toEqual({ records: [] });

    const unknown = createTencentStockDriver(async () => ({
      status: 200,
      body: { code: 0, data: { sh600519: { qfqday: [], qt: { sh600519: [] } } } },
    }), () => 0);
    await expect(unknown.fetchBars(request)).rejects.toThrow(/代码可能不存在/);
  });
});

describe('lake calendar', () => {
  it('覆盖 2016–2030：历史国庆/春节与周末都休市', () => {
    expect(LAKE_CALENDAR.holidays).toEqual(expect.arrayContaining([
      '2016-10-03', '2022-10-03', '2022-10-07', '2023-01-23',
    ]));
    // 周末由生成器补进来，2016 也要在。
    expect(LAKE_CALENDAR.holidays).toContain('2016-01-02');
  });
});

describe('classifyTencentLakeError', () => {
  it('429/501/403/412 → rate-limit,其余 5xx/超时 → transient,其余 fatal', () => {
    const driver = createTencentStockDriver(catalogHttp());
    expect(driver.classifyError(Object.assign(new Error('x'), { status: 429 })))
      .toEqual({ kind: 'rate-limit', retryAfterMs: 60_000 });
    // WAF 挡入口：按限流长退避，别每拍重试把封禁拖长。
    expect(driver.classifyError(Object.assign(new Error('x'), { status: 501 })))
      .toEqual({ kind: 'rate-limit', retryAfterMs: 300_000 });
    expect(driver.classifyError(Object.assign(new Error('x'), { status: 503 }))).toEqual({ kind: 'transient' });
    expect(driver.classifyError(new Error('上游请求超时(10000ms)'))).toEqual({ kind: 'transient' });
    expect(driver.classifyError(new Error('坏形状'))).toEqual({ kind: 'fatal' });
  });
});
