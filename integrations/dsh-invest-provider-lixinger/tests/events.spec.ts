// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `lixinger:index-profile` 与公司事件三件套（股本变动 / 质押 / 公告）。
 *
 * @module tests/events
 */

import { describe, expect, it } from 'vitest';
import {
  COMPANY_ANNOUNCEMENT_DATASET,
  COMPANY_EQUITY_CHANGE_DATASET,
  COMPANY_PLEDGE_DATASET,
  INDEX_PROFILE_DATASET,
} from '../src/shared/dataset.ts';
import { bodyOf, fakePort, providerOf, read } from './helpers.ts';

describe('lixinger:index-profile', () => {
  it('A 股：名称/编制方/类型/调样频率', async () => {
    const { port, calls } = fakePort(() => ({
      status: 200,
      body: {
        code: 1,
        data: [{
          stockCode: '000300',
          areaCode: 'cn',
          market: 'a',
          name: '沪深300',
          source: 'csi',
          series: 'size',
          launchDate: '2005-04-08T00:00:00+08:00',
          rebalancingFrequency: 'semi-annually',
          calculationMethod: 'paasche',
          fsTableType: 'hybrid',
          currency: 'CNY',
        }],
      },
    }));
    const payload = await read(providerOf(INDEX_PROFILE_DATASET), { index: '000300' }, port);
    expect(calls[0]?.url).toBe('https://open.lixinger.com/api/cn/index');
    expect(bodyOf(calls[0])['stockCodes']).toEqual(['000300']);
    expect(payload).toEqual({
      market: 'cn',
      index: '000300',
      name: '沪深300',
      source: 'csi',
      series: 'size',
      launchDate: '2005-04-08',
      rebalancingFrequency: 'semi-annually',
      calculationMethod: 'paasche',
      fsTableType: 'hybrid',
      currency: 'CNY',
    });
  });

  it('港股/美股走各自的 /index 端点', async () => {
    for (const [market, code, api] of [['hk', 'hsi', 'hk'], ['us', '.inx', 'us']] as const) {
      const { port, calls } = fakePort(() => ({
        status: 200,
        body: { code: 1, data: [{ stockCode: code.toUpperCase(), name: 'x', source: 'hsi' }] },
      }));
      await read(providerOf(INDEX_PROFILE_DATASET), { market, index: code }, port);
      expect(calls[0]?.url).toBe(`https://open.lixinger.com/api/${api}/index`);
    }
  });

  it('上游没有这个指数 → not-covered', async () => {
    const { port } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await expect(read(providerOf(INDEX_PROFILE_DATASET), { index: '000300' }, port))
      .rejects.toMatchObject({ code: 'not-covered' });
  });
});

