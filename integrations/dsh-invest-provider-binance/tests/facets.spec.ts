// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * history 切面的错误分类：HTTP 状态必须先挂在错误上，classifyError 才读得到。
 *
 * 没有这一层时 429/404 都会被折成空页，图表只会安静地少一根 K 线；这里用
 * 假出站面把「状态 → 错误码」整条链钉住。
 *
 * @module tests/facets
 */

import { describe, expect, it } from 'vitest';
import type { HistoryQuery } from 'dsh-invest';
import { binanceManifests } from '../src/shared/manifest.ts';
import { fakeHttp } from './helpers.ts';

const manifest = binanceManifests()[0]!;

/** 线性永续的一页请求（走 fapi 的 klines）。 */
const QUERY: HistoryQuery = {
  series: {
    venue: 'binance',
    family: 'perp',
    contract: { margin: 'linear', settle: 'USDT' },
    symbol: 'linear-usdt:BTCUSDT',
    timeframe: '1d',
    adjust: 'none',
  },
  from: Date.UTC(2026, 0, 1),
  to: Date.UTC(2026, 0, 20),
  limit: 100,
};

/** 带 HTTP 状态的错误，与 `assertHttpOk` 的形状一致。 */
function errorWith(status: number): Error & { status: number } {
  return Object.assign(new Error(`binance: HTTP ${status}`), { status });
}

/** fetch 应当抛错；意外 resolve 返回 undefined。 */
async function settled(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error;
  }
}

describe('binance history classifyError', () => {
  it('400/404 → not-covered，418/429 → rate-limited，其余 → upstream-error', () => {
    const classify = manifest.facets.history!.classifyError!;
    expect(classify(errorWith(400))).toBe('not-covered');
    expect(classify(errorWith(404))).toBe('not-covered');
    expect(classify(errorWith(418))).toBe('rate-limited');
    expect(classify(errorWith(429))).toBe('rate-limited');
    expect(classify(errorWith(500))).toBe('upstream-error');
    expect(classify(errorWith(503))).toBe('upstream-error');
    expect(classify(new Error('fetch failed'))).toBe('upstream-error');
  });

  it('readBars 把 HTTP status 挂在错误上，429 不再被当成空页', async () => {
    const http = fakeHttp({ '/fapi/v1/klines': [] }, { '/fapi/v1/klines': 429 });
    const error = await settled(manifest.facets.history!.fetch(QUERY, { fetchJson: http }));

    expect(error).toBeInstanceOf(Error);
    expect((error as { status?: number }).status).toBe(429);
    expect(manifest.facets.history!.classifyError!(error)).toBe('rate-limited');
  });

  it('404 变成 not-covered，而不是 generic upstream-error', async () => {
    const http = fakeHttp({ '/fapi/v1/klines': [] }, { '/fapi/v1/klines': 404 });
    const error = await settled(manifest.facets.history!.fetch(QUERY, { fetchJson: http }));
    expect(manifest.facets.history!.classifyError!(error)).toBe('not-covered');
  });

  it('200 + 空数组仍是合法空页（不抛）', async () => {
    const http = fakeHttp({ '/fapi/v1/klines': [] });
    await expect(manifest.facets.history!.fetch(QUERY, { fetchJson: http })).resolves.toEqual({ bars: [] });
  });
});
