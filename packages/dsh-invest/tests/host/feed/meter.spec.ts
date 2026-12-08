// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 出站流量计量:把「每分钟拉了多少字节」变成可断言的数字。
 *
 * @module tests/host/feed/meter
 */

import { describe, expect, it } from 'vitest';
import { createFetchJson } from '../../../src/host/feed/index.ts';
import { createTrafficMeter, resetTrafficMeters, trafficMeterFor, trafficTotal } from '../../../src/host/feed/meter.ts';

describe('traffic meter', () => {
  it('按 host 与 route 聚合,总计是响应字节之和', () => {
    let now = 1_000;
    const meter = createTrafficMeter({ now: () => now, windowMs: 60_000 });
    meter.record({ host: 'fapi.binance.com', route: 'GET /fapi/v1/exchangeInfo', requestBytes: 0, responseBytes: 1_172_011, ok: true });
    meter.record({ host: 'fapi.binance.com', route: 'GET /fapi/v1/exchangeInfo', requestBytes: 0, responseBytes: 1_172_011, ok: false });
    meter.record({ host: 'fapi.binance.com', route: 'GET /fapi/v1/klines', requestBytes: 0, responseBytes: 52_478, ok: true });
    const snapshot = meter.snapshot();
    expect(snapshot.requests).toBe(3);
    expect(snapshot.responseBytes).toBe(2_396_500);
    expect(snapshot.byHost[0]).toEqual({ host: 'fapi.binance.com', requests: 3, responseBytes: 2_396_500 });
    expect(snapshot.byRoute.map((row) => row.route)).toEqual(['GET /fapi/v1/exchangeInfo', 'GET /fapi/v1/klines']);
    expect(snapshot.perMinute.responseBytes).toBe(2_396_500); // 窗口正好一分钟
  });

  it('窗外的事件不再计入', () => {
    let now = 0;
    const meter = createTrafficMeter({ now: () => now, windowMs: 60_000 });
    meter.record({ host: 'a', route: 'GET /x', requestBytes: 0, responseBytes: 10, ok: true });
    now = 61_000;
    expect(meter.snapshot().requests).toBe(0);
  });

  it('同一个 root 拿到同一份计量', () => {
    expect(trafficMeterFor('/tmp/ws-a')).toBe(trafficMeterFor('/tmp/ws-a'));
    expect(trafficMeterFor('/tmp/ws-a')).not.toBe(trafficMeterFor('/tmp/ws-b'));
  });
});

describe('trafficTotal', () => {
  it('把多个工作区的计量加在一起,并按 route 合并', () => {
    resetTrafficMeters();
    trafficMeterFor('/w/a').record({ host: 'fapi.binance.com', route: 'GET /fapi/v1/klines', requestBytes: 0, responseBytes: 100, ok: true });
    trafficMeterFor('/w/b').record({ host: 'fapi.binance.com', route: 'GET /fapi/v1/klines', requestBytes: 0, responseBytes: 50, ok: true });
    trafficMeterFor('/w/b').record({ host: 'data-api.binance.vision', route: 'GET /api/v3/exchangeInfo', requestBytes: 0, responseBytes: 7, ok: false });
    const total = trafficTotal();
    expect(total.requests).toBe(3);
    expect(total.responseBytes).toBe(157);
    expect(total.byRoute[0]).toEqual({ host: 'fapi.binance.com', route: 'GET /fapi/v1/klines', requests: 2, responseBytes: 150 });
    expect(total.byHost.map((row) => row.host)).toEqual(['fapi.binance.com', 'data-api.binance.vision']);
  });
});

describe('createFetchJson 的计量', () => {
  it('每次读取按 host + pathname 记一次,字节是响应体的长度', async () => {
    const meter = createTrafficMeter({ now: () => 1_000, windowMs: 60_000 });
    const fetchJson = createFetchJson(
      async () => ({ status: 200, text: async () => '{"a":1}', json: async () => ({ a: 1 }) }),
      10_000,
      { meter },
    );
    await fetchJson('https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&limit=2');
    const snapshot = meter.snapshot();
    expect(snapshot.requests).toBe(1);
    expect(snapshot.responseBytes).toBe(7);
    expect(snapshot.byRoute[0]).toEqual({ host: 'fapi.binance.com', route: 'GET /fapi/v1/klines', requests: 1, responseBytes: 7 });
  });
});
