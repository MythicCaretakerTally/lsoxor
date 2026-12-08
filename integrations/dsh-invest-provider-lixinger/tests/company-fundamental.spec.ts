/**
 * `lixinger:company-fundamental`：个股估值与 10 年分位。
 *
 * 三条主判据：先查 `fsTableType` 再选端点（银行股不能走非金融口径）、
 * 分位点/股息率折成百分数、缺字段不补 0。
 *
 * @module tests/company-fundamental
 */

import { describe, expect, it } from 'vitest';
import { COMPANY_FUNDAMENTAL_DATASET } from '../src/shared/dataset.ts';
import { bodyOf, fakePort, providerOf, read } from './helpers.ts';

/** 上游的两段响应：基础信息 → 估值。 */
function twoStep(info: unknown, rows: unknown) {
  return fakePort((url) => (
    url.endsWith('/company')
      ? { status: 200, body: { code: 1, data: info } }
      : { status: 200, body: { code: 1, data: rows } }
  ));
}

const INFO_ROW = {
  stockCode: '600519',
  exchange: 'sh',
  areaCode: 'cn',
  fsTableType: 'non_financial',
  name: '贵州茅台',
};

const VALUATION_ROW = {
  date: '2026-11-20T00:00:00+08:00',
  dyr: 0.035,
  mc: 1857308738685.75,
  pb: 6.8484,
  pe_ttm: 22.6058,
  ps_ttm: 10.6476,
  sp: 1485.75,
  stockCode: '600519',
  'pe_ttm.y10.cvpos': 0.1985,
  'pb.y10.cvpos': 0.0931,
  'dyr.y10.cvpos': 0.8196,
};

describe('lixinger:company-fundamental', () => {
  it('先查 fsTableType 再打对应的估值端点', async () => {
    const { port, calls } = twoStep([INFO_ROW], [VALUATION_ROW]);
    const payload = await read(providerOf(COMPANY_FUNDAMENTAL_DATASET), { ticker: '600519' }, port);

    expect(calls.map((one) => one.url)).toEqual([
      'https://open.lixinger.com/api/cn/company',
      'https://open.lixinger.com/api/cn/company/fundamental/non_financial',
    ]);
    expect(bodyOf(calls[0])['stockCodes']).toEqual(['600519']);
    const body = bodyOf(calls[1]);
    expect(body['stockCodes']).toEqual(['600519']);
    expect(body['endDate']).toBe('2026-11-20');
    expect(body['limit']).toBe(1);
    expect(body['metricsList']).toEqual(expect.arrayContaining(['pe_ttm', 'pe_ttm.y10.cvpos']));

    expect(payload).toEqual({
      market: 'cn',
      ticker: '600519',
      name: '贵州茅台',
      fsTableType: 'non_financial',
      asOf: '2026-11-20',
      peTtm: 22.6058,
      peTtmPercentile10y: 19.85,
      pb: 6.8484,
      pbPercentile10y: 9.31,
      psTtm: 10.6476,
      dividendYieldPercent: 3.5,
      dividendYieldPercentile10y: 81.96,
      marketCap: 1857308738685.75,
      price: 1485.75,
    });
  });

  it('银行股走 bank 端点（口径错不会报错，所以这条必须有）', async () => {
    const { port, calls } = twoStep([{ ...INFO_ROW, stockCode: '600036', fsTableType: 'bank' }], []);
    await read(providerOf(COMPANY_FUNDAMENTAL_DATASET), { ticker: '600036' }, port);
    expect(calls[1]?.url).toBe('https://open.lixinger.com/api/cn/company/fundamental/bank');
  });

  it('认不出的财报类型是 not-covered，不猜口径', async () => {
    const { port, calls } = twoStep([{ ...INFO_ROW, fsTableType: 'hybrid' }], []);
    await expect(read(providerOf(COMPANY_FUNDAMENTAL_DATASET), { ticker: '600519' }, port))
      .rejects.toMatchObject({ code: 'not-covered' });
    expect(calls).toHaveLength(1);
  });

  it('上游没有这只股票的基础信息是 not-covered', async () => {
    const { port } = twoStep([], []);
    await expect(read(providerOf(COMPANY_FUNDAMENTAL_DATASET), { ticker: '999999' }, port))
      .rejects.toMatchObject({ code: 'not-covered' });
  });

  it('窗口里没有交易日 → 回显身份与名称', async () => {
    const { port } = twoStep([INFO_ROW], []);
    await expect(read(providerOf(COMPANY_FUNDAMENTAL_DATASET), { ticker: '600519' }, port))
      .resolves.toEqual({
        market: 'cn',
        ticker: '600519',
        name: '贵州茅台',
        fsTableType: 'non_financial',
      });
  });

  it('港股：5 位补零，走 /api/hk 端点', async () => {
    const { port, calls } = twoStep(
      [{ stockCode: '00700', fsTableType: 'non_financial', name: '腾讯控股' }],
      [{ ...VALUATION_ROW, stockCode: '00700', pe_ttm: 11.33 }],
    );
    const payload = await read(
      providerOf(COMPANY_FUNDAMENTAL_DATASET),
      { market: 'hk', ticker: '700' },
      port,
    );
    expect(calls.map((one) => one.url)).toEqual([
      'https://open.lixinger.com/api/hk/company',
      'https://open.lixinger.com/api/hk/company/fundamental/non_financial',
    ]);
    expect(bodyOf(calls[0])['stockCodes']).toEqual(['00700']);
    expect(payload).toMatchObject({ market: 'hk', ticker: '00700', peTtm: 11.33 });
  });

  it('美股：代码大写，走 /api/us 端点', async () => {
    const { port, calls } = twoStep(
      [{ stockCode: 'AAPL', fsTableType: 'non_financial', name: '苹果' }],
      [{ ...VALUATION_ROW, stockCode: 'AAPL', pe_ttm: 38.39 }],
    );
    const payload = await read(
      providerOf(COMPANY_FUNDAMENTAL_DATASET),
      { market: 'us', ticker: 'aapl' },
      port,
    );
    expect(calls[1]?.url).toBe('https://open.lixinger.com/api/us/company/fundamental/non_financial');
    expect(bodyOf(calls[0])['stockCodes']).toEqual(['AAPL']);
    expect(payload).toMatchObject({ market: 'us', ticker: 'AAPL', peTtm: 38.39 });
  });

  it('market 不认识是 bad-args', async () => {
    const { port } = twoStep([INFO_ROW], []);
    await expect(read(providerOf(COMPANY_FUNDAMENTAL_DATASET), { market: 'jp', ticker: '7203' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
  });

  it('不是 6 位代码是 bad-args；缺 Token 是 unconfigured', async () => {
    const { port } = twoStep([INFO_ROW], []);
    await expect(read(providerOf(COMPANY_FUNDAMENTAL_DATASET), { ticker: '60051' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
    await expect(read(
      providerOf(COMPANY_FUNDAMENTAL_DATASET, { environment: () => ({}) }),
      { ticker: '600519' },
      port,
    )).rejects.toMatchObject({ code: 'unconfigured' });
  });
});
