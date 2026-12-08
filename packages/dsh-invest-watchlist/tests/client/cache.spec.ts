/**
 * 客户端缓存:文档 / 行情帧 / 字段目录的寿命与 scope 隔离,以及在途请求去重。
 */

import { describe, expect, it, vi } from 'vitest';
import { instrumentRefKey } from 'dsh-invest/identity';
import { createWatchlistCache } from '../../src/client/cache.ts';

const doc = (revision: number) => ({
  document: { schemaVersion: 3, revision, createdAt: 1, updatedAt: 1, groups: [], items: [] } as never,
  revision,
  source: 'file' as const,
});
function refOf(id: string): { venue: string; ticker: string } {
  const [venue, ...rest] = id.split(':');
  return { venue: venue!, ticker: rest.join(':') };
}
const quote = (id: string) => ({
  key: instrumentRefKey(refOf(id)),
  venue: refOf(id).venue,
  ticker: refOf(id).ticker,
  price: 1,
  prevClose: 1,
  pct: 0,
  chg: 0,
  providerId: 'x',
  asOf: 1,
  fetchedAt: 1,
  stale: false,
});

/** 内存版 localStorage(测试注入)。 */
function memoryStorage(seed: Record<string, string> = {}) {
  const data = new Map(Object.entries(seed));
  return {
    data,
    getItem(key: string) { return data.get(key) ?? null; },
    setItem(key: string, value: string) { data.set(key, value); },
    removeItem(key: string) { data.delete(key); },
  };
}

