// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 分时昨收：只取「当地日期早于当前场」的最后一根日线。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readPreviousCloseOf } from '../../../src/client/chart/previous-close.ts';

const A_SHARE = {
  timezone: 'Asia/Shanghai',
  sessions: [
    { open: '09:30', close: '11:30' },
    { open: '13:00', close: '15:00' },
  ],
} as const;

afterEach(() => { vi.unstubAllGlobals(); });

describe('readPreviousCloseOf', () => {
  it('跳过当天日线，取上一交易日收盘', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        data: {
          bars: [
            { time: Date.UTC(2026, 11, 2, 0, 0), close: 90 },
            { time: Date.UTC(2026, 11, 3, 0, 0), close: 100 },
            { time: Date.UTC(2026, 11, 4, 0, 0), close: 110 },
          ],
        },
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    const value = await readPreviousCloseOf('sina.cn', 'sh600519', A_SHARE, {
      market: 'stock',
      now: Date.UTC(2026, 11, 4, 2, 0),
    });
    expect(value).toBe(100);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/router/history?venue=sina.cn&ticker=sh600519&timeframe=1d'),
      expect.anything(),
    );
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toContain('market=stock');
  });

  it('没有时钟不请求', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(readPreviousCloseOf('sina.cn', 'sh600519', undefined)).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
