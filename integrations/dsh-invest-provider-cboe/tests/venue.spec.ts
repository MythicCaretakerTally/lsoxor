import { describe, expect, it } from 'vitest';
import { cboeHistoryFacet } from '../src/host/venue.ts';
import { CboeError } from '../src/host/errors.ts';
import { fakePort, queryOf } from './helpers.ts';

/** 四个交易日的 VIX 文件（形状与真实文件一致）。 */
const CSV = [
  'DATE,OPEN,HIGH,LOW,CLOSE',
  '03/12/2020,50.000000,60.000000,49.000000,55.000000',
  '03/13/2020,55.000000,70.000000,54.000000,60.000000',
  '03/16/2020,57.830000,83.560000,57.830000,82.690000',
  '03/17/2020,82.690000,84.710000,72.480000,75.910000',
].join('\n');

const D12 = Date.UTC(2020, 2, 12);
const D17 = Date.UTC(2020, 2, 17);

/** 直接拿切面读一次。 */
async function read(
  respond: (url: string) => { readonly status: number; readonly body: unknown } = () => ({ status: 200, body: CSV }),
  extra: Parameters<typeof queryOf>[1] = {},
  symbol = 'VIX',
) {
  const port = fakePort(respond);
  const facet = cboeHistoryFacet();
  const page = await facet.fetch(queryOf(symbol, extra), port);
  return { page, port, facet };
}

describe('cboe history caps', () => {
  it('只有日线、单页 5000、不复权、美股指数平面', async () => {
    const { facet } = await read();
    expect(facet.caps).toEqual({
      timeframes: ['1d'],
      pageSize: 5000,
      adjust: ['none'],
      planes: { stock: 'index:us' },
    });
  });
});

describe('cboe history 分页契约', () => {
  it('请求窗口的尾部 limit 根，升序，volume 为 0', async () => {
    const { page } = await read(() => ({ status: 200, body: CSV }), { from: D12, to: D17, limit: 2 });
    expect(page.bars.map((bar) => bar.close)).toEqual([82.69, 75.91]);
    expect(page.bars.map((bar) => bar.eventTime)).toEqual([Date.UTC(2020, 2, 16), D17]);
    expect(page.bars[0]).toEqual({
      eventTime: Date.UTC(2020, 2, 16),
      open: 57.83,
      high: 83.56,
      low: 57.83,
      close: 82.69,
      volume: 0,
    });
  });

  it('裁到 [from, to] 闭区间', async () => {
    const { page } = await read(
      () => ({ status: 200, body: CSV }),
      { from: Date.UTC(2020, 2, 13), to: Date.UTC(2020, 2, 16) },
    );
    expect(page.bars.map((bar) => bar.close)).toEqual([60, 82.69]);
  });

  it('窗口里没有交易日是合法空页，不抛错', async () => {
    const { page } = await read(() => ({ status: 200, body: CSV }), { from: Date.UTC(2000, 0, 1), to: Date.UTC(2000, 0, 31) });
    expect(page.bars).toEqual([]);
  });

  it('同一交易日重复时保留最后一条', async () => {
    const duplicated = `${CSV}\n03/17/2020,1.000000,2.000000,0.500000,1.500000`;
    const { page } = await read(() => ({ status: 200, body: duplicated }), { to: D17, limit: 1 });
    expect(page.bars).toHaveLength(1);
    expect(page.bars[0]!.close).toBe(1.5);
  });

  it('没有 from / to 时给全量；limit 取尾部', async () => {
    const { page } = await read(() => ({ status: 200, body: CSV }), { limit: 3 });
    expect(page.bars).toHaveLength(3);
    expect(page.bars[2]!.close).toBe(75.91);
  });
});

describe('cboe history 请求与错误', () => {
  it('打 cdn-api 主机上的 VIX_History.csv，并带 UA', async () => {
    const { port } = await read();
    expect(port.calls[0]!.url).toBe('https://cdn-api.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv');
    expect(port.calls[0]!.headers?.['user-agent']).toContain('dsh-invest-provider-cboe');
  });

  it('白名单：大小写不敏感，六个代码都能读', async () => {
    const capital = ['VIX', 'VIX9D', 'VIX1D', 'VIX3M', 'VVIX', 'SKEW'] as const;
    for (const symbol of [...capital, 'vix']) {
      const { port } = await read(undefined, {}, symbol);
      expect(port.calls[0]!.url).toContain(`${symbol.toUpperCase()}_History.csv`);
    }
  });

  it('白名单外的代码是 not-covered，且不打网络', async () => {
    const port = fakePort(() => ({ status: 200, body: CSV }));
    const error = await cboeHistoryFacet()
      .fetch(queryOf('SPX'), port)
      .catch((one: unknown) => one);
    expect(error).toBeInstanceOf(CboeError);
    expect((error as CboeError).code).toBe('not-covered');
    expect(port.calls).toEqual([]);
  });

  it('非日线周期是 not-covered', async () => {
    const port = fakePort(() => ({ status: 200, body: CSV }));
    const error = await cboeHistoryFacet()
      .fetch({ ...queryOf('VIX'), series: { ...queryOf('VIX').series, timeframe: '1m' } }, port)
      .catch((one: unknown) => one);
    expect((error as CboeError).code).toBe('not-covered');
  });

  it('404 → not-covered，429 → rate-limited，其它非 2xx → upstream-error', async () => {
    const cases = [
      [404, 'not-covered'],
      [429, 'rate-limited'],
      [500, 'upstream-error'],
      [403, 'upstream-error'],
    ] as const;
    for (const [status, code] of cases) {
      const facet = cboeHistoryFacet();
      const error = await facet.fetch(queryOf('VIX'), fakePort(() => ({ status, body: 'x' })))
        .catch((one: unknown) => one);
      expect((error as CboeError).code).toBe(code);
      expect(facet.classifyError!(error)).toBe(code);
    }
  });

  it('HTML 错误页 / 非字符串响应是 upstream-error', async () => {
    for (const body of ['<html>blocked</html>', { error: 'nope' }]) {
      const facet = cboeHistoryFacet();
      const error = await facet.fetch(queryOf('VIX'), fakePort(() => ({ status: 200, body })))
        .catch((one: unknown) => one);
      expect((error as CboeError).code).toBe('upstream-error');
    }
  });
});
