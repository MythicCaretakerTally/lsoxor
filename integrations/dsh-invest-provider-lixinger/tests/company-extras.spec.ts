// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `lixinger:company-profile` 与 `lixinger:company-dividend`。
 *
 * @module tests/company-extras
 */

import { describe, expect, it } from 'vitest';
import {
  COMPANY_DIVIDEND_DATASET,
  COMPANY_PROFILE_DATASET,
  FUND_DIVIDEND_DATASET,
} from '../src/shared/dataset.ts';
import { bodyOf, fakePort, providerOf, read } from './helpers.ts';

describe('lixinger:company-profile', () => {
  it('A 股：省市/实控人', async () => {
    const { port, calls } = fakePort(() => ({
      status: 200,
      body: {
        code: 1,
        data: [{
          city: '遵义市',
          province: '贵州',
          companyName: '贵州茅台酒股份有限公司',
          stockCode: '600519',
          actualControllerName: '贵州省国有资产监督管理委员会',
        }],
      },
    }));
    const payload = await read(providerOf(COMPANY_PROFILE_DATASET), { ticker: '600519' }, port);

    expect(calls[0]?.url).toBe('https://open.lixinger.com/api/cn/company/profile');
    expect(bodyOf(calls[0])['stockCodes']).toEqual(['600519']);
    expect(payload).toEqual({
      market: 'cn',
      ticker: '600519',
      companyName: '贵州茅台酒股份有限公司',
      city: '遵义市',
      province: '贵州',
      actualControllerName: '贵州省国有资产监督管理委员会',
    });
  });

  it('港股：上市日/主席/注册地/摘要（走 /api/hk）', async () => {
    const { port, calls } = fakePort(() => ({
      status: 200,
      body: {
        code: 1,
        data: [{
          fiscalYearEnd: '2025-12-31T00:00:00+08:00',
          listingDate: '2004-06-16T00:00:00+08:00',
          chairman: '马化腾',
          listingCategory: '主要上市',
          registeredAddress: '开曼群岛',
          summary: '腾讯控股有限公司是一家投资控股公司。',
        }],
      },
    }));
    const payload = await read(providerOf(COMPANY_PROFILE_DATASET), { market: 'hk', ticker: '700' }, port);

    expect(calls[0]?.url).toBe('https://open.lixinger.com/api/hk/company/profile');
    expect(bodyOf(calls[0])['stockCodes']).toEqual(['00700']);
    expect(payload).toMatchObject({
      market: 'hk',
      ticker: '00700',
      listingDate: '2004-06-16',
      chairman: '马化腾',
      registeredAddress: '开曼群岛',
    });
  });

  it('美股不覆盖：不请求上游，直接 not-covered', async () => {
    const { port, calls } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await expect(read(providerOf(COMPANY_PROFILE_DATASET), { market: 'us', ticker: 'AAPL' }, port))
      .rejects.toMatchObject({ code: 'not-covered' });
    expect(calls).toHaveLength(0);
  });

  it('上游没有这家公司 → not-covered', async () => {
    const { port } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await expect(read(providerOf(COMPANY_PROFILE_DATASET), { ticker: '600519' }, port))
      .rejects.toMatchObject({ code: 'not-covered' });
  });
});

