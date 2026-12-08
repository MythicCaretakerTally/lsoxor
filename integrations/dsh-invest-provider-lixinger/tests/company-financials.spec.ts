// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `lixinger:company-financials`：年报财务指标（嵌套结构 + 按财报口径挑指标）。
 *
 * @module tests/company-financials
 */

import { describe, expect, it } from 'vitest';
import { COMPANY_FINANCIALS_DATASET } from '../src/shared/dataset.ts';
import { bodyOf, fakePort, providerOf, read } from './helpers.ts';

/** 上游的年报行（嵌套结构，比率是 0–1）。 */
function yearRow(year: number, values: { toi: number; np: number; gm: number }) {
  return {
    date: `${year}-12-31T00:00:00+08:00`,
    reportType: 'annual_report',
    standardDate: `${year}-12-31T00:00:00+08:00`,
    y: {
      bs: { tl_ta_r: { t: 0.1642 } },
      ps: {
        toi: { t: values.toi },
        gp_m: { t: values.gm },
        npatoshopc: { t: values.np },
        npadnrpatoshaopc: { t: values.np - 100 },
        wroe: { t: 0.3253 },
        beps: { t: 65.66 },
      },
      cfs: { ncffoa: { t: 61522204989 } },
    },
    stockCode: '600519',
  };
}

/** 基础信息 + 财报两段响应。 */
function twoStep(info: unknown, rows: unknown) {
  return fakePort((url) => (
    url.endsWith('/company')
      ? { status: 200, body: { code: 1, data: info } }
      : { status: 200, body: { code: 1, data: rows } }
  ));
}

const INFO = { stockCode: '600519', fsTableType: 'non_financial', name: '贵州茅台' };

describe('lixinger:company-financials', () => {
  it('非金融口径带上毛利率；嵌套指标解析成行，按报告期从新到旧', async () => {
    const { port, calls } = twoStep([INFO], [yearRow(2024, { toi: 174144069958, np: 86228146422, gm: 0.9193 }), yearRow(2025, { toi: 172054171891, np: 82320067102, gm: 0.9118 })]);
    const payload = await read(providerOf(COMPANY_FINANCIALS_DATASET), { ticker: '600519' }, port);

    expect(calls[0]?.url).toBe('https://open.lixinger.com/api/cn/company');
    expect(calls[1]?.url).toBe('https://open.lixinger.com/api/cn/company/fs/non_financial');
    const body = bodyOf(calls[1]);
    expect(body['stockCodes']).toEqual(['600519']);
    // 不能用 limit：它作用在聚合前的报告行上，y 粒度只剩 1 期。
    expect(body['limit']).toBeUndefined();
    expect(body['metricsList']).toEqual(expect.arrayContaining([
      'y.ps.toi.t',
      'y.ps.gp_m.t',
      'y.ps.wroe.t',
      'y.ps.npadnrpatoshaopc.t',
    ]));

    expect(payload).toEqual({
      market: 'cn',
      ticker: '600519',
      name: '贵州茅台',
      fsTableType: 'non_financial',
      rows: [
        {
          period: '2025-12-31',
          reportType: 'annual_report',
          revenue: 172054171891,
          netProfit: 82320067102,
          netProfitDeducted: 82320067002,
          grossMarginPercent: 91.18,
          roePercent: 32.53,
          debtRatioPercent: 16.42,
          eps: 65.66,
          operatingCashFlow: 61522204989,
        },
        expect.objectContaining({ period: '2024-12-31', revenue: 174144069958 }),
      ],
    });
  });

  it('银行/证券没有毛利率：指标列表里不带 gp_m，端点换成 bank', async () => {
    const { port, calls } = twoStep([{ ...INFO, stockCode: '600036', fsTableType: 'bank' }], []);
    const payload = await read(providerOf(COMPANY_FINANCIALS_DATASET), { ticker: '600036' }, port);

    expect(calls[1]?.url).toBe('https://open.lixinger.com/api/cn/company/fs/bank');
    const metrics = bodyOf(calls[1])['metricsList'] as readonly string[];
    expect(metrics).not.toContain('y.ps.gp_m.t');
    expect(payload).toEqual({
      market: 'cn',
      ticker: '600036',
      name: '贵州茅台',
      fsTableType: 'bank',
      rows: [],
    });
  });

  it('港股/美股：不带 ROE（境外没有该指标），端点走 /api/hk|us', async () => {
    for (const [market, code, segment, api] of [
      ['hk', '00700', 'non_financial', 'hk'],
      ['us', 'AAPL', 'non_financial', 'us'],
    ] as const) {
      const { port, calls } = twoStep([{ stockCode: code, fsTableType: segment, name: 'x' }], []);
      await read(providerOf(COMPANY_FINANCIALS_DATASET), { market, ticker: code }, port);
      expect(calls[1]?.url).toBe(`https://open.lixinger.com/api/${api}/company/fs/${segment}`);
      const metrics = bodyOf(calls[1])['metricsList'] as readonly string[];
      expect(metrics).not.toContain('y.ps.wroe.t');
      // 扣非净利润同样是 A 股口径专属。
      expect(metrics).not.toContain('y.ps.npadnrpatoshaopc.t');
      // 非金融口径仍然有毛利率。
      expect(metrics).toContain('y.ps.gp_m.t');
    }
  });

  it('认不出的财报类型是 not-covered，只查一次基础信息', async () => {
    const { port, calls } = twoStep([{ ...INFO, fsTableType: 'hybrid' }], []);
    await expect(read(providerOf(COMPANY_FINANCIALS_DATASET), { ticker: '600519' }, port))
      .rejects.toMatchObject({ code: 'not-covered' });
    expect(calls).toHaveLength(1);
  });

  it('坏代码是 bad-args', async () => {
    const { port } = twoStep([INFO], []);
    await expect(read(providerOf(COMPANY_FINANCIALS_DATASET), { ticker: '60051' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
  });
});