describe('watchlistCache', () => {
  it('文档落盘后,新实例首帧直接读到', () => {
    const storage = memoryStorage();
    const first = createWatchlistCache({ storage });
    first.rememberDocument('workspace:/tmp/w', doc(9));
    const second = createWatchlistCache({ storage });
    expect(second.document('workspace:/tmp/w')?.revision).toBe(9);
  });

  it('不带工作区路径的键不落盘', () => {
    const storage = memoryStorage();
    createWatchlistCache({ storage }).rememberDocument('workspace', doc(1));
    expect(storage.data.size).toBe(0);
  });

  it('落盘数据过期后清掉,坏 JSON 当作没有', () => {
    let now = 0;
    const storage = memoryStorage();
    createWatchlistCache({ storage, now: () => now, documentTtlMs: 1_000 }).rememberDocument('workspace:/tmp/w', doc(2));
    now = 1_001;
    const cache = createWatchlistCache({ storage, now: () => now, documentTtlMs: 1_000 });
    expect(cache.document('workspace:/tmp/w')).toBeUndefined();
    expect(storage.data.size).toBe(0);
    storage.setItem('dsh-invest:watchlist:doc:v2:workspace:/tmp/w', '{oops');
    expect(cache.document('workspace:/tmp/w')).toBeUndefined();
    expect(storage.data.size).toBe(0);
  });

  it('字段目录也落盘', () => {
    const storage = memoryStorage();
    createWatchlistCache({ storage }).rememberFields([{ id: 'pe', title: 'PE' } as never]);
    const fields = createWatchlistCache({ storage }).fields();
    expect(fields?.[0]?.id).toBe('pe');
  });

  it('文档按 scope 隔离', () => {
    const cache = createWatchlistCache();
    cache.rememberDocument('workspace', doc(3));
    expect(cache.document('workspace')?.revision).toBe(3);
    expect(cache.document('global')).toBeUndefined();
  });

  it('文档超过 documentTtlMs 后不再返回', () => {
    let now = 0;
    const cache = createWatchlistCache({ now: () => now, documentTtlMs: 1000 });
    cache.rememberDocument('workspace', doc(1));
    now = 1000;
    expect(cache.document('workspace')?.revision).toBe(1);
    now = 1001;
    expect(cache.document('workspace')).toBeUndefined();
  });

  it('行情帧按 scope 保存,过期后不再返回', () => {
    let now = 5;
    const cache = createWatchlistCache({ now: () => now, quotesTtlMs: 100 });
    cache.rememberQuotes('workspace', [quote('cn:1')]);
    expect(cache.quotes('workspace')).toEqual({ quotes: [quote('cn:1')], at: 5 });
    now = 106;
    expect(cache.quotes('workspace')).toBeUndefined();
  });

  it('行情单元格落盘后,新实例首帧直接读到;裸 workspace 不落盘', () => {
    const storage = memoryStorage();
    const first = createWatchlistCache({ storage });
    first.rememberQuotes('workspace:/tmp/w', [quote('cn:1')]);
    first.rememberQuotes('global', [quote('cn:2')]);
    first.rememberQuotes('workspace', [quote('cn:3')]);
    expect(new Set(storage.data.keys())).toEqual(new Set([
      'dsh-invest:watchlist:quotes:v2:workspace:/tmp/w',
      'dsh-invest:watchlist:quotes:v2:global',
    ]));
    const second = createWatchlistCache({ storage });
    expect(second.quotes('workspace:/tmp/w')?.quotes[0]?.key).toBe(quote('cn:1').key);
    expect(second.quotes('global')?.quotes[0]?.key).toBe(quote('cn:2').key);
    expect(second.quotes('workspace')).toBeUndefined();
  });

  it('行情落盘过期后清掉,坏数据当作没有', () => {
    let now = 0;
    const storage = memoryStorage();
    createWatchlistCache({ storage, now: () => now, quotesTtlMs: 100 })
      .rememberQuotes('workspace:/tmp/w', [quote('cn:1')]);
    now = 101;
    const cache = createWatchlistCache({ storage, now: () => now, quotesTtlMs: 100 });
    expect(cache.quotes('workspace:/tmp/w')).toBeUndefined();
    expect(storage.data.size).toBe(0);
    storage.setItem('dsh-invest:watchlist:quotes:v2:workspace:/tmp/w', '{oops');
    expect(cache.quotes('workspace:/tmp/w')).toBeUndefined();
    expect(storage.data.size).toBe(0);
  });

  it('落盘的行情缺 key 时整帧丢弃(旧缓存不会被当成新形状)', () => {
    const storage = memoryStorage();
    storage.setItem('dsh-invest:watchlist:quotes:v2:workspace:/tmp/w', JSON.stringify({
      at: 0,
      quotes: [{ price: 1, prevClose: 1, pct: 0, chg: 0 }],
    }));
    expect(createWatchlistCache({ storage, now: () => 0 }).quotes('workspace:/tmp/w')).toBeUndefined();
  });

  it('行情落盘有最小间隔：连续帧只写第一次，间隔够了再写', () => {
    let now = 0;
    const storage = memoryStorage();
    const cache = createWatchlistCache({ storage, now: () => now });
    cache.rememberQuotes('workspace:/tmp/w', [quote('cn:1')]);
    now = 100;
    cache.rememberQuotes('workspace:/tmp/w', [quote('cn:2')]);
    expect(cache.quotes('workspace:/tmp/w')?.quotes[0]?.key).toBe(quote('cn:2').key);
    expect(JSON.parse(storage.getItem('dsh-invest:watchlist:quotes:v2:workspace:/tmp/w') ?? '{}')
      .quotes[0].key).toBe(quote('cn:1').key);
    now = 10_000;
    cache.rememberQuotes('workspace:/tmp/w', [quote('cn:3')]);
    expect(JSON.parse(storage.getItem('dsh-invest:watchlist:quotes:v2:workspace:/tmp/w') ?? '{}')
      .quotes[0].key).toBe(quote('cn:3').key);
  });

  it('行情最多落盘 2,000 行', () => {
    const storage = memoryStorage();
    const cache = createWatchlistCache({ storage });
    cache.rememberQuotes('workspace:/tmp/w', Array.from({ length: 2_001 }, (_, index) => quote(`cn:${index}`)));
    const raw = storage.getItem('dsh-invest:watchlist:quotes:v2:workspace:/tmp/w');
    const parsed = JSON.parse(raw ?? '{}') as { quotes?: unknown[] };
    expect(parsed.quotes).toHaveLength(2_000);
  });

  it('字段目录超过 catalogTtlMs 后不再返回', () => {
    let now = 0;
    const cache = createWatchlistCache({ now: () => now, catalogTtlMs: 10 });
    cache.rememberFields([{ id: 'turnover', kind: 'percent' } as never]);
    expect(cache.fields()?.[0]?.id).toBe('turnover');
    now = 11;
    expect(cache.fields()).toBeUndefined();
  });

  it('once 合并同 key 的在途请求，settle 后不缓存结果', async () => {
    const cache = createWatchlistCache();
    const run = vi.fn(async () => {
      await Promise.resolve();
      return 7;
    });
    const [a, b] = await Promise.all([cache.once('sources', run), cache.once('sources', run)]);
    expect([a, b]).toEqual([7, 7]);
    expect(run).toHaveBeenCalledTimes(1);
    await cache.once('sources', run);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('once 的失败传到所有等待者，下一次重新执行', async () => {
    const cache = createWatchlistCache();
    const failing = vi.fn(async () => { throw new Error('boom'); });
    const first = cache.once('sources', failing);
    const second = cache.once('sources', failing);
    await expect(first).rejects.toThrow('boom');
    await expect(second).rejects.toThrow('boom');
    expect(failing).toHaveBeenCalledTimes(1);
    await expect(cache.once('sources', failing)).rejects.toThrow('boom');
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it('clear 清空全部条目', () => {
    const cache = createWatchlistCache();
    cache.rememberDocument('workspace', doc(1));
    cache.rememberFields([]);
    cache.clear();
    expect(cache.document('workspace')).toBeUndefined();
    expect(cache.fields()).toBeUndefined();
  });
});
