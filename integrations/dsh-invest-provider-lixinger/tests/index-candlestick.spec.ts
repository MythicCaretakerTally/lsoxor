// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `lixinger:index-candlestick`：指数日 K（不复权 / 全收益）。
 *
 * @module tests/index-candlestick
 */

import { describe, expect, it } from 'vitest';
import { INDEX_CANDLESTICK_DATASET } from '../src/shared/dataset.ts';
import { bodyOf, fakePort, providerOf, read } from './helpers.ts';

/** 一根上游 K。 */
function candle(date: string, close: number) {
  return {
    date: `${date}T00:00:00+08:00`,
    volume: 21074494300,
    open: close - 10,
    high: close + 10,
    low: close - 20,
    close,
    amount: 441108000000,
    change: -0.01,
  };
}

describe('lixinger:index-candlestick', () => {
  it('单数 stockCode + type=normal；默认取 120 根，按日期从新到旧', async () => {
    const { port, calls } = fakePort(() => ({
      status: 200,
      body: { code: 1, data: [candle('2026-11-20', 3954.57), candle('2026-11-19', 3972.43)] },
    }));
    const payload = await read(providerOf(INDEX_CANDLESTICK_DATASET), { index: '000300' }, port);

    expect(calls[0]?.url).toBe('https://open.lixinger.com/api/cn/index/candlestick');
    const body = bodyOf(calls[0]);
    expect(body['stockCode']).toBe('000300');
    expect(body['type']).toBe('normal');
    expect(body['startDate']).toBe('2026-03-05');
    expect(body['endDate']).toBe('2026-11-20');
    expect(payload).toEqual({
      market: 'cn',
      index: '000300',
      type: 'normal',
      rows: [
        {
          date: '2026-11-20', open: 3944.57, high: 3964.57, low: 3934.57, close: 3954.57,
          volume: 21074494300, amount: 441108000000,
        },
        {
          date: '2026-11-19', open: 3962.43, high: 3982.43, low: 3952.43, close: 3972.43,
          volume: 21074494300, amount: 441108000000,
        },
      ],
    });
  });

  it('total_return 与港股/美股端点', async () => {
    const hk = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await read(providerOf(INDEX_CANDLESTICK_DATASET), { market: 'hk', index: 'hsi', type: 'total_return' }, hk.port);
    expect(hk.calls[0]?.url).toBe('https://open.lixinger.com/api/hk/index/candlestick');
    expect(bodyOf(hk.calls[0])).toMatchObject({ stockCode: 'HSI', type: 'total_return' });

    const us = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await read(providerOf(INDEX_CANDLESTICK_DATASET), { market: 'us', index: '.inx' }, us.port);
    expect(us.calls[0]?.url).toBe('https://open.lixinger.com/api/us/index/candlestick');
    expect(bodyOf(us.calls[0])['stockCode']).toBe('.INX');
  });

  it('days 夹在 1–500，且结果切到 days 根', async () => {
    const many = Array.from({ length: 8 }, (_, at) => candle(`2026-11-${String(10 + at).padStart(2, '0')}`, 4000 + at));
    const { port } = fakePort(() => ({ status: 200, body: { code: 1, data: many } }));
    const payload = await read(providerOf(INDEX_CANDLESTICK_DATASET), { index: '000300', days: 3 }, port) as { rows: unknown[] };
    expect(payload.rows).toHaveLength(3);

    const clamp = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await read(providerOf(INDEX_CANDLESTICK_DATASET), { index: '000300', days: 9999 }, clamp.port);
    const body = bodyOf(clamp.calls[0]);
    expect(body['startDate']).toBe('2024-02-04');
  });

  it('type 不认识是 bad-args；坏代码是 bad-args', async () => {
    const { port } = fakePort(() => ({ status: 200, body: { code: 1, data: [] } }));
    await expect(read(providerOf(INDEX_CANDLESTICK_DATASET), { index: '000300', type: 'weekly' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
    await expect(read(providerOf(INDEX_CANDLESTICK_DATASET), { index: '300', type: 'normal' }, port))
      .rejects.toMatchObject({ code: 'bad-args' });
  });
});
