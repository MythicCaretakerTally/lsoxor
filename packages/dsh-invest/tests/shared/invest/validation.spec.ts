// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { InvestError } from '../../../src/shared/invest/errors.ts';
import { validateManifest } from '../../../src/shared/invest/validation.ts';
import type { HistoryCaps, VenueManifest } from '../../../src/shared/invest/manifest.ts';
import { sampleManifest } from './helpers.ts';
import { ALWAYS_OPEN_CALENDAR } from '../../../src/shared/lake/driver.ts';

const codeOf = (fn: () => unknown): string => {
  try { fn(); return '(no error)'; } catch (error) { return error instanceof InvestError ? error.code : '(wrong type)'; }
};

describe('validateManifest', () => {
  it('合法 manifest 返回市场键', () => {
    const manifest = sampleManifest();
    expect(validateManifest(manifest)).toEqual({ manifest, marketKeys: ['etf'] });
  });
  it('id 的 trim 是规范化：返回值、查重都用 trim 后的 id', () => {
    expect(validateManifest(sampleManifest({ id: ' sse ' })).manifest.id).toBe('sse');
    expect(codeOf(() => validateManifest(sampleManifest({ id: ' sse ' }), [{ id: 'sse', markets: ['etf'] }])))
      .toBe('duplicate-venue');
  });
  it('没有切面的 manifest 拒绝（否则会投影出一行幽灵源）', () => {
    expect(codeOf(() => validateManifest(sampleManifest({ facets: {} })))).toBe('invalid-manifest');
  });
  it('id 形状：空、大写、连字符开头都拒绝', () => {
    expect(codeOf(() => validateManifest(sampleManifest({ id: ' ' })))).toBe('invalid-manifest');
    expect(codeOf(() => validateManifest(sampleManifest({ id: 'SSE' })))).toBe('invalid-manifest');
    expect(codeOf(() => validateManifest(sampleManifest({ id: '-sse' })))).toBe('invalid-manifest');
  });
  it('label 必须双语且非空', () => {
    expect(codeOf(() => validateManifest(sampleManifest({ display: { zh: 'x', en: '' } })))).toBe('invalid-manifest');
  });
  it('plugin 可选；给了就必须是非空包名', () => {
    expect(validateManifest(sampleManifest({ plugin: 'dsh-invest-provider-sse' })).manifest.plugin)
      .toBe('dsh-invest-provider-sse');
    expect(codeOf(() => validateManifest(sampleManifest({ plugin: '   ' })))).toBe('invalid-manifest');
  });
  it('markets 不能为空，marketKey 不能重复', () => {
    expect(codeOf(() => validateManifest(sampleManifest({ markets: [] })))).toBe('invalid-manifest');
    const dup = sampleManifest().markets[0]!;
    expect(codeOf(() => validateManifest(sampleManifest({ markets: [dup, dup] })))).toBe('invalid-manifest');
  });
  const withHistoryCaps = (caps: Partial<HistoryCaps>): VenueManifest => {
    const base = sampleManifest();
    return sampleManifest({ facets: { ...base.facets, history: { ...base.facets.history!, caps: { ...base.facets.history!.caps, ...caps } } } });
  };
  it('caps.markets 必须是 markets 的子集', () => {
    expect(codeOf(() => validateManifest(withHistoryCaps({ markets: ['spot'] })))).toBe('capability-conflict');
  });
  it('history 周期必须非空且都能归一为契约写法', () => {
    expect(codeOf(() => validateManifest(withHistoryCaps({ timeframes: [] })))).toBe('capability-conflict');
    expect(codeOf(() => validateManifest(withHistoryCaps({ timeframes: ['1q'] as never })))).toBe('capability-conflict');
    // 契约是 Vela 的超集：1h 与 60 都收，注册后统一成 N+单位。
    expect(validateManifest(withHistoryCaps({ timeframes: ['60', 'D'] })).manifest.facets.history!.caps.timeframes)
      .toEqual(['1h', '1d']);
  });
  it('caps.planes：键必须是声明的市场，值必须是平面键', () => {
    expect(() => validateManifest(withHistoryCaps({ planes: { etf: 'etf:cn' } }))).not.toThrow();
    expect(codeOf(() => validateManifest(withHistoryCaps({ planes: { spot: 'spot' } }))))
      .toBe('capability-conflict');
    expect(codeOf(() => validateManifest(withHistoryCaps({ planes: { etf: 'ETF CN' } }))))
      .toBe('invalid-manifest');
  });
  it('pageSize 必须是正整数', () => {
    expect(codeOf(() => validateManifest(withHistoryCaps({ pageSize: 0 })))).toBe('invalid-manifest');
  });
  it('detail 切面：sections 必须与实现一致；detail-only manifest 合法', () => {
    const profile = async () => ({ ok: false as const, code: 'not-covered' as const, message: 'x' });
    const detail = (sections: readonly string[], methods: Record<string, unknown>) => ({
      caps: { sections },
      accepts: () => true,
      ...methods,
    });
    const ok = sampleManifest({ facets: { detail: detail(['profile'], { profile }) as never } });
    expect(validateManifest(ok).marketKeys).toEqual(['etf']);
    // 声明了没实现
    expect(codeOf(() => validateManifest(sampleManifest({ facets: { detail: detail(['news'], { profile }) as never } }))))
      .toBe('capability-conflict');
    // 实现了没声明
    expect(codeOf(() => validateManifest(sampleManifest({ facets: { detail: detail(['profile'], { profile, news: profile }) as never } }))))
      .toBe('capability-conflict');
    // 空 sections
    expect(codeOf(() => validateManifest(sampleManifest({ facets: { detail: detail([], {}) as never } }))))
      .toBe('invalid-manifest');
    // 未知 section：不在 DETAIL_SECTIONS 的项一律拒绝（拼错的 section 永远不会被读）。
    expect(codeOf(() => validateManifest(sampleManifest({
      facets: { detail: detail(['quotes'], { quotes: profile }) as never },
    })))).toBe('invalid-manifest');
    // 平面直接拼进场景 id：空数组与非法形状都要在注册期拒绝。
    const withPlanes = (planes: readonly string[]) => sampleManifest({
      facets: { detail: { ...detail(['profile'], { profile }), caps: { sections: ['profile'], planes } } as never },
    });
    expect(() => validateManifest(withPlanes(['stock:cn']))).not.toThrow();
    expect(codeOf(() => validateManifest(withPlanes([])))).toBe('invalid-manifest');
    expect(codeOf(() => validateManifest(withPlanes(['stock cn'])))).toBe('invalid-manifest');
    // planeOf 给了就必须是函数。
    expect(codeOf(() => validateManifest(sampleManifest({
      facets: { detail: { ...detail(['profile'], { profile }), planeOf: 'stock:cn' } as never },
    })))).toBe('invalid-manifest');
  });

  it('lake 切面：caps 必须自洽；lake-only 需要 backfillOnly', () => {
    const create = () => ({ id: 'sse', marketTypes: ['etf'], kinds: ['trade'], bars: {} }) as never;
    const lake = (caps: Record<string, unknown>) => ({ caps: { calendars: { etf: ALWAYS_OPEN_CALENDAR }, ...caps }, create });
    const ok = sampleManifest({
      facets: { lake: lake({ markets: ['etf'], kinds: ['trade'], weightPerMinute: 60, backfillOnly: true }) as never },
    });
    expect(validateManifest(ok).marketKeys).toEqual(['etf']);
    // 没有 history 又没声明 backfillOnly：能回填却读不出来。
    expect(codeOf(() => validateManifest(sampleManifest({
      facets: { lake: lake({ markets: ['etf'], kinds: ['trade'], weightPerMinute: 60 }) as never },
    })))).toBe('capability-conflict');
    // 湖的市场不在 history.caps.markets 里：同样拒绝。
    const base = sampleManifest();
    expect(codeOf(() => validateManifest(sampleManifest({
      facets: {
        ...base.facets,
        history: { ...base.facets.history!, caps: { ...base.facets.history!.caps, markets: ['etf'] } },
        lake: lake({ markets: ['spot'], kinds: ['trade'], weightPerMinute: 60 }) as never,
      },
    })))).toBe('capability-conflict');
    expect(codeOf(() => validateManifest(sampleManifest({
      facets: { lake: lake({ markets: ['etf'], kinds: [], weightPerMinute: 60 }) as never },
    })))).toBe('capability-conflict');
    expect(codeOf(() => validateManifest(sampleManifest({
      facets: { lake: lake({ markets: ['etf'], kinds: ['trade'], weightPerMinute: 0 }) as never },
    })))).toBe('invalid-manifest');
    expect(codeOf(() => validateManifest(sampleManifest({
      facets: { lake: lake({ markets: ['etf'], kinds: ['trade'], weightPerMinute: 60, calendars: { spot: {} } }) as never },
    })))).toBe('capability-conflict');
  });

  it('lake map/maps：二者不能同现、maps 键必须已声明、字段不能为空', () => {
    const create = () => ({ id: 'sse', marketTypes: ['etf'], kinds: ['trade'], bars: {} }) as never;
    const lake = (extra: Record<string, unknown>) => ({
      caps: {
        markets: ['etf'],
        kinds: ['trade'],
        weightPerMinute: 60,
        calendars: { etf: ALWAYS_OPEN_CALENDAR },
        backfillOnly: true,
      },
      create,
      ...extra,
    });
    const manifest = (extra: Record<string, unknown>) => sampleManifest({ facets: { lake: lake(extra) as never } });

    expect(codeOf(() => validateManifest(manifest({
      map: { venue: 'sse', marketType: 'etf' },
      maps: { etf: { venue: 'sse', marketType: 'etf' } },
    })))).toBe('capability-conflict');
    expect(codeOf(() => validateManifest(manifest({
      maps: { spot: { venue: 'sse', marketType: 'etf' } },
    })))).toBe('capability-conflict');
    expect(codeOf(() => validateManifest(manifest({
      map: { venue: ' ', marketType: 'etf' },
    })))).toBe('invalid-manifest');
    expect(codeOf(() => validateManifest(manifest({
      maps: { etf: { venue: 'sse', marketType: '' } },
    })))).toBe('invalid-manifest');
    expect(validateManifest(manifest({
      map: { venue: 'sse', marketType: 'etf' },
    })).marketKeys).toEqual(['etf']);
    expect(validateManifest(manifest({
      maps: { etf: { venue: 'sse', marketType: 'etf' } },
    })).marketKeys).toEqual(['etf']);
  });

  it('lake.maps 不能是空对象', () => {
    const create = () => ({ id: 'sse', marketTypes: ['etf'], kinds: ['trade'], bars: {} }) as never;
    const manifest = sampleManifest({
      facets: {
        lake: {
          caps: { markets: ['etf'], kinds: ['trade'], weightPerMinute: 1, calendars: { etf: ALWAYS_OPEN_CALENDAR }, backfillOnly: true },
          maps: {},
          create,
        },
      },
    });
    expect(codeOf(() => validateManifest(manifest))).toBe('capability-conflict');
  });

  it('execution 切面：modes/methods 非空、markets 子集、credential 数组', () => {
    const create = () => ({ id: 'sse:live:etf', modes: ['live'] }) as never;
    const adapter = () => ({ executorIds: ['live:sse:etf'] }) as never;
    const exec = (caps: Record<string, unknown>, credential: unknown = []) => ({ caps, credential, create, adapter: adapter() });
    const ok = sampleManifest({
      facets: { execution: exec({ modes: ['live'], markets: ['etf'], methods: ['createOrder'] }) as never },
    });
    expect(validateManifest(ok).marketKeys).toEqual(['etf']);
    expect(codeOf(() => validateManifest(sampleManifest({
      facets: { execution: exec({ modes: [], markets: ['etf'], methods: ['createOrder'] }) as never },
    })))).toBe('capability-conflict');
    expect(codeOf(() => validateManifest(sampleManifest({
      facets: { execution: exec({ modes: ['live'], markets: ['etf'], methods: [] }) as never },
    })))).toBe('capability-conflict');
    expect(codeOf(() => validateManifest(sampleManifest({
      facets: { execution: exec({ modes: ['live'], markets: ['spot'], methods: ['createOrder'] }) as never },
    })))).toBe('capability-conflict');
    expect(codeOf(() => validateManifest(sampleManifest({
      facets: { execution: exec({ modes: ['live'], markets: ['etf'], methods: ['createOrder'] }, null) as never },
    })))).toBe('invalid-manifest');
  });

  it('execution 必须带 adapter（不再允许只有 create 的空壳）', () => {
    const manifest = sampleManifest({
      facets: {
        execution: {
          caps: { modes: ['live'], markets: ['etf'], methods: ['createOrder'] },
          credential: [],
          create: () => ({ id: 'live:sse:etf', modes: ['live'] }) as never,
        },
      },
    });
    expect(codeOf(() => validateManifest(manifest))).toBe('invalid-manifest');
  });

  it('execution 覆盖多个市场却不 perMarket → capability-conflict（非 perMarket 只投影第一个）', () => {
    const base = sampleManifest();
    const spot = { ...base.markets[0]!, family: 'spot' as const };
    const perp = {
      ...base.markets[0]!,
      family: 'perp' as const,
      contract: { margin: 'linear' as const, settle: 'USDT' },
    };
    const facet = (perMarket?: boolean) => ({
      caps: { modes: ['live' as const], markets: ['spot', 'linear-usdt'], methods: ['createOrder' as const] },
      credential: [],
      adapter: { executorIds: ['live:sse:spot', 'live:sse:linear-usdt'] } as never,
      ...(perMarket === undefined ? {} : { perMarket }),
      create: () => ({}) as never,
      createIn: () => ({}) as never,
    });
    const manifest = (perMarket?: boolean) => sampleManifest({
      markets: [spot, perp],
      defaultMarket: 'spot',
      facets: { execution: facet(perMarket) as never },
    });
    expect(codeOf(() => validateManifest(manifest()))).toBe('capability-conflict');
    expect(codeOf(() => validateManifest(manifest(false)))).toBe('capability-conflict');
    expect(validateManifest(manifest(true)).marketKeys).toEqual(['spot', 'linear-usdt']);
  });

  it('V6：manifest 会创建的 executorId 必须在 adapter 的闭集里', () => {
    const create = () => ({ id: 'sse:live:etf', modes: ['live'] }) as never;
    const adapter = (ids: string[]) => ({ executorIds: ids }) as never;
    const manifest = (ids: string[], executorId?: (mode: string, market: string) => string) => sampleManifest({
      facets: {
        execution: {
          caps: { modes: ['live'], markets: ['etf'], methods: ['createOrder'] },
          credential: [],
          create,
          adapter: adapter(ids),
          ...(executorId === undefined ? {} : { executorId: executorId as never }),
        },
      },
    });
    expect(validateManifest(manifest(['live:sse:etf'])).marketKeys).toEqual(['etf']);
    expect(codeOf(() => validateManifest(manifest(['live:other:etf'])))).toBe('capability-conflict');
    // 自定义 id 语法也只认 adapter 里的那一份。
    expect(codeOf(() => validateManifest(manifest(['live:sse:etf'], () => 'custom:live'))))
      .toBe('capability-conflict');
    expect(validateManifest(manifest(['custom:live'], () => 'custom:live')).marketKeys).toEqual(['etf']);
  });

  it('V6 的默认市场取 execution.caps.markets[0]（不是 manifest.markets[0]）', () => {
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
    expect(validateManifest(manifest).marketKeys).toEqual(['spot', 'etf']);
    const wrong = sampleManifest({
      markets: [spot, etf],
      facets: {
        ...base.facets,
        execution: {
          caps: { modes: ['live'], markets: ['etf'], methods: ['createOrder'] },
          credential: [],
          adapter: { executorIds: ['live:sse:spot'] } as never,
          create: () => ({}) as never,
        },
      },
    });
    expect(codeOf(() => validateManifest(wrong))).toBe('capability-conflict');
  });

  it('markets[].assetClass 必须是已知品种类别', () => {
    const base = sampleManifest();
    const manifest = sampleManifest({ markets: [{ ...base.markets[0]!, assetClass: 'nope' as never }] });
    expect(codeOf(() => validateManifest(manifest))).toBe('invalid-manifest');
  });

  it('markets[].tick 必须是有限正数（Infinity / NaN / 0 都拒绝）', () => {
    const base = sampleManifest();
    for (const tick of [
      { price: Number.POSITIVE_INFINITY, amount: 1 },
      { price: 1, amount: Number.NEGATIVE_INFINITY },
      { price: Number.NaN, amount: 1 },
      { price: 0, amount: 1 },
    ]) {
      const manifest = sampleManifest({ markets: [{ ...base.markets[0]!, tick }] });
      expect(codeOf(() => validateManifest(manifest)), JSON.stringify(tick)).toBe('invalid-manifest');
    }
  });

  it('V5 只对 stream.caps.markets 覆盖的市场抽样（stream 只推 spot 合法）', () => {
    const base = sampleManifest();
    const spot = { ...base.markets[0]!, family: 'spot' as const };
    const perp = {
      ...base.markets[0]!,
      family: 'perp' as const,
      contract: { margin: 'linear' as const, settle: 'USDT' },
    };
    const probe = (spec: { series: { family: string } }) => {
      if (spec.series.family !== 'spot') throw new Error('不该抽样未覆盖的市场');
      return 'sse#spot';
    };
    const manifest = sampleManifest({
      markets: [spot, perp],
      facets: {
        ...base.facets,
        stream: {
          caps: { channels: ['bars'], markets: ['spot'], unwatch: true, connKey: probe },
          connect: async () => {
            throw new Error('unused');
          },
        },
      },
    });
    expect(validateManifest(manifest).marketKeys).toEqual(['spot', 'linear-usdt']);
  });

  it('V5 把 connKey 的异常折成 capability-conflict，并点名 channel/market', () => {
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
    expect(codeOf(() => validateManifest(manifest))).toBe('capability-conflict');
    expect(() => validateManifest(manifest)).toThrow(/channel 'bars'.*market 'etf'.*boom/);
  });

  it('clock / clocks 缺 sessions（或不是数组）→ invalid-manifest（不在快照时抛裸 TypeError）', () => {
    const base = sampleManifest();
    const noSessions = sampleManifest({
      markets: [{ ...base.markets[0]!, clock: { timezone: 'UTC' } as never }],
    });
    expect(codeOf(() => validateManifest(noSessions))).toBe('invalid-manifest');

    const badSessions = sampleManifest({
      markets: [{ ...base.markets[0]!, clock: { timezone: 'UTC', sessions: 'x' } as never }],
    });
    expect(codeOf(() => validateManifest(badSessions))).toBe('invalid-manifest');

    const badExtended = sampleManifest({
      markets: [{
        ...base.markets[0]!,
        clock: { timezone: 'UTC', sessions: [], extended: 'x' } as never,
      }],
    });
    expect(codeOf(() => validateManifest(badExtended))).toBe('invalid-manifest');

    const badClocks = sampleManifest({
      markets: [{ ...base.markets[0]!, clocks: { '.HK': { timezone: 'UTC' } } as never }],
    });
    expect(codeOf(() => validateManifest(badClocks))).toBe('invalid-manifest');
  });

  it('stream 切面被接受；空 channels 或空 connKey → capability-conflict', () => {
    const base = sampleManifest();
    const probe = (spec: { series: { symbol: string } }) => `sse#${spec.series.symbol}`;
    const connect = async () => ({
      ready: Promise.resolve(),
      subscribe: () => {},
      frames: (async function* () {})(),
      close: async () => {},
    });
    const ok = sampleManifest({
      facets: { ...base.facets, stream: { caps: { channels: ['bars'], unwatch: true, connKey: probe }, connect } },
    });
    expect(validateManifest(ok).manifest.facets.stream).toBeDefined();

    const empty = sampleManifest({
      facets: { ...base.facets, stream: { caps: { channels: [], unwatch: true, connKey: probe }, connect } as never },
    });
    expect(codeOf(() => validateManifest(empty))).toBe('capability-conflict');

    const badKey = sampleManifest({
      facets: { ...base.facets, stream: { caps: { channels: ['bars'], unwatch: true, connKey: () => '  ' }, connect } },
    });
    expect(codeOf(() => validateManifest(badKey))).toBe('capability-conflict');

    // V4：unwatch 是协议事实，不能缺；周期要能归一为契约写法；markets 必须是声明市场的子集。
    const noUnwatch = sampleManifest({
      facets: { ...base.facets, stream: { caps: { channels: ['bars'], connKey: probe }, connect } as never },
    });
    expect(codeOf(() => validateManifest(noUnwatch))).toBe('invalid-manifest');
    const badTimeframe = sampleManifest({
      facets: { ...base.facets, stream: { caps: { channels: ['bars'], unwatch: true, timeframes: ['1q'], connKey: probe }, connect } as never },
    });
    expect(codeOf(() => validateManifest(badTimeframe))).toBe('capability-conflict');
    const velaTimeframe = sampleManifest({
      facets: { ...base.facets, stream: { caps: { channels: ['bars'], unwatch: true, timeframes: ['60', 'D'], connKey: probe }, connect } },
    });
    expect(validateManifest(velaTimeframe).manifest.facets.stream!.caps.timeframes).toEqual(['1h', '1d']);
    const badMarket = sampleManifest({
      facets: { ...base.facets, stream: { caps: { channels: ['bars'], unwatch: true, markets: ['spot'], connKey: probe }, connect } as never },
    });
    expect(codeOf(() => validateManifest(badMarket))).toBe('capability-conflict');
  });
  it('未知切面键 → unsupported-feature（不静默忽略）', () => {
    const bad = sampleManifest({ facets: { ...sampleManifest().facets, orders: {} } as never });
    expect(codeOf(() => validateManifest(bad))).toBe('unsupported-feature');
  });
  it('与已注册的 venue 撞 id → duplicate-venue', () => {
    expect(codeOf(() => validateManifest(sampleManifest(), [{ id: 'sse', markets: ['etf'] }]))).toBe('duplicate-venue');
  });
});

describe('空 markets 的详情源', () => {
  it('只有 detail 切面时允许空 markets', () => {
    const manifest = sampleManifest({
      markets: [],
      facets: {
        detail: {
          caps: { sections: ['news'] },
          accepts: () => true,
          news: async () => ({ ok: true as const, data: { section: 'news' as const, items: [] }, asOf: 1 }),
        },
      },
    });
    expect(() => validateManifest(manifest)).not.toThrow();
  });

  it('空 markets 且没有 detail → invalid-manifest', () => {
    expect(() => validateManifest(sampleManifest({ markets: [], facets: {} })))
      .toThrow(/没有声明任何市场/);
  });
});
