/** 入口：行情/详情走 manifest，七张发现页卡片走 dataset 与 `investHomeCards` 两个接缝。 */

import { describe, expect, it } from 'vitest';
import type { DatasetProvider, VenueManifest } from 'dsh-invest';
import type { HomeCardRegistration } from 'dsh-invest-home';
import { apply, name } from '../src/index.ts';

/** 一次 apply 的记账与宿主替身。 */
function fakeHost(services: Record<string, unknown>) {
  const injections: Array<{
    deps: readonly string[];
    run: (injected: { get(name: string): unknown }) => (() => void) | void;
  }> = [];
  const effects: Array<() => void> = [];
  const warnings: string[] = [];
  const manifests: VenueManifest[] = [];
  const datasets: DatasetProvider[] = [];
  const cards: Array<HomeCardRegistration & { readonly id: string }> = [];
  const bindings: Array<{ scene: string; source: string }> = [];

  const invest = {
    provideVenues(batch: readonly VenueManifest[]) {
      manifests.push(...batch);
      return () => { manifests.length = 0; };
    },
    provideDatasets(batch: readonly DatasetProvider[]) {
      datasets.push(...batch);
      return () => { datasets.length = 0; };
    },
    provideSceneBinding(binding: { scene: string; source: string }) {
      bindings.push(binding);
      return () => {};
    },
  };
  const investHomeCards = {
    register(ctx: { readonly fiber?: { readonly name?: string } }, card: HomeCardRegistration) {
      const id = `${ctx.fiber?.name ?? 'dsh-invest-provider-eastmoney'}:${card.local}`;
      const entry = { ...card, id };
      cards.push(entry);
      return () => {
        const at = cards.findIndex((one) => one.id === id);
        if (at >= 0) cards.splice(at, 1);
      };
    },
  };
  const resolved = { invest, investHomeCards, ...services };

  const ctx = {
    fiber: { name: 'dsh-invest-provider-eastmoney' },
    effect(run: () => (() => void) | void, label?: string) {
      void label;
      const dispose = run();
      effects.push(typeof dispose === 'function' ? dispose : () => {});
    },
    inject(
      deps: readonly string[],
      run: (injected: { get(name: string): unknown }) => (() => void) | void,
    ) {
      injections.push({ deps, run });
      return { dispose() {} };
    },
    logger: { warn: (message: string) => { warnings.push(message); } },
  };

  return { injections, effects, warnings, manifests, datasets, cards, bindings, resolved, ctx };
}

/** 跑 apply 并把注入回调立即执行（模拟服务已经到位）。 */
function start(services: Record<string, unknown> = {}) {
  const host = fakeHost(services);
  apply(host.ctx as never);
  for (const injection of host.injections) {
    injection.run({ get: (dep: string) => host.resolved[dep as keyof typeof host.resolved] });
  }
  return host;
}

