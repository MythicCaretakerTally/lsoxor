// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * paper 账户级只读数据：费率、杠杆/维持保证金、无凭据回落。
 * @module tests/host/trading/binance-paper-account
 */

import { describe, expect, it } from 'vitest';
import type { EgressFetch, EgressResponse } from 'dsh-invest';
import { createBinancePaperAccountData } from '../src/host/binance-paper-account.ts';

function response(body: unknown): EgressResponse {
  return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
}

function egressOf(routes: Readonly<Record<string, unknown>>): { egress: () => Promise<EgressFetch>; urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    egress: async () => async (url) => {
      urls.push(url);
      const key = Object.keys(routes).find((path) => url.includes(path));
      return response(key === undefined ? {} : routes[key]);
    },
  };
}

describe('binance paper account data', () => {
  it('USDⓈ-M commissionRate 转 bps，leverageBracket 解析最大杠杆/维持保证金', async () => {
    const calls = egressOf({
      '/fapi/v1/commissionRate': { makerCommissionRate: '0.0002', takerCommissionRate: '0.0004' },
      '/fapi/v1/leverageBracket': [{
        symbol: 'BTCUSDT',
        brackets: [{ initialLeverage: 125, maintMarginRatio: 0.004 }],
      }],
    });
    const data = createBinancePaperAccountData({
      egress: calls.egress,
      kind: 'usdm',
      credentials: async () => ({ apiKey: 'k', apiSecret: 's' }),
    });
    await expect(data.fees('BTCUSDT')).resolves.toEqual({ makerBps: 2, takerBps: 4 });
    await expect(data.leverageBracket('BTCUSDT')).resolves.toEqual({ maxLeverage: 125, maintenanceMarginBps: 40 });
    expect(calls.urls.some((url) => url.includes('/fapi/v1/commissionRate'))).toBe(true);
  });

  it('现货 account 的 makerCommission/takerCommission 本身就是 bps', async () => {
    const data = createBinancePaperAccountData({
      egress: egressOf({ '/api/v3/account': { makerCommission: 8, takerCommission: 10 } }).egress,
      kind: 'spot',
      credentials: async () => ({ apiKey: 'k', apiSecret: 's' }),
    });
    await expect(data.fees('BTCUSDT')).resolves.toEqual({ makerBps: 8, takerBps: 10 });
    await expect(data.leverageBracket('BTCUSDT')).resolves.toBeUndefined();
  });

  it('没有只读凭据时返回 undefined，由执行器用 preset', async () => {
    const data = createBinancePaperAccountData({
      egress: egressOf({}).egress,
      kind: 'usdm',
      credentials: async () => undefined,
    });
    await expect(data.fees('BTCUSDT')).resolves.toBeUndefined();
    await expect(data.leverageBracket('BTCUSDT')).resolves.toBeUndefined();
    expect(data.source).toBe('live');
  });
});
