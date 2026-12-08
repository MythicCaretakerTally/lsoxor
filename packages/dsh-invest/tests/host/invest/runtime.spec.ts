// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createInvestRuntime } from '../../../src/host/invest/runtime.ts';
import { createVenueRegistry } from '../../../src/host/lake/venues/registry.ts';
import { createLakeVenueService } from '../../../src/host/lake/venues/service.ts';
import { dshHome } from '../../../src/host/paths.ts';
import { InvestError } from '../../../src/shared/invest/errors.ts';
import { fakeBars } from '../lake/helpers.ts';

import { sampleManifest } from '../../shared/invest/helpers.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

/** 一条最小运行时；`taken` 模拟旧注册表里已经直接注册的源。 */
function harness(taken: string[] = []) {
  return createInvestRuntime({ taken: () => taken });
}

const codeOf = (fn: () => unknown): string => {
  try { fn(); return '(no error)'; } catch (error) { return error instanceof InvestError ? error.code : '(wrong type)'; }
};

describe('provideVenue(s)', () => {
  it('注册后 venues/sources/venueObjects/ids 都有投影，撤销后清空并推进 revision', () => {
    const runtime = harness();
    const before = runtime.revision();
    const handle = runtime.provideVenue(sampleManifest());

    expect(runtime.venues().map((v) => v.id)).toEqual(['sse']);
    expect(runtime.ids()).toEqual(['sse']);
    expect(runtime.sources()).toHaveLength(1);
    expect(runtime.sources()[0]!.id).toBe('sse');
    expect(runtime.source('sse')?.id).toBe('sse');
    expect(runtime.source('nope')).toBeUndefined();
    expect(runtime.venueObjects()[0]!.timeframes).toEqual(['D', 'W', 'M']);
    expect(runtime.venueObjects()[0]!.accepts?.('510050')).toBe(true);
    expect(runtime.stats()).toEqual({ venues: 1, facets: { catalog: 1, history: 1, snapshot: 0, stream: 0, detail: 0, lake: 0, execution: 0 }, detailProviders: 0 });
    expect(runtime.revision()).toBeGreaterThan(before);

    handle();
    expect(runtime.sources()).toEqual([]);
    expect(runtime.source('sse')).toBeUndefined();
    expect(runtime.venues()).toEqual([]);
    expect(runtime.ids()).toEqual([]);
    expect(runtime.revision()).toBeGreaterThan(before + 1);
  });
  it('批量中第二条非法 → 一条不留、revision 不变（事务性）', () => {
    const runtime = harness();
    const before = runtime.revision();
    const bad = sampleManifest({ id: 'SSE' });
    expect(codeOf(() => runtime.provideVenues([sampleManifest(), bad]))).toBe('invalid-manifest');
    expect(runtime.sources()).toEqual([]);
    expect(runtime.revision()).toBe(before);
  });
  it('批量 disposer 只撤自己那批，不碰先前的单条注册', () => {
    const runtime = harness();
    const single = runtime.provideVenue(sampleManifest());
    const disposeBatch = runtime.provideVenues([sampleManifest({ id: 'b', display: { zh: 'B', en: 'B' } })]);
    disposeBatch();
    expect(runtime.ids()).toEqual(['sse']);
    single();
    expect(runtime.ids()).toEqual([]);
  });
  it('批量注册也挂上 catalog 切面，撤销时一并撤掉', () => {
    const attached: string[] = [];
    const detached: string[] = [];
    const runtime = createInvestRuntime({
      taken: () => [],
      catalogSink: (registration) => {
        attached.push(registration.manifest.id);
        return () => { detached.push(registration.manifest.id); };
      },
    });
    const dispose = runtime.provideVenues([
      sampleManifest(),
      sampleManifest({ id: 'b', display: { zh: 'B', en: 'B' } }),
    ]);
    expect(attached).toEqual(['sse', 'b']);
    dispose();
    expect(detached).toEqual(['b', 'sse']);
  });
  it('批量内部撞 id → duplicate-venue，且一条都不注册', () => {
    const runtime = harness();
    expect(codeOf(() => runtime.provideVenues([sampleManifest(), sampleManifest()]))).toBe('duplicate-venue');
    expect(runtime.sources()).toEqual([]);
  });
  it('旧注册表已直接注册同 id → duplicate-venue', () => {
    const runtime = harness(['sse']);
    expect(codeOf(() => runtime.provideVenue(sampleManifest()))).toBe('duplicate-venue');
    expect(runtime.sources()).toEqual([]);
  });
  it('replace 候选非法 → 旧投影原样，revision 不变', () => {
    const runtime = harness();
    const handle = runtime.provideVenue(sampleManifest());
    const after = runtime.revision();
    const bad = sampleManifest({ display: { zh: '', en: '' } });
    expect(codeOf(() => handle.replace(bad))).toBe('invalid-manifest');
    expect(runtime.sources()[0]!.label).toEqual({ zh: '上交所 ETF', en: 'SSE ETFs' });
    expect(runtime.revision()).toBe(after);
  });
  it('用带空格 id 注册后，replace 同一个带空格 id 不被误判为改 id', () => {
    const runtime = harness();
    const handle = runtime.provideVenue(sampleManifest({ id: ' sse ' }));
    handle.replace(sampleManifest({ id: ' sse ', display: { zh: '新', en: 'new' } }));
    expect(runtime.venues()[0]!.display).toEqual({ zh: '新', en: 'new' });
  });
  it('注册后改原 manifest 不影响 venues/venueObjects（注册时快照）', () => {
    const runtime = harness();
    const m = sampleManifest();
    const handle = runtime.provideVenue(m);
    (m.display as { zh: string }).zh = '被改';
    (m.markets[0]!.display as { zh: string }).zh = '市场被改';
    (m.facets.history!.caps.timeframes as unknown as string[]).push('1h');
    expect(runtime.venues()[0]!.display.zh).toBe('上交所 ETF');
    expect(runtime.venues()[0]!.markets[0]!.display.zh).toBe('沪市 ETF');
    expect(runtime.venueObjects()[0]!.timeframes).toEqual(['D', 'W', 'M']);
    handle();
  });
  it('注册后往 symbols 数组里追加标的，不影响已注册的 accepts', () => {
    const runtime = harness();
    const base = sampleManifest();
    const m = sampleManifest({
      markets: [{ ...base.markets[0]!, symbols: ['510050'] }],
    });
    const handle = runtime.provideVenue(m);
    (m.markets[0]!.symbols as string[]).push('999999');
    expect(runtime.venueObjects()[0]!.accepts?.('510050')).toBe(true);
    expect(runtime.venueObjects()[0]!.accepts?.('999999')).toBe(false);
    handle();
  });
  it('venues() 返回深拷贝：改 display/markets/caps 不影响下一次读', () => {
    const runtime = harness();
    const handle = runtime.provideVenue(sampleManifest());
    const first = runtime.venues()[0]!;
    (first.display as { zh: string }).zh = '被改';
    (first.markets[0]!.display as { zh: string }).zh = '市场被改';
    (first.markets as unknown as unknown[]).push({});
    (first.caps.history!.timeframes as unknown as string[]).push('1h');
    (first.caps.history!.markets as unknown as string[]).push('spot');
    (first.caps as unknown as Record<string, unknown>)['detail'] = { sections: ['bogus'] };

    const second = runtime.venues()[0]!;
    expect(second.display).toEqual({ zh: '上交所 ETF', en: 'SSE ETFs' });
    expect(second.markets).toHaveLength(1);
    expect(second.markets[0]!.display.zh).toBe('沪市 ETF');
    expect(second.caps.history!.timeframes).toEqual(['1d', '1w', '1M']);
    expect(second.caps.history!.markets).toEqual(['etf']);
    expect(second.caps.detail).toBeUndefined();
    handle();
  });

  it('replace 成功推进 revision', () => {    const runtime = harness();
    const handle = runtime.provideVenue(sampleManifest());
    const after = runtime.revision();
    handle.replace(sampleManifest({ display: { zh: '新', en: 'new' } }));
    expect(runtime.revision()).toBeGreaterThan(after);
  });
  it('replace 成功 → 同一 id 的新投影替换旧投影', () => {
    const runtime = harness();
    const handle = runtime.provideVenue(sampleManifest());
    handle.replace(sampleManifest({ display: { zh: '新', en: 'new' } }));
    expect(runtime.sources()).toHaveLength(1);
    expect(runtime.sources()[0]!.label).toEqual({ zh: '新', en: 'new' });
    expect(runtime.venues()[0]!.display).toEqual({ zh: '新', en: 'new' });
  });
  it('dispose 后 provide/provideVenues 抛 registration-disposed，sources 清空，重复 dispose 幂等', () => {
    const runtime = harness();
    runtime.provideVenue(sampleManifest());
    runtime.dispose();
    const after = runtime.revision();
    runtime.dispose();
    expect(runtime.revision()).toBe(after);
    expect(runtime.sources()).toEqual([]);
    expect(codeOf(() => runtime.provideVenue(sampleManifest()))).toBe('registration-disposed');
    expect(codeOf(() => runtime.provideVenues([sampleManifest()]))).toBe('registration-disposed');
  });
  it('venue 撤销/释放通知宿主；replace 不通知（连接不该被换一份 manifest 打断）', () => {
    const removed: string[] = [];
    const runtime = createInvestRuntime({ taken: () => [], onVenueRemoved: (venue) => { removed.push(venue); } });
    const handle = runtime.provideVenue(sampleManifest());
    handle.replace(sampleManifest({ display: { zh: '新', en: 'new' } }));
    expect(removed).toEqual([]);
    handle();
    expect(removed).toEqual(['sse']);
  });

  it('空 markets 的详情源注册为 detail provider，不冒充 venue', () => {
    const runtime = harness();
    const facets = {
      detail: {
        caps: { sections: ['news' as const] },
        accepts: () => true,
        news: async () => ({ ok: true as const, data: { section: 'news' as const, items: [] }, asOf: 1 }),
      },
    };
    const handle = runtime.provideVenue(sampleManifest({ id: 'news', display: { zh: '资讯', en: 'News' }, markets: [], facets }));
    expect(runtime.venues()).toEqual([]);
    expect(runtime.detailProviders().map((one) => one.id)).toEqual(['news:news']);
    expect(runtime.stats()).toMatchObject({ venues: 0, facets: { detail: 1 }, detailProviders: 1 });
    expect(runtime.sources().map((one) => one.id)).toEqual(['news']);
    handle();
    expect(runtime.detailProviders()).toEqual([]);
  });
  it('stream 切面：可查询、计入 streamIds，旧投影带 streamCapable', () => {
    const runtime = harness();
    const base = sampleManifest();
    const withStream = sampleManifest({
      facets: {
        ...base.facets,
        stream: {
          caps: { channels: ['bars'], unwatch: true, connKey: () => 'sse#public' },
          connect: async () => ({
            ready: Promise.resolve(),
            subscribe: () => {},
            frames: (async function* () {})(),
            close: async () => {},
          }),
        },
      },
    });
    const handle = runtime.provideVenue(withStream);
    expect(runtime.streamIds()).toEqual(['sse']);
    expect(runtime.streamOf('sse')?.caps.channels).toEqual(['bars']);
    expect(runtime.streamOf('nope')).toBeUndefined();
    expect(runtime.sources()[0]!.venue?.capabilities?.stream).toBe(true);
    handle();
    expect(runtime.streamIds()).toEqual([]);
  });

  it('streamOf / quoteOf 认 manifest 里的旧 venue 别名', () => {
    const runtime = harness();
    const base = sampleManifest();
    runtime.provideVenue(sampleManifest({
      aliases: ['old.sse'],
      facets: {
        ...base.facets,
        stream: {
          caps: { channels: ['bars'], unwatch: true, connKey: () => 'sse#public' },
          connect: async () => ({
            ready: Promise.resolve(),
            subscribe: () => {},
            frames: (async function* () {})(),
            close: async () => {},
          }),
        },
      },
    }));
    expect(runtime.streamOf('old.sse')?.caps.channels).toEqual(['bars']);
  });

  it('带空格的 id 落库时已经是 trim 后的值', () => {
    const runtime = harness(['sse']);
    expect(codeOf(() => runtime.provideVenue(sampleManifest({ id: ' sse ' })))).toBe('duplicate-venue');
    const other = harness();
    const handle = other.provideVenue(sampleManifest({ id: ' sse ' }));
    expect(other.ids()).toEqual(['sse']);
    expect(other.sources()[0]!.id).toBe('sse');
    handle();
  });
  it('features 是单调清单', () => {
    expect(harness().features).toEqual(['manifest', 'provideVenue', 'provideVenues', 'catalog', 'history', 'snapshot', 'stream', 'detail', 'lake', 'execution', 'datasets', 'scenes', 'fetchBytes']);
  });

  it('detailProviders 投影一份 provider；replace 后原子换掉', () => {
    const runtime = harness();
    const withDetail = (label: string) => sampleManifest({
      display: { zh: label, en: label },
      facets: {
        detail: {
          caps: { sections: ['profile'] },
          accepts: () => true,
          profile: async () => ({ ok: false, code: 'not-covered', message: 'x' }),
        },
      },
    });
    const handle = runtime.provideVenue(withDetail('一'));
    expect(runtime.detailProviders().map((one) => one.id)).toEqual(['sse:profile']);
    handle.replace(withDetail('二'));
    expect(runtime.detailProviders()).toHaveLength(1);
    expect(runtime.detailProviders()[0]!.label.zh).toBe('二');
    handle();
    expect(runtime.detailProviders()).toEqual([]);
  });

  it('lakeFactories 投影工厂；replace/dispose 原子更新', () => {
    const runtime = harness();
    const withLake = (label: string) => sampleManifest({
      display: { zh: label, en: label },
      facets: {
        lake: {
          caps: { markets: ['etf'], kinds: ['trade'], weightPerMinute: 1, calendars: { etf: ALWAYS_OPEN_CALENDAR }, backfillOnly: true },
          create: () => ({ id: 'sse', marketTypes: ['etf'], kinds: ['trade'], bars: {} }) as never,
        },
      },
    });
    const handle = runtime.provideVenue(withLake('一'));
    expect(runtime.lakeFactories()).toHaveLength(1);
    handle.replace(withLake('二'));
    expect(runtime.lakeFactories()).toHaveLength(1);
    handle();
    expect(runtime.lakeFactories()).toEqual([]);
  });

  it('lakeSink 随提交/替换/撤销同步注册与注销', () => {
    const registered: unknown[] = [];
    const disposed: unknown[] = [];
    const runtime = createInvestRuntime({
      lakeSink: (factory) => { registered.push(factory); return () => { disposed.push(factory); }; },
    });
    const withLake = (label: string) => sampleManifest({
      display: { zh: label, en: label },
      facets: {
        lake: {
          caps: { markets: ['etf'], kinds: ['trade'], weightPerMinute: 1, calendars: { etf: ALWAYS_OPEN_CALENDAR }, backfillOnly: true },
          create: () => ({ id: 'sse', marketTypes: ['etf'], kinds: ['trade'], bars: {} }) as never,
        },
      },
    });
    const handle = runtime.provideVenue(withLake('一'));
    expect(registered).toHaveLength(1);
    handle.replace(withLake('二'));
    expect(registered).toHaveLength(2);
    expect(disposed).toHaveLength(1);
    handle();
    expect(disposed).toHaveLength(2);
  });

  it('lakeSink 走 registerMany：一个工厂的第二个驱动撞 id → registry 与 runtime 都为空', () => {
    const registry = createVenueRegistry();
    const service = createLakeVenueService(registry, () => undefined);
    const runtime = createInvestRuntime({ lakeSink: (factory) => service.registerMany!(factory) });
    const manifest = sampleManifest({
      facets: {
        lake: {
          caps: { markets: ['etf'], kinds: ['trade'], weightPerMinute: 1, calendars: { etf: ALWAYS_OPEN_CALENDAR }, backfillOnly: true },
          create: () => [
            { id: 'dup', marketTypes: ['etf'], kinds: ['trade'], bars: fakeBars('dup', ['etf']) },
            { id: 'dup', marketTypes: ['etf'], kinds: ['trade'], bars: fakeBars('dup', ['etf']) },
          ] as never,
        },
      },
    });
    expect(() => runtime.provideVenue(manifest)).toThrow(/重复注册/);
    expect(runtime.ids()).toEqual([]);
    expect(registry.list()).toEqual([]);
  });

  it('executorSink 随提交/替换/撤销同步注册与注销', () => {
    const registered: unknown[] = [];
    const disposed: unknown[] = [];
    const runtime = createInvestRuntime({
      executorSink: (factory) => { registered.push(factory); return () => { disposed.push(factory); }; },
    });
    const withExec = (label: string) => sampleManifest({
      display: { zh: label, en: label },
      facets: {
        execution: {
          caps: { modes: ['testnet', 'live'], markets: ['etf'], methods: ['createOrder'] },
          credential: [],
          adapter: { executorIds: ['testnet:sse:etf', 'live:sse:etf'] } as never,
          create: (mode) => ({ id: `${mode}:sse:etf`, modes: [mode], mode }) as never,
        },
      },
    });
    const handle = runtime.provideVenue(withExec('一'));
    expect(registered).toHaveLength(2);
    expect(runtime.executorFactories()).toHaveLength(2);
    handle.replace(withExec('二'));
    expect(registered).toHaveLength(4);
    expect(disposed).toHaveLength(2);
    handle();
    expect(disposed).toHaveLength(4);
  });

  it('provideVenue 半途失败 → 已挂上的湖/执行器全部回滚', () => {
    const disposed: string[] = [];
    const runtime = createInvestRuntime({
      lakeSink: () => () => { disposed.push('lake'); },
      executorSink: () => { throw new Error('boom'); },
    });
    const manifest = sampleManifest({
      facets: {
        lake: {
          caps: { markets: ['etf'], kinds: ['trade'], weightPerMinute: 1, calendars: { etf: ALWAYS_OPEN_CALENDAR }, backfillOnly: true },
          create: () => ({ id: 'sse', marketTypes: ['etf'], kinds: ['trade'], bars: {} }) as never,
        },
        execution: {
          caps: { modes: ['testnet', 'live'], markets: ['etf'], methods: ['createOrder'] },
          credential: [],
          adapter: { executorIds: ['testnet:sse:etf', 'live:sse:etf'] } as never,
          create: (mode) => ({ id: `${mode}:sse:etf`, modes: [mode], mode }) as never,
        },
      },
    });
    expect(() => runtime.provideVenue(manifest)).toThrow('boom');
    expect(disposed).toEqual(['lake']);
    expect(runtime.ids()).toEqual([]);
  });

  it('provideVenues 第二条挂失败 → 失败那条自己的半成品也回滚', () => {
    const lakeDisposed: string[] = [];
    let executorCalls = 0;
    const runtime = createInvestRuntime({
      lakeSink: () => () => { lakeDisposed.push('lake'); },
      executorSink: () => {
        executorCalls += 1;
        // a 的两个执行器先挂上；b 的第一个执行器挂失败。
        if (executorCalls === 3) throw new Error('boom');
        return () => {};
      },
    });
    const withFacets = (id: string) => sampleManifest({
      id,
      display: { zh: id, en: id },
      facets: {
        lake: {
          caps: { markets: ['etf'], kinds: ['trade'], weightPerMinute: 1, calendars: { etf: ALWAYS_OPEN_CALENDAR }, backfillOnly: true },
          create: () => ({ id, marketTypes: ['etf'], kinds: ['trade'], bars: {} }) as never,
        },
        execution: {
          caps: { modes: ['testnet', 'live'], markets: ['etf'], methods: ['createOrder'] },
          credential: [],
          adapter: { executorIds: [`testnet:${id}:etf`, `live:${id}:etf`] } as never,
          create: (mode) => ({ id: `${mode}:${id}:etf`, modes: [mode], mode }) as never,
        },
      },
    });
    expect(() => runtime.provideVenues([withFacets('a'), withFacets('b')])).toThrow('boom');
    expect(runtime.ids()).toEqual([]);
    expect(lakeDisposed).toHaveLength(2);
  });

  it('replace 挂新失败 → 旧条目挂回去，后续 replace 仍可用', () => {
    let failNext = false;
    const runtime = createInvestRuntime({
      executorSink: () => {
        if (failNext) { failNext = false; throw new Error('boom'); }
        return () => {};
      },
    });
    const withExec = (label: string) => sampleManifest({
      display: { zh: label, en: label },
      facets: {
        execution: {
          caps: { modes: ['testnet', 'live'], markets: ['etf'], methods: ['createOrder'] },
          credential: [],
          adapter: { executorIds: ['testnet:sse:etf', 'live:sse:etf'] } as never,
          create: (mode) => ({ id: `${mode}:sse:etf`, modes: [mode], mode }) as never,
        },
      },
    });
    const handle = runtime.provideVenue(withExec('一'));
    failNext = true;
    expect(() => handle.replace(withExec('二'))).toThrow('boom');
    expect(runtime.venues()[0]!.display).toEqual({ zh: '一', en: '一' });
    expect(runtime.executorFactories()).toHaveLength(2);

    handle.replace(withExec('三'));
    expect(runtime.venues()[0]!.display).toEqual({ zh: '三', en: '三' });
    handle();
  });

  it('replace 连续失败两次 → 删表前摘掉已挂回的 lake/executor，并通知 onVenueRemoved', () => {
    let failures = 0;
    const removed: string[] = [];
    const live = new Set<object>();
    const runtime = createInvestRuntime({
      onVenueRemoved: (venue) => { removed.push(venue); },
      lakeSink: () => {
        const token = {};
        live.add(token);
        return () => { live.delete(token); };
      },
      executorSink: () => {
        if (failures > 0) {
          failures -= 1;
          throw new Error('boom');
        }
        const token = {};
        live.add(token);
        return () => { live.delete(token); };
      },
    });
    const withFacets = (label: string) => sampleManifest({
      display: { zh: label, en: label },
      facets: {
        lake: {
          caps: { markets: ['etf'], kinds: ['trade'], weightPerMinute: 1, calendars: { etf: ALWAYS_OPEN_CALENDAR }, backfillOnly: true },
          create: () => ({ id: 'sse', marketTypes: ['etf'], kinds: ['trade'], bars: {} }) as never,
        },
        execution: {
          caps: { modes: ['live'], markets: ['etf'], methods: ['createOrder'] },
          credential: [],
          adapter: { executorIds: ['live:sse:etf'] } as never,
          create: () => ({}) as never,
        },
      },
    });
    const handle = runtime.provideVenue(withFacets('一'));
    expect(live.size).toBe(2);
    // 第一次：新条目挂失败；第二次：旧条目重新挂回时也失败。
    failures = 2;
    expect(() => handle.replace(withFacets('二'))).toThrow('boom');
    expect(runtime.ids()).toEqual([]);
    expect(live.size).toBe(0);
    // 条目从表里消失时宿主（Hub）必须收到同一次撤销通知，否则 slot/重试账本残留。
    expect(removed).toEqual(['sse']);
  });

  it('注册快照复制 tick / clock.extended / lake.map(s)', async () => {
    const base = sampleManifest();
    const clock = {
      timezone: 'UTC',
      sessions: [{ open: '00:00', close: '23:59' }],
      extended: [{ open: '00:00', close: '01:00' }],
      holidays: ['2025-01-01'],
    };
    const manifest = sampleManifest({
      markets: [{ ...base.markets[0]!, tick: { price: 0.01, amount: 1 }, clock }],
      facets: {
        ...base.facets,
        catalog: { caps: {}, list: async () => [{ ticker: '510050' }] },
        lake: {
          caps: { markets: ['etf'], kinds: ['trade'], weightPerMinute: 1, calendars: { etf: ALWAYS_OPEN_CALENDAR } },
          maps: { etf: { venue: 'sse', marketType: 'etf' } },
          create: () => ({ id: 'sse', marketTypes: ['etf'], kinds: ['trade'], bars: {} }) as never,
        },
      },
    });
    const runtime = harness();
    const handle = runtime.provideVenue(manifest);
    (manifest.markets[0]!.tick as { price: number }).price = 99;
    (manifest.markets[0]!.clock!.extended![0] as { open: string }).open = '22:00';
    (manifest.facets.lake!.maps!['etf'] as { venue: string }).venue = 'changed';

    const venue = runtime.venueObjects()[0]!;
    // tick 的消费者是价格步长：目录行没给 mintick 时回退到市场声明的 tick.price。
    const rows = await venue.symbols!({ fetchJson: async () => ({ status: 200, body: {} }) });
    expect(rows[0]!.mintick).toBe(0.01);
    expect(venue.clock?.extended?.[0]?.open).toBe('00:00');
    expect(venue.lake?.venue).toBe('sse');
    handle();
  });

  it('注册快照复制单市场 lake.map', () => {
    const base = sampleManifest();
    const manifest = sampleManifest({
      facets: {
        ...base.facets,
        lake: {
          caps: { markets: ['etf'], kinds: ['trade'], weightPerMinute: 1, calendars: { etf: ALWAYS_OPEN_CALENDAR } },
          map: { venue: 'sse', marketType: 'etf' },
          create: () => ({ id: 'sse', marketTypes: ['etf'], kinds: ['trade'], bars: {} }) as never,
        },
      },
    });
    const runtime = harness();
    const handle = runtime.provideVenue(manifest);
    (manifest.facets.lake!.map as { venue: string }).venue = 'changed';
    expect(runtime.venueObjects()[0]!.lake?.venue).toBe('sse');
    handle();
  });

  it('venues() 的 caps 是纯数据：structuredClone / JSON 往返（stream 无 connKey）', () => {
    const base = sampleManifest();
    const manifest = sampleManifest({
      facets: {
        ...base.facets,
        stream: {
          caps: { channels: ['bars'], unwatch: true, connKey: () => 'sse#public' },
          connect: async () => {
            throw new Error('unused');
          },
        },
      },
    });
    const runtime = harness();
    const handle = runtime.provideVenue(manifest);
    const info = runtime.venues()[0]!;
    expect(Object.hasOwn(info.caps.stream!, 'connKey')).toBe(false);
    expect(() => structuredClone(info)).not.toThrow();
    expect(JSON.parse(JSON.stringify(info))).toEqual(info);
    handle();
  });

  it('provideVenues 第二条的 exchangeSink 失败 → 第一条 adapter 注册被撤销', () => {
    const registered: string[] = [];
    const disposed: string[] = [];
    const runtime = createInvestRuntime({
      exchangeSink: (adapter) => {
        const id = (adapter as { id: string }).id;
        if (id === 'b') throw new Error('boom');
        registered.push(id);
        return () => { disposed.push(id); };
      },
    });
    const base = sampleManifest();
    const withAdapter = (id: string) => sampleManifest({
      id,
      display: { zh: id, en: id },
      facets: {
        ...base.facets,
        execution: {
          caps: { modes: ['live'], markets: ['etf'], methods: ['createOrder'] },
          credential: [],
          adapter: { id, executorIds: [`live:${id}:etf`] } as never,
          create: () => ({}) as never,
        },
      },
    });
    expect(() => runtime.provideVenues([withAdapter('a'), withAdapter('b')])).toThrow('boom');
    expect(runtime.ids()).toEqual([]);
    expect(registered).toEqual(['a']);
    expect(disposed).toEqual(['a']);
  });

  it('三种 sink 在 dispose 后计数归零（撤销真的撤到底）', () => {
    const active = { lake: 0, executor: 0, exchange: 0 };
    const runtime = createInvestRuntime({
      lakeSink: () => {
        active.lake += 1;
        return () => { active.lake -= 1; };
      },
      executorSink: () => {
        active.executor += 1;
        return () => { active.executor -= 1; };
      },
      exchangeSink: () => {
        active.exchange += 1;
        return () => { active.exchange -= 1; };
      },
    });
    const handle = runtime.provideVenue(sampleManifest({
      facets: {
        lake: {
          caps: { markets: ['etf'], kinds: ['trade'], weightPerMinute: 1, calendars: { etf: ALWAYS_OPEN_CALENDAR }, backfillOnly: true },
          create: () => ({ id: 'sse', marketTypes: ['etf'], kinds: ['trade'], bars: {} }) as never,
        },
        execution: {
          caps: { modes: ['testnet', 'live'], markets: ['etf'], methods: ['createOrder'] },
          credential: [],
          adapter: { executorIds: ['testnet:sse:etf', 'live:sse:etf'] } as never,
          create: () => ({}) as never,
        },
      },
    }));
    expect(active).toEqual({ lake: 1, executor: 2, exchange: 1 });
    runtime.dispose();
    expect(active).toEqual({ lake: 0, executor: 0, exchange: 0 });
    handle(); // 已 dispose 后撤销是幂等的
  });

  it('dispose 清掉详情源', () => {
    const runtime = harness();
    runtime.provideVenue(sampleManifest({
      id: 'news',
      display: { zh: '资讯', en: 'News' },
      markets: [],
      facets: {
        detail: {
          caps: { sections: ['news'] },
          accepts: () => true,
          news: async () => ({ ok: true as const, data: { section: 'news' as const, items: [] }, asOf: 1 }),
        },
      },
    }));
    expect(runtime.detailProviders()).toHaveLength(1);
    runtime.dispose();
    expect(runtime.detailProviders()).toEqual([]);
  });
});

