// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * `ctx.investReads`：dataset 与 detail 两条读路的归一化。
 *
 * reader / detail service 都是假实现；这里只断言失败折平与参数透传。
 */

import { describe, expect, it, vi } from 'vitest';
import { createInvestReads } from '../../src/host/invest/reads.ts';
import type { DatasetProvider } from '../../src/shared/invest/dataset.ts';

function dataset(id: string): DatasetProvider {
  return {
    id,
    title: { zh: id, en: id },
    description: { zh: id, en: id },
    minIntervalMs: 60_000,
    async read() { return { rows: [1] }; },
  };
}

describe('investReads', () => {
  it('dataset：未注册返回 not-covered；成功保留 asOf/stale；失败带 code', async () => {
    const provider = dataset('fake:one');
    const read = vi.fn(async () => ({ ok: true as const, data: { rows: [1] }, asOf: 7, stale: true as const }));
    const reads = createInvestReads({ reader: { read } as never, datasetOf: (id) => id === 'fake:one' ? provider : undefined });

    expect(reads.hasDataset('fake:one')).toBe(true);
    expect(reads.hasDataset('fake:missing')).toBe(false);
    expect(await reads.dataset('fake:missing')).toMatchObject({ ok: false, code: 'not-covered' });
    expect(await reads.dataset('fake:one', { a: 1 })).toEqual({ ok: true, data: { rows: [1] }, asOf: 7, stale: true });
    expect(read).toHaveBeenCalledWith(provider, { a: 1 }, {});

    read.mockResolvedValueOnce({ ok: false as const, error: { code: 'rate-limited', message: '429', retryable: true } } as never);
    expect(await reads.dataset('fake:one')).toMatchObject({ ok: false, code: 'rate-limited', message: '429' });
  });

  it('detail：结构化参数透传；not-covered 折成失败', async () => {
    const detail = vi.fn(async () => ({ ok: true as const, section: 'news' as const, source: { id: 's', label: { zh: 's', en: 's' } }, asOf: 1, fetchedAt: 2, data: { items: [] } }));
    const reads = createInvestReads({
      reader: { read: async () => ({ ok: false, error: { code: 'not-covered', message: 'x' } }) } as never,
      datasetOf: () => undefined,
      detail: { read: detail },
      hasDetail: (section) => section === 'news',
    });
    expect(reads.hasDetail('news')).toBe(true);
    expect(reads.hasDetail('announcements')).toBe(false);
    expect(await reads.detail('news', { venue: 'tencent', ticker: '600519', market: 'a-share' })).toMatchObject({
      ok: true,
      data: { items: [] },
      asOf: 1,
    });
    expect(detail).toHaveBeenCalledWith('news', expect.objectContaining({ venue: 'tencent', ticker: '600519', market: 'a-share', locale: 'zh' }), {});

    detail.mockRejectedValueOnce(new Error('boom'));
    expect(await reads.detail('news', { venue: 'x', ticker: 'y' })).toMatchObject({ ok: false, code: 'upstream-error' });
  });
});
