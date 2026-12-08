// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情图表状态的客户端:404 是「还没有状态」,不是错误;PUT 带 JSON 状态。
 */

import { describe, expect, it, vi } from 'vitest';
import { createDetailChartStateApi } from '../../src/client/detail-chart-state.ts';

function response(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

describe('detail chart state api', () => {
  it('GET 404 返回 undefined，200 返回 state', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(response(404, { ok: false }))
      .mockResolvedValueOnce(response(200, { ok: true, state: { charts: [{ timeframe: '60' }] } }))
      .mockResolvedValueOnce(response(200, { ok: true, state: { charts: [{ timeframe: 'D' }] } }));
    const api = createDetailChartStateApi({ fetchImpl });
    expect(await api.load('binance', 'BTCUSDT')).toBeUndefined();
    expect(await api.load('binance', 'BTCUSDT')).toEqual({ charts: [{ timeframe: '60' }] });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/dsh-invest/detail-chart/binance/BTCUSDT');
    await api.load('binance', 'BTCUSDT', 'linear-usdt');
    expect(fetchImpl.mock.calls[2]?.[0]).toBe('/dsh-invest/detail-chart/binance/BTCUSDT?market=linear-usdt');
  });

  it('PUT 把 state 包进 JSON body', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(200, { ok: true }));
    const api = createDetailChartStateApi({ fetchImpl });
    await api.save('binance', 'BTCUSDT', undefined, { charts: [{ timeframe: 'D' }] });
    const init = fetchImpl.mock.calls[0]?.[1] as { method: string; body: string };
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body)).toEqual({ state: { charts: [{ timeframe: 'D' }] } });
  });

  it('非 2xx 抛出可重试的读取错误', async () => {
    const api = createDetailChartStateApi({ fetchImpl: vi.fn().mockResolvedValue(response(503, {})) });
    await expect(api.load('binance', 'BTCUSDT')).rejects.toThrow(/503/);
  });
});
