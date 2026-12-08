// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { assertVenue, describeVenue } from '../../../src/testing.ts';
import { sampleManifest } from './helpers.ts';

describe('describeVenue', () => {
  it('示例 manifest 全部通过', () => {
    const checks = describeVenue(sampleManifest());
    expect(checks).toHaveLength(14);
    for (const check of checks) expect(() => check.run(), check.name).not.toThrow();
  });

  it('每一条都是独立可跑的用例名', () => {
    const names = describeVenue(sampleManifest()).map((one) => one.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain('注册期校验（V1–V7）');
    expect(names).toContain('stream 每个 channel × market 的 connKey 非空，且声明 unwatch');
    expect(names).toContain('execution caps 非空，且执行器都有 adapter 声明');
  });

  it('坏 connKey / 缺 unwatch 会被对应检查抓住', () => {
    const base = sampleManifest();
    const stream = {
      caps: { channels: ['bars' as const], unwatch: true, connKey: () => '  ' },
      connect: async () => ({ ready: Promise.resolve(), subscribe: () => {}, frames: (async function* () {})(), close: async () => {} }),
    };
    const badKey = sampleManifest({ facets: { ...base.facets, stream } });
    const failed = describeVenue(badKey).filter((check) => {
      try { check.run(); return false; } catch { return true; }
    }).map((check) => check.name);
    expect(failed).toContain('stream 每个 channel × market 的 connKey 非空，且声明 unwatch');

    const noUnwatch = sampleManifest({
      facets: { ...base.facets, stream: { ...stream, caps: { channels: ['bars'], connKey: () => 'sse#public' } } as never },
    });
    expect(() => assertVenue(noUnwatch)).toThrow(/unwatch/);
  });

  it('execution 检查真的会跑：executorId 不在 adapter 闭集里就失败', () => {
    const base = sampleManifest();
    const execution = {
      caps: { modes: ['paper' as const, 'live' as const], markets: ['etf'], methods: ['createOrder' as const] },
      credential: [],
      probe: async () => ({ ok: true }),
      accounts: async () => [],
      create: () => ({}) as never,
      adapter: { id: 'sse', executorIds: ['paper:sse:etf'], credentialFields: [] } as never,
    };
    const manifest = sampleManifest({ facets: { ...base.facets, execution } as never });
    const names = describeVenue(manifest).map((check) => check.name);
    expect(names).toContain('execution caps 非空，且执行器都有 adapter 声明');
    expect(() => assertVenue(manifest)).toThrow(/live:sse:etf/);
  });

  it('execution 执行器缺 venue/accountKind 会被抓住', () => {
    const base = sampleManifest();
    const executionOf = (executor: Record<string, unknown>) => ({
      caps: { modes: ['live' as const], markets: ['etf'], methods: ['createOrder' as const] },
      credential: [],
      adapter: { executorIds: ['live:sse:etf'] } as never,
      create: () => executor as never,
    });
    const messageOf = (executor: Record<string, unknown>): string => {
      const manifest = sampleManifest({ facets: { ...base.facets, execution: executionOf(executor) as never } });
      try { assertVenue(manifest); return ''; } catch (error) { return error instanceof Error ? error.message : String(error); }
    };
    expect(messageOf({
      id: 'live:sse:etf', mode: 'live', modes: ['live'], venue: '', marketType: 'etf',
      market: 'spot', supportsLeverage: false, supportsShort: false,
    })).toContain("executor 'live:sse:etf'.venue 必须是非空字符串");
    expect(messageOf({
      id: 'live:sse:etf', mode: 'live', modes: ['live'], venue: 'sse', marketType: 'etf',
      market: 'spot', supportsLeverage: false, supportsShort: false,
    })).toContain("executor 'live:sse:etf' 缺 accountKind");
  });

  it('execution 没有 adapter → 第 9 条不再空转，直接失败', () => {
    const base = sampleManifest();
    const manifest = sampleManifest({
      facets: {
        ...base.facets,
        execution: {
          caps: { modes: ['live'], markets: ['etf'], methods: ['createOrder'] },
          credential: [],
          create: () => ({}) as never,
        } as never,
      },
    });
    const check = describeVenue(manifest).find((one) => one.name === 'execution caps 非空，且执行器都有 adapter 声明')!;
    expect(() => check.run()).toThrow(/adapter/);
  });

  it('detail caps 里的未知 section 被抓住（不只比对已知三项）', () => {
    const base = sampleManifest();
    const manifest = sampleManifest({
      facets: {
        ...base.facets,
        detail: {
          caps: { sections: ['news', 'quote'] },
          accepts: () => true,
          news: async () => ({ ok: true as const, data: { items: [] }, asOf: 1 }),
        } as never,
      },
    });
    const check = describeVenue(manifest).find((one) => one.name === 'detail 的 sections 与实现一一对应')!;
    expect(() => check.run()).toThrow(/未知 section/);
  });

  it('connKey 抛错 → 检查失败并点名 channel/market（不裸抛 TypeError）', () => {
    const base = sampleManifest();
    const manifest = sampleManifest({
      facets: {
        ...base.facets,
        stream: {
          caps: {
            channels: ['bars'],
            unwatch: true,
            connKey: () => { throw new Error('boom'); },
          },
          connect: async () => {
            throw new Error('unused');
          },
        },
      },
    });
    let message = '';
    try { assertVenue(manifest); } catch (error) { message = error instanceof Error ? error.message : String(error); }
    expect(message).toContain("channel='bars'");
    expect(message).toContain("market='etf'");
    expect(message).toContain('boom');
  });

  it('⑨ execution 的默认市场取 caps.markets[0]，不是 manifest 首市场', () => {
    const base = sampleManifest();
    const spot = { ...base.markets[0]!, family: 'spot' as const };
    const etf = base.markets[0]!;
    const manifest = sampleManifest({
      markets: [spot, etf],
      facets: {
        ...base.facets,
        execution: {
          caps: { modes: ['live'], markets: ['etf'], methods: ['createOrder'] },
          credential: [],
          adapter: { executorIds: ['live:sse:etf'] } as never,
          create: () => ({}) as never,
        },
      },
    });
    const check = describeVenue(manifest).find((one) => one.name === 'execution caps 非空，且执行器都有 adapter 声明')!;
    expect(() => check.run()).not.toThrow();
  });

  it('assertVenue 把所有失败列在一条消息里', () => {
    const base = sampleManifest();
    const broken = sampleManifest({
      display: { zh: 'x', en: '' },
      facets: { ...base.facets, stream: { caps: { channels: ['bars'], unwatch: true, connKey: () => '' }, connect: async () => ({}) } as never },
    });
    let message = '';
    try { assertVenue(broken); } catch (error) { message = error instanceof Error ? error.message : String(error); }
    expect(message).toContain('display/description 是双语且非空');
    expect(message).toContain('stream 每个 channel × market 的 connKey 非空');
  });
});
