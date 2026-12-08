// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test, vi } from 'vitest';
import { createDetailDatasets } from '../../../src/host/detail/datasets.ts';
import { DETAIL_DATASET_IDS } from '../../../src/shared/detail.ts';
import type { DetailResponse } from '../../../src/shared/detail.ts';
import type { DatasetReadContext } from '../../../src/shared/invest/dataset.ts';

function context(params: Record<string, unknown>, workspace?: string): DatasetReadContext {
  return {
    params,
    port: { fetchJson: vi.fn() } as unknown as DatasetReadContext['port'],
    signal: new AbortController().signal,
    ...(workspace === undefined ? {} : { workspace }),
  };
}

function ok(section: string): DetailResponse<unknown> {
  return {
    ok: true,
    section: section as never,
    source: { id: 'test', label: { zh: '测试', en: 'test' } },
    asOf: 1,
    fetchedAt: 2,
    data: { section },
  };
}

describe('detail datasets', () => {
  test('只注册 news/announcements/profile，depth 不在其中', () => {
    const datasets = createDetailDatasets({ service: { read: vi.fn(async () => ok('news')) } });
    expect(datasets.map((one) => one.id)).toEqual([
      DETAIL_DATASET_IDS.news,
      DETAIL_DATASET_IDS.announcements,
      DETAIL_DATASET_IDS.profile,
    ]);
    expect(datasets.map((one) => one.minIntervalMs)).toEqual([60_000, 300_000, 600_000]);
    expect(datasets.every((one) => one.plugin === 'dsh-invest')).toBe(true);
  });

  test('news 把参数与工作区原样交给 DetailService', async () => {
    const read = vi.fn(async (section: string) => ok(section));
    const [news] = createDetailDatasets({ service: { read } });
    const result = await news!.read(context({
      venue: 'tencent',
      ticker: '600519',
      locale: 'en',
      limit: 5,
      cursor: 'next',
    }, '/workspace'));
    expect(read).toHaveBeenCalledWith(
      'news',
      { venue: 'tencent', ticker: '600519', locale: 'en', limit: 5, cursor: 'next' },
      { workspace: '/workspace' },
    );
    expect(result).toMatchObject({ ok: true, section: 'news' });
  });

  test('profile 不接受 limit/cursor 之外的必填错误；locale 缺省 zh', async () => {
    const read = vi.fn(async (section: string) => ok(section));
    const [, , profile] = createDetailDatasets({ service: { read } });
    await profile!.read(context({ venue: 'tencent', ticker: '600519' }));
    expect(read).toHaveBeenCalledWith(
      'profile',
      { venue: 'tencent', ticker: '600519', locale: 'zh' },
      {},
    );
  });

  test('DetailResponse ok:false 折成带 code 的异常', async () => {
    const read = vi.fn(async (): Promise<DetailResponse<unknown>> => ({
      ok: false,
      code: 'not-covered',
      message: '没有资讯源',
      retryable: false,
    }));
    const [news] = createDetailDatasets({ service: { read } });
    await expect(news!.read(context({ venue: 'a', ticker: 'b', locale: 'zh' })))
      .rejects.toMatchObject({ code: 'not-covered', message: '没有资讯源' });
  });

  test('非法参数在进入 DetailService 前就被拒', async () => {
    const read = vi.fn(async () => ok('news'));
    const [news] = createDetailDatasets({ service: { read } });
    await expect(news!.read(context({ venue: '', ticker: 'b' })))
      .rejects.toMatchObject({ code: 'bad-args' });
    await expect(news!.read(context({ venue: 'a', ticker: 'b', limit: 0 })))
      .rejects.toMatchObject({ code: 'bad-args' });
    expect(read).not.toHaveBeenCalled();
  });
});
