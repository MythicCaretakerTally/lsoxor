// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createTushareCatalog } from '../src/host/catalog.ts';
import { classifyTushareError, TushareError } from '../src/host/errors.ts';
import { createTushareClient } from '../src/host/http.ts';
import { EXCHANGE_VENUES, type ExchangeVenue } from '../src/shared/descriptor.ts';
import { apiErrorEnvelope, okEnvelope, routedPort, type RecordedPort } from './helpers.ts';

/** 沪市 venue 声明。 */
const SH_VENUE: ExchangeVenue = EXCHANGE_VENUES.find((one) => one.exchange === 'SH')!;

/** `stock_basic` 的列。 */
const FIELDS = ['ts_code', 'symbol', 'name', 'area', 'industry', 'market', 'exchange', 'list_date'] as const;

/**
 * 造一个目录切面。
 * @param port - 假出站面。
 * @param venue - 哪个交易所（缺省沪市）。
 * @returns 切面。
 */
function catalogOf(port: RecordedPort, venue: ExchangeVenue = SH_VENUE) {
  const client = createTushareClient({});
  return createTushareCatalog({
    client,
    venue,
    environment: () => ({ TUSHARE_TOKEN: 'test-token-not-real' }),
  });
}

/** 一行的位置数组。 */
function row(tsCode: string, name: string, market = '主板', exchange = 'SSE'): unknown[] {
  return [tsCode, tsCode.slice(0, 6), name, '贵州', '白酒', market, exchange, '20010827'];
}

describe('tushare 目录（一个交易所一份）', () => {
  it('只问自己那一家，ticker 是裸码，同码去重', async () => {
    const port = routedPort({
      stock_basic: okEnvelope(FIELDS, [row('600519.SH', '贵州茅台'), row('600519.SH', '贵州茅台')]),
    });
    const rows = await catalogOf(port).list('stock', port);
    expect(rows.map((one) => one.ticker)).toEqual(['600519']);
    expect(rows[0]!.description).toBe('贵州茅台 · 主板');
    // 一次请求、只要 SSE 这一家（不再三家合并）。
    expect(port.calls).toHaveLength(1);
    expect(port.calls[0]!.params['exchange']).toBe('SSE');
    expect(port.calls[0]!.params['list_status']).toBe('L');
  });

  it('北交所 venue 用 BSE', async () => {
    const bj = EXCHANGE_VENUES.find((one) => one.exchange === 'BJ')!;
    const port = routedPort({ stock_basic: okEnvelope(FIELDS, [row('920982.BJ', '万达轴承', '北交所', 'BSE')]) });
    const rows = await catalogOf(port, bj).list('stock', port);
    expect(rows.map((one) => one.ticker)).toEqual(['920982']);
    expect(port.calls[0]!.params['exchange']).toBe('BSE');
  });

  it('串号的行被丢掉（沪市目录里不出现深市代码）', async () => {
    const port = routedPort({
      stock_basic: okEnvelope(FIELDS, [
        row('600519.SH', '贵州茅台'),
        row('000001.SZ', '平安银行', '主板', 'SZSE'),
        ['600519', '600519', '坏行', '', '', '', '', ''],
      ]),
    });
    const rows = await catalogOf(port).list('stock', port);
    expect(rows.map((one) => one.ticker)).toEqual(['600519']);
  });

  it('权限不足时说清是哪个接口、要多少积分', async () => {
    const port = routedPort({ stock_basic: apiErrorEnvelope(2002, '抱歉，您没有访问该接口的权限') });
    const error = await catalogOf(port).list('stock', port).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TushareError);
    expect((error as TushareError).message).toContain('权限');
    expect((error as TushareError).message).toContain('2000 积分');
  });

  it('限流折成 rate-limited（不变成 502）', async () => {
    const port = routedPort({ stock_basic: apiErrorEnvelope(40203, '抱歉，您每分钟最多访问该接口50次') });
    const error = await catalogOf(port).list('stock', port).catch((caught: unknown) => caught);
    expect(classifyTushareError(error)).toBe('rate-limited');
  });

  it('只有 stock 一个市场；别的市场是 not-covered', async () => {
    const port = routedPort({ stock_basic: okEnvelope(FIELDS, []) });
    const error = await catalogOf(port).list('etf', port).catch((caught: unknown) => caught);
    expect(classifyTushareError(error)).toBe('not-covered');
  });

  it('没有 Token 时不发请求', async () => {
    const port = routedPort({ stock_basic: okEnvelope(FIELDS, []) });
    const client = createTushareClient({});
    const catalog = createTushareCatalog({ client, venue: SH_VENUE, environment: () => ({}) });
    const error = await catalog.list('stock', port).catch((caught: unknown) => caught);
    expect((error as TushareError).message).toContain('TUSHARE_TOKEN');
    expect(port.calls).toHaveLength(0);
  });
});
