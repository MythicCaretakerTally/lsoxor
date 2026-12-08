/**
 * `lixinger:index-fundamental`：指数估值与 10 年分位。
 *
 * @module tests/index-fundamental
 */

import { describe, expect, it } from 'vitest';
import { INDEX_FUNDAMENTAL_DATASET } from '../src/shared/dataset.ts';
import { FIXED_NOW, bodyOf, fakePort, providerOf, read } from './helpers.ts';

/** 一份上游响应（真实字段名，数值取自 2026-11-20 的实测）。 */
const ROW = {
  date: '2026-11-20T00:00:00+08:00',
  'pe_ttm.mcw': 13.527428413432203,
  'pe_ttm.y10.mcw.cvpos': 0.6733937397034596,
  'pe_ttm.y5.mcw.cvpos': 0.7572254335260116,
  'pb.mcw': 1.3395781473143795,
  'pb.y10.mcw.cvpos': 0.214168039538715,
  'ps_ttm.mcw': 1.4545955829010109,
  'dyr.mcw': 0.02971195947990756,
  'dyr.y10.mcw.cvpos': 0.6911037891268533,
  mc: 64701742815683.89,
  cp: 3954.57,
  cpc: -0.007596289938868306,
  stockCode: '000300',
};

describe('lixinger:index-fundamental', () => {
  it('要 10 年/5 年分位；日期窗口是北京时间的最近 30 天 + limit 1', async () => {
    const { port, calls } = fakePort(() => ({ status: 200, body: { code: 1, data: [ROW] } }));
    const payload = await read(providerOf(INDEX_FUNDAMENTAL_DATASET), { index: '000300' }, port);

    expect(calls[0]?.url).toBe('https://open.lixinger.com/api/cn/index/fundamental');
    expect(calls[0]?.init?.method).toBe('POST');
    const body = bodyOf(calls[0]);
    expect(body['stockCodes']).toEqual(['000300']);
    expect(body['endDate']).toBe('2026-11-20');
    expect(body['startDate']).toBe('2026-10-21');
    expect(body['limit']).toBe(1);
    expect(body['metricsList']).toEqual(expect.arrayContaining([
      'pe_ttm.mcw',
      'pe_ttm.y10.mcw.cvpos',
      'pe_ttm.y5.mcw.cvpos',
      'pb.y10.mcw.cvpos',
      'dyr.y10.mcw.cvpos',
    ]));
    // 分位点不能写成 `pe_ttm.mcw.cvpos`（上游 400：invalid price metrics）。
    expect(body['metricsList']).not.toContain('pe_ttm.mcw.cvpos');

    expect(payload).toEqual({
      market: 'cn',
      index: '000300',
      asOf: '2026-11-20',
      peTtm: ROW['pe_ttm.mcw'],
      peTtmPercentile10y: 67.34,
      peTtmPercentile5y: 75.72,
      pb: ROW['pb.mcw'],
      pbPercentile10y: 21.42,
      psTtm: ROW['ps_ttm.mcw'],
      dividendYieldPercent: 2.97,
      dividendYieldPercentile10y: 69.11,
      marketCap: ROW.mc,
      close: 3954.57,
      changePercent: -0.76,
    });
  });

  it('窗口里没有交易日 → 只回显身份，不算错误', async () => {
    const { port } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await expect(read(providerOf(INDEX_FUNDAMENTAL_DATASET), { index: '000688' }, port))
      .resolves.toEqual({ market: 'cn', index: '000688' });
  });

  it('缺字段不补 0；返回了别的指数是 upstream-error', async () => {
    const partial = fakePort(() => ({
      status: 200,
      body: { code: 1, data: [{ date: '2026-11-20T00:00:00+08:00', 'pe_ttm.mcw': 12.1, stockCode: '000300' }] },
    }));
    await expect(read(providerOf(INDEX_FUNDAMENTAL_DATASET), { index: '000300' }, partial.port))
      .resolves.toEqual({ market: 'cn', index: '000300', asOf: '2026-11-20', peTtm: 12.1 });

    const wrong = fakePort(() => ({ status: 200, body: { code: 1, data: [{ ...ROW, stockCode: '000905' }] } }));
    await expect(read(providerOf(INDEX_FUNDAMENTAL_DATASET), { index: '000300' }, wrong.port))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });

  it('参数与限速：坏代码是 bad-args，429 是 rate-limited', async () => {
    const { port } = fakePort(() => ({ status: 429, body: {} }));
    await expect(read(providerOf(INDEX_FUNDAMENTAL_DATASET), { index: 'abc' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
    await expect(read(providerOf(INDEX_FUNDAMENTAL_DATASET), { index: '000300' }, port))
      .rejects.toMatchObject({ code: 'rate-limited' });
  });

  it('港股/美股走各自的 /index/fundamental 端点，指标仍是 mcw 口径', async () => {
    for (const [market, code, api] of [
      ['hk', 'hsi', 'hk'],
      ['us', '.inx', 'us'],
    ] as const) {
      const { port, calls } = fakePort(() => ({
        status: 200,
        body: { code: 1, data: [{ ...ROW, stockCode: code.toUpperCase() }] },
      }));
      const payload = await read(
        providerOf(INDEX_FUNDAMENTAL_DATASET),
        { market, index: code },
        port,
      );
      expect(calls[0]?.url).toBe(`https://open.lixinger.com/api/${api}/index/fundamental`);
      const body = bodyOf(calls[0]);
      expect(body['stockCodes']).toEqual([code.toUpperCase()]);
      expect(body['metricsList']).toContain('pe_ttm.y10.mcw.cvpos');
      expect(payload).toMatchObject({ market, index: code.toUpperCase(), peTtm: ROW['pe_ttm.mcw'] });
    }
  });

  it('分位点用固定时钟算窗口（不是进程本地时区）', async () => {
    // 北京 2026-11-21 00:30 = UTC 2026-11-20 16:30；直接切 ISO 会得到 11-20。
    const lateNight = Date.UTC(2026, 10, 20, 16, 30, 0);
    const { port, calls } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await read(
      providerOf(INDEX_FUNDAMENTAL_DATASET, { now: () => lateNight }),
      { index: '000300' },
      port,
    );
    expect(bodyOf(calls[0])['endDate']).toBe('2026-11-21');
    expect(FIXED_NOW).toBeLessThan(lateNight);
  });
});