describe('apply', () => {
  it('自荐行情页与首页的场景绑定', () => {
    const host = start();
    expect(host.bindings.map((one) => one.scene)).toEqual(expect.arrayContaining([
      'market:breadth',
      'market:a-share-indices',
      'market:world-indices',
      'instrument:etf-holdings',
      'instrument:shareholder-count',
      'market:a-share-movers',
      'home:ranking:sina.world-indices',
      'home:ranking:dsh-invest-home.ths-hot',
      'home:ranking:sina.convertible-gainers',
      'home:ranking:sina.convertible-amount',
      'home:ranking:sina.convertible-losers',
      'home:today',
      'home:hot-stocks',
      'home:hot-sectors',
      'home:limit-up',
      'home:turnover',
      'home:capital-flow',
      'home:calendar',
      'market:a-share-margin',
      'market:a-share-distribution',
      'market:a-share-size',
      'market:a-share-limit-up-review',
      'market:headlines',
      'market:flash',
      'market:hotspots',
      'market:hot-sectors',
      'market:turnover',
      'market:capital-flow',
    ]));
    expect(host.bindings.filter((one) => one.source === 'eastmoney:convertible-quotes')).toHaveLength(4);
    expect(host.bindings.some((one) => one.scene === 'home:ranking:sina.world-indices'
      && one.source === 'eastmoney:world-indices')).toBe(true);
    expect(host.bindings.some((one) => one.scene === 'home:ranking:dsh-invest-home.ths-hot'
      && one.source === 'eastmoney:hot-rank')).toBe(true);
  });

  it('用三个动态注入注册行情、榜单、八张卡片与研报下载动作', () => {
    const host = start();
    expect(host.injections.map((one) => one.deps)).toEqual([['invest'], ['investActions'], ['investHomeCards']]);

    expect(name).toBe('dsh-invest-provider-eastmoney');

    expect(host.manifests).toHaveLength(10);
    const manifest = host.manifests.find((m) => m.id === 'eastmoney.sh.stock')!;
    expect(manifest.id).toBe('eastmoney.sh.stock');
    expect(Object.keys(manifest.facets).sort()).toEqual(['catalog', 'detail', 'execution', 'history', 'lake', 'quote', 'stream']);
    expect(manifest.markets.length).toBeGreaterThan(0);

    const detail = manifest.facets.detail!;
    expect(detail.caps.sections).toEqual(['news', 'profile']);
    expect(detail.priority).toBe(100);
    expect(typeof detail.news).toBe('function');
    expect(typeof detail.profile).toBe('function');
    expect(manifest.facets.stream?.caps.channels).toEqual(['bars', 'ticker', 'orderbook']);

    expect(host.datasets.map((one) => one.id)).toEqual([
      'eastmoney:hot-stocks', 'eastmoney:hot-sectors', 'eastmoney:limit-up',
      'eastmoney:breadth', 'eastmoney:distribution', 'eastmoney:size-style',
      'eastmoney:index-quotes', 'eastmoney:a-share-movers', 'eastmoney:hotspots',
      'eastmoney:capital-flow', 'eastmoney:margin-trading', 'eastmoney:calendar', 'eastmoney:ma',
      'eastmoney:headlines', 'eastmoney:flash', 'eastmoney:trends',
      'eastmoney:symbol-trends',
      'eastmoney:index-constituents', 'eastmoney:board-members',
      'eastmoney:stock-sectors', 'eastmoney:stock-fund-flow',
      'eastmoney:stock-research', 'eastmoney:stock-ownership',
      'eastmoney:etf-holdings', 'eastmoney:etf-quotes',
      'eastmoney:convertible-quotes', 'eastmoney:world-indices', 'eastmoney:turnover',
      'eastmoney:hk-movers', 'eastmoney:us-movers',
      'eastmoney:st-risk', 'eastmoney:lockup', 'eastmoney:lhb',
      'eastmoney:monitor', 'eastmoney:anomaly', 'eastmoney:ipo-calendar', 'eastmoney:hot-rank',
      'eastmoney:limit-pools', 'eastmoney:board-flow', 'eastmoney:industry-research',
      'eastmoney:convertible-bonds', 'eastmoney:lpr',
      'eastmoney:earnings-forecast', 'eastmoney:institution-survey', 'eastmoney:holder-trades',
      'eastmoney:buyback', 'eastmoney:chip-distribution', 'eastmoney:pledge',
    ]);
    expect(host.cards.map((one) => one.id)).toEqual([
      'dsh-invest-provider-eastmoney:ma',
      'dsh-invest-provider-eastmoney:data-center',
      'dsh-invest-provider-eastmoney:st-risk',
      'dsh-invest-provider-eastmoney:lockup',
      'dsh-invest-provider-eastmoney:lhb',
      'dsh-invest-provider-eastmoney:monitor',
      'dsh-invest-provider-eastmoney:anomaly',
      'dsh-invest-provider-eastmoney:ipo-calendar',
    ]);
    // 静态入口没有 dataset:它不订阅数据,所以不会因缺 dataset 不可用。
    expect(host.cards[1]?.dataset).toBeUndefined();
    expect(host.cards[1]?.target).toEqual({ kind: 'page', pageId: 'market' });
  });

  it('effect 撤销后行情、榜单与卡片都摘掉', () => {
    const host = start();
    for (const dispose of [...host.effects].reverse()) dispose();
    expect(host.manifests).toEqual([]);
    expect(host.datasets).toEqual([]);
    expect(host.cards).toEqual([]);
  });

  it('详情切面的 accepts 认 CN 四家 venue,不认其它 venue', () => {
    const host = start();
    const detail = host.manifests.find((m) => m.facets.detail !== undefined)!.facets.detail!;
    expect(detail.accepts({ venue: 'sse', symbol: '510050' })).toBe(true);
    expect(detail.accepts({ venue: 'szse', symbol: '159915' })).toBe(true);
    expect(detail.accepts({ venue: 'eastmoney.sh.etf', symbol: '510300' })).toBe(true);
    expect(detail.accepts({ venue: 'tencent', symbol: '600519' })).toBe(true);
    expect(detail.accepts({ venue: 'binance', symbol: '510050' })).toBe(false);
    expect(detail.accepts({ venue: 'fmp', symbol: 'AAPL' })).toBe(false);
  });
});