describe('lixinger:company-dividend', () => {
  it('A 股：单数 stockCode + 5 年窗口；送转与总额都取出来，按日期从新到旧', async () => {
    const { port, calls } = fakePort(() => ({
      status: 200,
      body: {
        code: 1,
        data: [
          {
            date: '2025-06-20T00:00:00+08:00',
            fsEndDate: '2024-12-31T00:00:00+08:00',
            currency: 'CNY',
            registerDate: '2025-06-25T00:00:00+08:00',
            exDate: '2025-06-26T00:00:00+08:00',
            paymentDate: '2025-06-26T00:00:00+08:00',
            bonusSharesFromProfit: 0,
            bonusSharesFromCapitalReserve: 1.5,
            dividend: 23.8,
            dividendAmount: 29890878723,
          },
          { date: '2024-06-19T00:00:00+08:00', dividend: 30.876, dividendAmount: 38777542819 },
        ],
      },
    }));
    const payload = await read(providerOf(COMPANY_DIVIDEND_DATASET), { ticker: '600519' }, port);

    expect(calls[0]?.url).toBe('https://open.lixinger.com/api/cn/company/dividend');
    const body = bodyOf(calls[0]);
    expect(body['stockCode']).toBe('600519');
    expect(body['startDate']).toBe('2021-11-21');
    expect(body['endDate']).toBe('2026-11-20');
    expect(payload).toEqual({
      market: 'cn',
      ticker: '600519',
      rows: [
        {
          date: '2025-06-20',
          fsEndDate: '2024-12-31',
          registerDate: '2025-06-25',
          exDate: '2025-06-26',
          paymentDate: '2025-06-26',
          currency: 'CNY',
          dividendPerShare: 23.8,
          dividendAmount: 29890878723,
          bonusSharesFromProfit: 0,
          bonusSharesFromCapitalReserve: 1.5,
        },
        { date: '2024-06-19', dividendPerShare: 30.876, dividendAmount: 38777542819 },
      ],
    });
  });

  it('港股：只有一句说明的「无股息」记录也保留（不补 0、不丢行）', async () => {
    const { port } = fakePort(() => ({
      status: 200,
      body: {
        code: 1,
        data: [
          { date: '2026-11-18T00:00:00+08:00', fsEndDate: '2026-12-31T00:00:00+08:00', content: '无股息截至期末2026/09/30', dividend: 0 },
          { date: '2026-03-18T00:00:00+08:00', content: '末期息HKD 5.30', dividend: 5.3 },
        ],
      },
    }));
    const payload = await read(providerOf(COMPANY_DIVIDEND_DATASET), { market: 'hk', ticker: '00700' }, port);
    expect(payload).toMatchObject({
      market: 'hk',
      rows: [
        { date: '2026-11-18', content: '无股息截至期末2026/09/30', dividendPerShare: 0 },
        { date: '2026-03-18', content: '末期息HKD 5.30', dividendPerShare: 5.3 },
      ],
    });
  });

  it('没有分红记录 → 空表；years 夹在 1–10', async () => {
    const { port } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await expect(read(providerOf(COMPANY_DIVIDEND_DATASET), { ticker: '600519', years: 99 }, port))
      .resolves.toEqual({ market: 'cn', ticker: '600519', rows: [] });
    const { port: port2, calls } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await read(providerOf(COMPANY_DIVIDEND_DATASET), { ticker: '600519', years: 99 }, port2);
    expect(bodyOf(calls[0])['startDate']).toBe('2016-11-22');
  });
});

describe('lixinger:fund-dividend', () => {
  it('单数 stockCode + 年窗口；每股分红与除息日', async () => {
    const { port, calls } = fakePort(() => ({
      status: 200,
      body: {
        code: 1,
        data: [{ date: '2026-01-16T00:00:00+08:00', dividend: 0.123, exDate: '2026-01-19T00:00:00+08:00' }],
      },
    }));
    const payload = await read(providerOf(FUND_DIVIDEND_DATASET), { ticker: '510300' }, port);

    expect(calls[0]?.url).toBe('https://open.lixinger.com/api/cn/fund/dividend');
    expect(bodyOf(calls[0])['stockCode']).toBe('510300');
    expect(bodyOf(calls[0])['startDate']).toBe('2021-11-21');
    expect(payload).toEqual({
      ticker: '510300',
      rows: [{ date: '2026-01-16', exDate: '2026-01-19', dividendPerShare: 0.123 }],
    });
  });

  it('坏代码是 bad-args；没分红过是空表', async () => {
    const { port } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await expect(read(providerOf(FUND_DIVIDEND_DATASET), { ticker: '51030' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
    await expect(read(providerOf(FUND_DIVIDEND_DATASET), { ticker: '510300' }, port))
      .resolves.toEqual({ ticker: '510300', rows: [] });
  });
});
