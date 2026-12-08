// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test, vi } from 'vitest';
import { createDetailApi, DetailClientError } from '../../src/client/detail-api.ts';

function fetchOf(body: unknown, status = 200) {
  return vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body }));
}

describe('createDetailApi', () => {
  test('200 信封原样返回，URL 带 locale/limit/cursor，ticker 编码', async () => {
    const body = {
      ok: true,
      section: 'news',
      source: { id: 'a:news', label: { zh: '甲', en: 'Alpha' } },
      asOf: 1,
      fetchedAt: 2,
      data: { items: [] },
    };
    const fetchImpl = fetchOf(body);
    const api = createDetailApi({ fetchImpl, locale: () => 'zh' });
    const result = await api.news({ venue: 'tencent', ticker: '600519', locale: 'zh', limit: 2, cursor: '3' });
    expect(result).toEqual(body);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, { headers: Record<string, string> }];
    expect(url).toContain('/dsh-invest/detail/tencent/600519/news');
    expect(url).toContain('locale=zh');
    expect(url).toContain('limit=2');
    expect(url).toContain('cursor=3');
    expect(init.headers).toBeTypeOf('object');
  });

  test('404 信封 → DetailClientError(not-covered)', async () => {
    const fetchImpl = fetchOf({ ok: false, code: 'not-covered', message: '没有', retryable: false }, 404);
    const api = createDetailApi({ fetchImpl });
    await expect(api.profile({ venue: 'tencent', ticker: '600519', locale: 'zh' }))
      .rejects.toMatchObject({ code: 'not-covered', retryable: false, message: '没有' });
    await expect(api.profile({ venue: 'tencent', ticker: '600519', locale: 'zh' }))
      .rejects.toBeInstanceOf(DetailClientError);
  });

  test('网络 reject → upstream-error 可重试', async () => {
    const api = createDetailApi({ fetchImpl: async () => { throw new Error('offline'); } });
    await expect(api.news({ venue: 'tencent', ticker: '600519', locale: 'zh' }))
      .rejects.toMatchObject({ code: 'upstream-error', retryable: true });
  });
});