describe('lixinger:company-equity-change', () => {
  it('A 股拆流通/限售；港股给 H 股；按日期从新到旧', async () => {
    const cn = fakePort(() => ({
      status: 200,
      body: {
        code: 1,
        data: [
          {
            date: '2026-06-30T00:00:00+08:00',
            declarationDate: '2026-08-15T00:00:00+08:00',
            changeReason: '定期报告',
            capitalization: 1250081601,
            outstandingSharesA: 1250081601,
            limitedSharesA: 0,
          },
          {
            date: '2026-05-28T00:00:00+08:00',
            changeReason: '股份回购',
            capitalization: 1250081600,
          },
        ],
      },
    }));
    const payload = await read(providerOf(COMPANY_EQUITY_CHANGE_DATASET), { ticker: '600519' }, cn.port);
    expect(cn.calls[0]?.url).toBe('https://open.lixinger.com/api/cn/company/equity-change');
    expect(bodyOf(cn.calls[0])['stockCode']).toBe('600519');
    expect(payload).toEqual({
      market: 'cn',
      ticker: '600519',
      rows: [
        {
          date: '2026-06-30',
          declarationDate: '2026-08-15',
          changeReason: '定期报告',
          totalShares: 1250081601,
          floatSharesA: 1250081601,
          restrictedSharesA: 0,
        },
        { date: '2026-05-28', changeReason: '股份回购', totalShares: 1250081600 },
      ],
    });

    const hk = fakePort(() => ({
      status: 200,
      body: {
        code: 1,
        data: [{ date: '2026-06-30T00:00:00+08:00', capitalization: 100, capitalizationH: 90 }],
      },
    }));
    const hkPayload = await read(
      providerOf(COMPANY_EQUITY_CHANGE_DATASET),
      { market: 'hk', ticker: '700' },
      hk.port,
    );
    expect(hkPayload).toMatchObject({ market: 'hk', rows: [{ totalShares: 100, hShares: 90 }] });
  });

  it('空表是空表；坏代码是 bad-args', async () => {
    const { port } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await expect(read(providerOf(COMPANY_EQUITY_CHANGE_DATASET), { ticker: '600519' }, port))
      .resolves.toEqual({ market: 'cn', ticker: '600519', rows: [] });
    await expect(read(providerOf(COMPANY_EQUITY_CHANGE_DATASET), { ticker: '60051' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
  });
});

describe('lixinger:company-pledge', () => {
  it('比例折成百分数；解押金额与原文说明都在', async () => {
    const { port, calls } = fakePort(() => ({
      status: 200,
      body: {
        code: 1,
        data: [{
          date: '2025-12-19T00:00:00+08:00',
          pledgor: '上海格林兰投资企业(有限合伙)',
          pledgee: '中信银行股份有限公司上海分行',
          pledgeMatters: '将质押给中信银行上海分行的 4000 万股解除质押。',
          pledgePercentageOfTotalEquity: 0.0028,
          pledgeEndDate: '2025-12-17T00:00:00+08:00',
          pledgeDischargeDate: '2025-12-17T00:00:00+08:00',
          pledgeDischargeAmount: 40000000,
          accumulatedPledgePercentageOfTotalEquity: 0.1234,
        }],
      },
    }));
    const payload = await read(providerOf(COMPANY_PLEDGE_DATASET), { ticker: '600606' }, port);
    expect(calls[0]?.url).toBe('https://open.lixinger.com/api/cn/company/pledge');
    expect(payload).toEqual({
      market: 'cn',
      ticker: '600606',
      rows: [{
        date: '2025-12-19',
        pledgor: '上海格林兰投资企业(有限合伙)',
        pledgee: '中信银行股份有限公司上海分行',
        matters: '将质押给中信银行上海分行的 4000 万股解除质押。',
        percentOfTotalEquity: 0.28,
        endDate: '2025-12-17',
        dischargeDate: '2025-12-17',
        dischargeAmount: 40000000,
        accumulatedPercentOfTotalEquity: 12.34,
      }],
    });
  });

  it('没有质押记录（上游 no data）是空表', async () => {
    const { port } = fakePort(() => ({ status: 200, body: { code: 1, message: 'no data', data: [] } }));
    await expect(read(providerOf(COMPANY_PLEDGE_DATASET), { ticker: '600519' }, port))
      .resolves.toEqual({ market: 'cn', ticker: '600519', rows: [] });
  });
});

describe('lixinger:company-announcement', () => {
  it('标题/链接/分类；按日期从新到旧', async () => {
    const { port, calls } = fakePort(() => ({
      status: 200,
      body: {
        code: 1,
        data: [
          { linkUrl: 'https://x/1.pdf', date: '2026-11-03T00:00:00+08:00', linkText: '业绩说明会公告', linkType: 'pdf', types: ['other'] },
          { linkUrl: 'https://x/2.pdf', date: '2026-10-31T00:00:00+08:00', linkText: '第三季度报告', linkType: 'pdf', types: ['fs', 'fs_full'] },
          { linkUrl: 'https://x/3.pdf', date: '2026-10-30T00:00:00+08:00' },
        ],
      },
    }));
    const payload = await read(providerOf(COMPANY_ANNOUNCEMENT_DATASET), { ticker: '600519' }, port);
    expect(calls[0]?.url).toBe('https://open.lixinger.com/api/cn/company/announcement');
    expect(bodyOf(calls[0])['stockCode']).toBe('600519');
    expect(payload).toEqual({
      market: 'cn',
      ticker: '600519',
      // 缺标题的那条被丢掉：宁可少一条，也不画空行。
      rows: [
        { date: '2026-11-03', title: '业绩说明会公告', url: 'https://x/1.pdf', kind: 'pdf', types: ['other'] },
        { date: '2026-10-31', title: '第三季度报告', url: 'https://x/2.pdf', kind: 'pdf', types: ['fs', 'fs_full'] },
      ],
    });
  });

  it('美股不覆盖：不请求上游，直接 not-covered', async () => {
    const { port, calls } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await expect(read(providerOf(COMPANY_ANNOUNCEMENT_DATASET), { market: 'us', ticker: 'AAPL' }, port))
      .rejects.toMatchObject({ code: 'not-covered' });
    expect(calls).toHaveLength(0);
  });

  it('days 夹在 1–365', async () => {
    const { port, calls } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await read(providerOf(COMPANY_ANNOUNCEMENT_DATASET), { ticker: '600519', days: 9999 }, port);
    expect(bodyOf(calls[0])['startDate']).toBe('2025-11-20');
  });
});
