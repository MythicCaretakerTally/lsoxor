// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactElement } from 'react';
import type { DatasetEvent, InvestDataApi } from 'dsh-invest/client/service';
import { RankingPanel } from '../../../src/client/rankings/panel.tsx';
import type { RankingEntry, RankingPanelComponent, RankingPanelProps } from '../../../src/client/rankings/types.ts';
import { DICT_ZH } from '../../../src/client/i18nZh.ts';
import type { HomeRankingView } from '../../../src/shared/rankings.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.restoreAllMocks();
});

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  readonly observe = vi.fn();
  readonly disconnect = vi.fn();
  private readonly callback: IntersectionObserverCallback;
  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    FakeIntersectionObserver.instances.push(this);
  }
  trigger(): void {
    this.callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
}

const ENTRY: RankingEntry = {
  id: 'demo:rows',
  label: { zh: '涨幅', en: 'Gainers' },
  category: 'a-share',
  dataset: { id: 'demo:rows' },
  itemsPath: 'items',
  row: { idPath: 'id', namePath: 'name' },
  columns: [{ key: 'c', label: { zh: '涨跌', en: 'Change' }, path: 'changePct', kind: 'percent', tone: 'change' }],
  instrumentOf: (row) => ({ id: `inst:${String(row['id'])}`, target: { venue: 'inst', ticker: String(row['id']) }, name: String(row['name']) }),
};

const COMPONENT: RankingPanelComponent = Object.assign(
  (props: RankingPanelProps) => props.renderDefault(),
  { ranking: ENTRY },
);

interface Fake {
  readonly api: InvestDataApi;
  readonly subscribe: ReturnType<typeof vi.fn>;
  readonly subscribeScene: ReturnType<typeof vi.fn>;
  readonly off: ReturnType<typeof vi.fn>;
  emit(data: unknown): void;
  fail(error: unknown): void;
}

function makeData(options: {
  readonly peek?: (dataset: string, params: unknown) => DatasetEvent | undefined;
  readonly peekScene?: (dataset: string, params: unknown) => DatasetEvent | undefined;
} = {}): Fake {
  let onData: ((event: { data: unknown; asOf: number }) => void) | undefined;
  let onError: ((error: unknown) => void) | undefined;
  const off = vi.fn();
  const recorder = () =>
    vi.fn((_d: string, _p: unknown, next: typeof onData, error?: typeof onError) => {
      onData = next;
      onError = error;
      return off;
    });
  const subscribe = recorder();
  const subscribeScene = recorder();
  return {
    api: {
      subscribe: subscribe as unknown as InvestDataApi['subscribe'],
      refresh: vi.fn(),
      peek: vi.fn(options.peek ?? (() => undefined)),
      ready: async (): Promise<void> => {},
      scene: {
        subscribe: subscribeScene as unknown as InvestDataApi['subscribe'],
        refresh: vi.fn(),
        peek: vi.fn(options.peekScene ?? (() => undefined)),
      },
      status: () => 'live' as const,
    },
    subscribe,
    subscribeScene,
    off,
    emit(data) { onData?.({ data, asOf: Date.parse('2026-11-28T15:30:00+08:00') }); },
    fail(error) { onError?.(error); },
  };
}

function render(fake: Fake, options: {
  readonly entry?: RankingEntry;
  readonly component?: RankingPanelComponent;
  readonly openInstrument?: (id: string, template?: string, name?: string) => void;
  readonly view?: HomeRankingView;
} = {}): Mounted {
  return mount(createElement(RankingPanel, {
    entry: options.entry ?? ENTRY,
    component: options.component ?? COMPONENT,
    pageActive: true,
    categoryActive: true,
    locale: 'zh',
    data: fake.api,
    ...(options.view === undefined ? {} : { view: options.view }),
    openInstrument: (options.openInstrument ?? (() => undefined)) as never,
  }));
}