describe('降级', () => {
  it('服务缺席只告警，不抛', () => {
    const host = fakeHost({ invest: undefined, investHomeCards: undefined });
    expect(() => apply(host.ctx as never)).not.toThrow();
    for (const injection of host.injections) {
      expect(() => injection.run({ get: () => undefined })).not.toThrow();
    }
    expect(host.warnings.length).toBeGreaterThan(0);
    expect(host.manifests).toEqual([]);
    expect(host.datasets).toEqual([]);
    expect(host.cards).toEqual([]);
  });

  it('ctx.inject 不可用（老宿主）只告警', () => {
    const warnings: string[] = [];
    expect(() => apply({
      effect() {},
      logger: { warn: (message: string) => { warnings.push(message); } },
    } as never)).not.toThrow();
    expect(warnings.length).toBeGreaterThan(0);
  });
});

describe('effect 失败回滚', () => {
  it('ctx.effect 在回调之后抛错时，已完成的注册被撤销并告警', () => {
    const datasets: string[] = [];
    const cards: string[] = [];
    const warnings: string[] = [];
    const invest = {
      provideVenues: () => () => {},
      provideDatasets: (batch: readonly DatasetProvider[]) => {
        datasets.push(...batch.map((one) => one.id));
        return () => { datasets.length = 0; };
      },
    };
    const investHomeCards = {
      register(ctx: { readonly fiber?: { readonly name?: string } }, card: HomeCardRegistration) {
        const id = `${ctx.fiber?.name ?? 'dsh-invest-provider-eastmoney'}:${card.local}`;
        cards.push(id);
        return () => {
          const at = cards.indexOf(id);
          if (at >= 0) cards.splice(at, 1);
        };
      },
    };
    const ctx = {
      fiber: { name: 'dsh-invest-provider-eastmoney' },
      effect(run: () => (() => void) | void) {
        run();
        // cordis 在 effect 回调之后才报错：注册已经发生，必须被撤销。
        throw new Error('effect failed after callback');
      },
      inject(
        _deps: readonly string[],
        run: (injected: { get(name: string): unknown }) => (() => void) | void,
      ) {
        run({ get: (name: string) => name === 'invest' ? invest : investHomeCards });
        return { dispose() {} };
      },
      logger: { warn: (message: string) => { warnings.push(message); } },
    };

    expect(() => apply(ctx as never)).not.toThrow();
    expect(warnings.length).toBeGreaterThan(0);
    expect(datasets).toEqual([]);
    expect(cards).toEqual([]);
  });
});