describe('dataset 注册面', () => {
  /** 最小 provider；`extra` 用来声明 control/subscribe/下限。 */
  const dataset = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    title: { zh: id, en: id },
    read: async () => ({ rows: [] }),
    ...extra,
  });

  it('provideDataset 可见于 datasets/datasetOf，撤销后清空', () => {
    const runtime = harness();
    const dispose = runtime.provideDataset(dataset('x:y'));

    expect(runtime.datasets().map((one) => one.id)).toEqual(['x:y']);
    expect(runtime.datasetOf('x:y')?.id).toBe('x:y');
    expect(runtime.datasetOf('x:none')).toBeUndefined();

    dispose();
    expect(runtime.datasets()).toEqual([]);
    expect(runtime.datasetOf('x:y')).toBeUndefined();
  });

  it('datasets() 是出站形状：下限已取过（control 0 / 数据 5s）', () => {
    const runtime = harness();
    runtime.provideDataset(dataset('x:data', { minIntervalMs: 1000, subscribe: () => ({ stop: () => {} }) }));
    runtime.provideDataset(dataset('x:layout', { control: true, minIntervalMs: 60_000 }));

    expect(runtime.datasets()).toEqual([
      {
        id: 'x:data',
        current: 1,
        delivery: 'latest',
        versions: [1],
        schemas: 'opaque',
        title: { zh: 'x:data', en: 'x:data' },
        control: false,
        minIntervalMs: 5_000,
        hasSubscribe: true,
      },
      {
        id: 'x:layout',
        current: 1,
        delivery: 'latest',
        versions: [1],
        schemas: 'opaque',
        title: { zh: 'x:layout', en: 'x:layout' },
        control: true,
        minIntervalMs: 0,
        hasSubscribe: false,
      },
    ]);
  });

  it('provideDatasets 全有或全无；disposer 只撤自己那批', () => {
    const runtime = harness();
    expect(() => runtime.provideDatasets([dataset('x:a'), dataset('bad')])).toThrow();
    expect(runtime.datasets()).toEqual([]);

    const first = runtime.provideDataset(dataset('x:first'));
    const batch = runtime.provideDatasets([dataset('x:a'), dataset('x:b')]);
    expect(runtime.datasets().map((one) => one.id)).toEqual(['x:first', 'x:a', 'x:b']);
    batch();
    expect(runtime.datasets().map((one) => one.id)).toEqual(['x:first']);
    first();
    expect(runtime.datasets()).toEqual([]);
  });

  it('dispose 清空 dataset 注册表，之后注册抛 registration-disposed', () => {
    const runtime = harness();
    runtime.provideDataset(dataset('x:y'));
    runtime.dispose();

    expect(runtime.datasets()).toEqual([]);
    expect(runtime.datasetOf('x:y')).toBeUndefined();
    expect(codeOf(() => runtime.provideDataset(dataset('x:z')))).toBe('registration-disposed');
    expect(codeOf(() => runtime.provideDatasets([dataset('x:z')]))).toBe('registration-disposed');
  });

  it('provider 撤销/释放通知宿主（hub 用它停上游），disposer 幂等', () => {
    const removed: string[] = [];
    const runtime = createInvestRuntime({
      taken: () => [],
      onDatasetRemoved: (id) => { removed.push(id); },
    });
    const one = runtime.provideDataset(dataset('x:a'));
    const batch = runtime.provideDatasets([dataset('x:b'), dataset('x:c')]);
    expect(removed).toEqual([]);

    one();
    one();
    expect(removed).toEqual(['x:a']);
    batch();
    expect(removed).toEqual(['x:a', 'x:b', 'x:c']);
    // dispose 会清空剩下的注册，但这时已经没有剩下的。
    runtime.dispose();
    expect(removed).toEqual(['x:a', 'x:b', 'x:c']);
  });

  it('homeDir 取传入值；缺省是 DSH home', () => {
    expect(createInvestRuntime({ homeDir: '/tmp/dsh' }).homeDir).toBe('/tmp/dsh');
    expect(harness().homeDir).toBe(dshHome());
  });
});

describe('fetchBytes', () => {
  it('转发出站字节面（provider 动作用的文件下载）', async () => {
    const calls: string[] = [];
    const runtime = createInvestRuntime({
      fetchBytes: async (url) => {
        calls.push(url);
        return { status: 200, bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46]) };
      },
    });
    const response = await runtime.fetchBytes('https://pdf.example/a.pdf', { headers: { a: 'b' } });
    expect(calls).toEqual(['https://pdf.example/a.pdf']);
    expect(response.status).toBe(200);
    expect(response.bytes?.byteLength).toBe(4);
  });

  it('嵌入没给这条面时拒绝（unsupported-feature），不是静默空响应', async () => {
    const runtime = harness();
    await expect(runtime.fetchBytes('https://pdf.example/a.pdf'))
      .rejects.toMatchObject({ code: 'unsupported-feature' });
  });
});
