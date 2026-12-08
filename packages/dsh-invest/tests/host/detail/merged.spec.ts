import { describe, expect, it } from 'vitest';
import { createMergedDetailRegistry } from '../../../src/host/detail/merged.ts';
import type { DetailProvider } from '../../../src/shared/detail.ts';

const provider = (id: string, priority: number, section: 'profile' | 'news'): DetailProvider => ({
  id,
  label: { zh: id, en: id },
  priority,
  accepts: () => true,
  ...(section === 'profile'
    ? { profile: async () => ({ ok: false as const, code: 'not-covered' as const, message: 'x' }) }
    : { news: async () => ({ ok: false as const, code: 'not-covered' as const, message: 'x' }) }),
});

describe('createMergedDetailRegistry', () => {
  it('按 priority 排序 manifest 投影，签名随投影版本变化', () => {
    let revision = 1;
    const merged = createMergedDetailRegistry({
      providers: () => [provider('a:detail', 50, 'profile'), provider('b:detail', 10, 'news')],
      revision: () => revision,
    });
    expect(merged.providers({ venue: 'sse', ticker: 'X' }).map((one) => one.id)).toEqual(['b:detail', 'a:detail']);
    const before = merged.signature();
    revision += 1;
    expect(merged.signature()).not.toBe(before);
    expect(merged.list().map((one) => one.id)).toEqual(['a:detail', 'b:detail']);
  });

  it('同 id 在投影里重复时抛错，不静默覆盖', () => {
    const merged = createMergedDetailRegistry({
      providers: () => [provider('a:detail', 50, 'profile'), provider('a:detail', 10, 'news')],
    });
    expect(() => merged.providers({ venue: 'sse', ticker: 'X' })).toThrow(/a:detail/);
    expect(() => merged.list()).toThrow(/a:detail/);
  });
});