describe('榜单面板', () => {
  beforeEach(() => {
    FakeIntersectionObserver.instances = [];
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = FakeIntersectionObserver;
  });

  it('ready 画名次/名称/涨跌，行数不足一段时表尾说全部加载', async () => {
    const fake = makeData();
    mounted = render(fake);
    await flush(() => {
      fake.emit({ items: [
        { id: 'a', name: '九阳股份', changePct: 3.7 },
        { id: 'b', name: '华胜天成', changePct: -1.2 },
      ] });
    });
    expect(mounted.queryAll('.dsh-invest-home-ranking-row')).toHaveLength(2);
    expect(mounted.text()).toContain('九阳股份');
    expect(mounted.text()).toContain('+3.70%');
    expect(mounted.text()).toContain(DICT_ZH['ranking.allLoaded'].replace('{count}', '2'));
  });

  it('行点击走 openInstrument', async () => {
    const fake = makeData();
    const open = vi.fn();
    mounted = render(fake, { openInstrument: open });
    await flush(() => { fake.emit({ items: [{ id: 'a', name: 'A', changePct: 1 }] }); });
    (mounted.query('.dsh-invest-home-ranking-row') as HTMLElement).click();
    expect(open).toHaveBeenCalledWith({ venue: 'inst', ticker: 'a' }, undefined, 'A');
  });

  it('没有标的映射的行不是按钮,也不画成可点', async () => {
    const fake = makeData();
    const plain: RankingEntry = { ...ENTRY, instrumentOf: undefined };
    mounted = render(fake, { entry: plain });
    await flush(() => { fake.emit({ items: [{ id: 'a', name: 'A', changePct: 1 }] }); });
    expect(mounted.queryAll('button.dsh-invest-home-ranking-row')).toHaveLength(0);
    expect(mounted.query('li.dsh-invest-home-ranking-row[data-static="true"]')).not.toBeNull();
  });

  it('首帧未到时画骨架，不画空列表', () => {
    const fake = makeData();
    mounted = render(fake);
    expect(mounted.query('.dsh-invest-home-ranking-skeleton')).not.toBeNull();
    expect(mounted.text()).toContain(DICT_ZH['ranking.loading']);
  });

  it('失败且有重试', async () => {
    const fake = makeData();
    mounted = render(fake);
    await flush(() => { fake.fail(new Error('上游限速')); });
    expect(mounted.text()).toContain('上游限速');
    expect(mounted.text()).toContain(DICT_ZH['card.retry']);
    await flush(() => { (mounted!.query('.dsh-invest-home-ranking-retry') as HTMLElement).click(); });
    expect(fake.api.refresh).toHaveBeenCalledTimes(1);
    expect(fake.subscribe).toHaveBeenCalledTimes(1);
  });

  it('空数据说暂无数据', async () => {
    const fake = makeData();
    mounted = render(fake);
    await flush(() => { fake.emit({ items: [] }); });
    expect(mounted.text()).toContain(DICT_ZH['ranking.noData']);
  });

  it('载荷点名 unavailable 时说数据暂不可用', async () => {
    const fake = makeData();
    const entry: RankingEntry = {
      ...ENTRY,
      itemsPath: 'industry',
      unavailablePath: 'unavailable',
      section: 'industry',
    };
    const component: RankingPanelComponent = Object.assign(
      (props: RankingPanelProps) => props.renderDefault(),
      { ranking: entry },
    );
    mounted = render(fake, { entry, component });
    await flush(() => { fake.emit({ industry: [], unavailable: ['industry'] }); });
    expect(mounted.text()).toContain(DICT_ZH['ranking.unavailable']);
  });

  it('超过一段时先画一段，滚到底再补到全部', async () => {
    const fake = makeData();
    mounted = render(fake);
    await flush(() => {
      fake.emit({ items: Array.from({ length: 25 }, (_, index) => ({
        id: `s${index}`, name: `S${index}`, changePct: index,
      })) });
    });
    expect(mounted.queryAll('.dsh-invest-home-ranking-row')).toHaveLength(20);
    expect(mounted.text()).not.toContain(DICT_ZH['ranking.allLoaded'].replace('{count}', '25'));
    await flush(() => { FakeIntersectionObserver.instances.at(-1)?.trigger(); });
    expect(mounted.queryAll('.dsh-invest-home-ranking-row')).toHaveLength(25);
    expect(mounted.text()).toContain(DICT_ZH['ranking.allLoaded'].replace('{count}', '25'));
  });

  it('先吃持久层的旧数据，再被第一帧覆盖', async () => {
    const fake = makeData({
      peek: () => ({
        data: { items: [{ id: 'cached', name: '缓存行', changePct: 1.2 }] },
        // 本地墙钟时间：`clockOf` 按 getHours/getMinutes 渲染，写死 +08:00 的瞬间会在
        // UTC runner 上显示成 06:00。
        asOf: new Date(2026, 10, 28, 14, 0, 0).getTime(),
        stale: true,
      }),
    });
    mounted = render(fake);
    await flush(() => undefined);
    expect(mounted.text()).toContain('缓存行');
    expect(mounted.text()).toContain(DICT_ZH['ranking.cachedAt'].replace('{time}', '14:00'));
    await flush(() => { fake.emit({ items: [{ id: 'live', name: '实时行', changePct: 2 }] }); });
    expect(mounted.text()).toContain('实时行');
  });

  it('场景身份没有旧数据时，读兜底 dataset 身份的旧数据', async () => {
    const fake = makeData({
      peek: (dataset) => (dataset === 'demo:rows'
        ? {
          data: { items: [{ id: 'fallback', name: '兜底缓存行', changePct: 0.8 }] },
          asOf: Date.parse('2026-11-28T13:20:00+08:00'),
          stale: true,
        }
        : undefined),
    });
    const view: HomeRankingView = {
      id: 'demo:rows',
      category: 'a-share',
      label: ENTRY.label,
      order: 10,
      itemsPath: 'items',
      dataset: { id: 'demo:rows', params: { limit: 100 } },
      available: true,
      resolved: { id: 'home:ranking:demo.rows', params: { limit: 5 }, via: 'scene' },
    };
    mounted = render(fake, { view });
    await flush(() => undefined);
    expect(fake.api.scene.peek).toHaveBeenCalledWith('home:ranking:demo.rows', { limit: 5 });
    expect(fake.api.peek).toHaveBeenCalledWith('demo:rows', {});
    expect(mounted.text()).toContain('兜底缓存行');
  });

  it('空数据的兼容列不画，剩下的列按优先级给唯一档位', async () => {
    const fake = makeData();
    const entry: RankingEntry = {
      ...ENTRY,
      columns: [
        { key: 'mainNet', label: { zh: '主力净额', en: 'Main net' }, path: 'mainNet', kind: 'money' },
        { key: 'netAmount', label: { zh: '净额', en: 'Net' }, path: 'netAmount', kind: 'money', tier: 'secondary' },
        { key: 'changePct', label: { zh: '涨跌', en: 'Change' }, path: 'changePct', kind: 'percent', tone: 'change', tier: 'secondary' },
      ],
    };
    mounted = render(fake, { entry });
    await flush(() => {
      fake.emit({ items: [{ id: 'a', name: 'A', netAmount: 1200, changePct: 1 }] });
    });
    const head = mounted.queryAll('.dsh-invest-home-ranking-head .dsh-invest-home-ranking-metric');
    expect(head.map((one) => one.textContent)).toEqual(['净额', '涨跌']);
    expect(head.map((one) => one.getAttribute('data-tier'))).toEqual(['primary', 'secondary']);
    const row = mounted.queryAll('.dsh-invest-home-ranking-row .dsh-invest-home-ranking-metric');
    expect(row.map((one) => one.getAttribute('data-col'))).toEqual(['netAmount', 'changePct']);
  });

  it('宿主视图把订阅切到场景身份', async () => {
    const fake = makeData();
    const view: HomeRankingView = {
      id: 'demo:rows',
      category: 'a-share',
      label: ENTRY.label,
      order: 10,
      itemsPath: 'items',
      dataset: { id: 'demo:rows', params: { limit: 100 } },
      available: true,
      resolved: { id: 'home:ranking:demo.rows', params: { limit: 5 }, via: 'scene' },
    };
    mounted = render(fake, { view });
    expect(fake.subscribeScene).toHaveBeenCalledWith('home:ranking:demo.rows', { limit: 5 }, expect.any(Function), expect.any(Function), expect.any(Function));
    expect(fake.subscribe).not.toHaveBeenCalled();
    await flush(() => { fake.emit({ items: [{ id: 'a', name: 'A', changePct: 1 }] }); });
    expect(mounted.text()).toContain('A');
  });
});
