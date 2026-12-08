// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `lixinger:fund-profile` 与 `lixinger:fund-net-value`：基金资料与净值序列。
 *
 * @module tests/fund
 */

import { describe, expect, it } from 'vitest';
import { FUND_NET_VALUE_DATASET, FUND_PROFILE_DATASET } from '../src/shared/dataset.ts';
import { bodyOf, fakePort, providerOf, read } from './helpers.ts';

describe('lixinger:fund-profile', () => {
  it('按代码查；名称/类型/场内场外/成立日都取出来', async () => {
    const { port, calls } = fakePort(() => ({
      status: 200,
      body: {
        code: 1,
        data: [{
          stockCode: '510300',
          exchange: 'sh',
          market: 'a',
          name: '华泰柏瑞沪深300交易型开放式指数证券投资基金',
          shortName: '华泰柏瑞沪深300ETF',
          fundSecondLevel: 'company',
          inceptionDate: '2012-05-04T00:00:00+08:00',
        }],
      },
    }));
    const payload = await read(providerOf(FUND_PROFILE_DATASET), { ticker: '510300' }, port);

    expect(calls[0]?.url).toBe('https://open.lixinger.com/api/cn/fund');
    expect(bodyOf(calls[0])['stockCodes']).toEqual(['510300']);
    expect(payload).toEqual({
      ticker: '510300',
      name: '华泰柏瑞沪深300交易型开放式指数证券投资基金',
      shortName: '华泰柏瑞沪深300ETF',
      fundType: 'company',
      exchange: 'sh',
      inceptionDate: '2012-05-04',
    });
  });

  it('不是公募基金（上游回空数组）是 not-covered', async () => {
    const { port } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await expect(read(providerOf(FUND_PROFILE_DATASET), { ticker: '600519' }, port))
      .rejects.toMatchObject({ code: 'not-covered' });
  });

  it('坏代码是 bad-args', async () => {
    const { port } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await expect(read(providerOf(FUND_PROFILE_DATASET), { ticker: '51030' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
  });
});

describe('lixinger:fund-net-value', () => {
  it('用单数 stockCode + 窗口 + limit；按日期从新到旧', async () => {
    const { port, calls } = fakePort(() => ({
      status: 200,
      body: {
        code: 1,
        data: [
          { date: '2026-11-19T00:00:00+08:00', netValue: 4.0594 },
          { date: '2026-11-20T00:00:00+08:00', netValue: 4.0286 },
          { date: '2026-11-20T00:00:00+08:00' },
        ],
      },
    }));
    const payload = await read(providerOf(FUND_NET_VALUE_DATASET), { ticker: '510300' }, port);

    expect(calls[0]?.url).toBe('https://open.lixinger.com/api/cn/fund/net-value');
    const body = bodyOf(calls[0]);
    expect(body['stockCode']).toBe('510300');
    expect(body['limit']).toBe(30);
    // 窗口按天数放大（30 × 2 + 10 个自然日），节假日不会挤空。
    expect(body['startDate']).toBe('2026-09-11');
    expect(payload).toEqual({
      ticker: '510300',
      rows: [
        { date: '2026-11-20', netValue: 4.0286 },
        { date: '2026-11-19', netValue: 4.0594 },
      ],
    });
  });

  it('days 夹在 1–250', async () => {
    const huge = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await read(providerOf(FUND_NET_VALUE_DATASET), { ticker: '510300', days: 9999 }, huge.port);
    expect(bodyOf(huge.calls[0])['limit']).toBe(250);

    const tiny = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await read(providerOf(FUND_NET_VALUE_DATASET), { ticker: '510300', days: 0 }, tiny.port);
    expect(bodyOf(tiny.calls[0])['limit']).toBe(1);
  });

  it('空表是空表，不是错误', async () => {
    const { port } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await expect(read(providerOf(FUND_NET_VALUE_DATASET), { ticker: '510300' }, port))
      .resolves.toEqual({ ticker: '510300', rows: [] });
  });
});
