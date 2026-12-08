// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ComponentType, type ReactElement } from 'react';
import type { InvestDataApi } from 'dsh-invest/client/service';
import type { HomeCardView } from '../../../src/shared/cards.ts';
import type { HomeLayoutSnapshot } from '../../../src/host/registry.ts';
import type { SlotsLike } from '../../../src/client/types.ts';
import type { HomeCardDetailProps } from '../../../src/client/discover/detail-props.ts';
import { HOME_CARD_DETAILS_SLOT } from '../../../src/client/constants.ts';
import { createHomeCardPage } from '../../../src/client/pages/card-page.tsx';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

interface Seed { readonly options: Record<string, unknown>; readonly component: unknown; }
interface Handler { readonly onData: (event: { readonly data: unknown; readonly asOf: number }) => void; }

function makeData(): { api: InvestDataApi; emit(dataset: string, event: { data: unknown; asOf: number }): void } {
  const handlers = new Map<string, Set<Handler>>();
  const subscribe = ((dataset: string, _params: unknown, onData: Handler['onData']) => {
    const set = handlers.get(dataset) ?? new Set<Handler>();
    handlers.set(dataset, set);
    set.add({ onData });
    return () => { set.delete({ onData } as unknown as Handler); };
  }) as unknown as InvestDataApi['subscribe'];
  const refresh = vi.fn();
  const peek = vi.fn(() => undefined);
  return {
    api: {
      subscribe,
      refresh,
      peek,
      scene: { subscribe, refresh, peek },
      status: () => 'live' as const,
    },
    emit(dataset, event) {
      for (const handler of [...(handlers.get(dataset) ?? [])]) handler.onData(event);
    },
  };
}

function slotsOf(details: readonly Seed[]): SlotsLike {
  return {
    inject(_name, fn) { const off = fn(); return () => { if (typeof off === 'function') off(); }; },
    register() { return () => undefined; },
    entries: (name: string) => (name === HOME_CARD_DETAILS_SLOT ? details : []),
    subscribe: () => () => undefined,
  };
}

function cardOf(): HomeCardView {
  return {
    id: 'dsh-invest-provider-eastmoney:hot-stocks',
    local: 'hot-stocks',
    variants: [],
    name: { zh: '热门股票', en: 'Hot stocks' },
    description: { zh: '热门股票', en: 'Hot stocks' },
    available: true,
    enabled: true,
    position: 0,
    span: 1,
    target: { kind: 'detail' },
  } as HomeCardView;
}

function snapshotOf(card: HomeCardView): HomeLayoutSnapshot {
  return { revision: 1, persisted: true, status: 'ready', cards: [{ local: card.local, selected: card.id, enabled: true, span: 1 }], catalog: [card] };
}

function detailOf(label: string, probe?: { props: HomeCardDetailProps[] }): ComponentType<HomeCardDetailProps> {
  return function Detail(props: HomeCardDetailProps): ReactElement {
    probe?.props.push(props);
    return createElement('div', null, label);
  };
}

let mounted: Mounted | undefined;
beforeEach(() => { mounted = undefined; });
afterEach(() => { mounted?.unmount(); mounted = undefined; vi.restoreAllMocks(); });

const t = (key: string) => key;

describe('HomeCardPage', () => {
  it('按 cardId 渲染详情组件，close 走页面 back', async () => {
    const data = makeData();
    const card = cardOf();
    const probe = { props: [] as HomeCardDetailProps[] };
    const page = createHomeCardPage({
      slots: slotsOf([{ options: { id: card.id, priority: 0 }, component: detailOf('热门股票详情', probe) }]),
      data: data.api,
      openInstrument: () => true,
      openPage: () => true,
    });
    const back = vi.fn();
    mounted = mount(createElement(page, { params: { cardId: card.id }, back, t }));
    await flush(() => { data.emit('dsh-invest-home:layout', { data: snapshotOf(card), asOf: 1 }); });
    expect(mounted.text()).toContain('热门股票详情');
    expect(probe.props.at(-1)?.card.id).toBe(card.id);
    probe.props.at(-1)?.close();
    expect(back).toHaveBeenCalled();
  });

  it('入口带着卡片视图时,布局首帧还没到也能直接画详情', () => {
    const data = makeData();
    const card = cardOf();
    const page = createHomeCardPage({
      slots: slotsOf([{ options: { id: card.id, priority: 0 }, component: detailOf('热门股票详情') }]),
      data: data.api,
      openInstrument: () => true,
      openPage: () => true,
    });
    mounted = mount(createElement(page, { params: { cardId: card.id, card }, back: () => undefined, t }));
    // 不推布局帧:详情仍然直接出现,不会先闪一下「暂无详情」。
    expect(mounted.text()).toContain('热门股票详情');
  });

  it('只带 cardId 时,布局还没到说「正在读取」而不是「暂无详情」', () => {
    const data = makeData();
    const page = createHomeCardPage({
      slots: slotsOf([]),
      data: data.api,
      openInstrument: () => true,
      openPage: () => true,
    });
    mounted = mount(createElement(page, { params: { cardId: 'eastmoney:calendar' }, back: () => undefined, t }));
    expect(mounted.text()).toContain('正在读取详情');
    expect(mounted.text()).not.toContain('暂无详情');
  });

  it('header 右上角画状态章,详情 body 不再重复过期提示', () => {
    const data = makeData();
    const card = { ...cardOf(), dataset: { id: 'test:data' } } as HomeCardView;
    (data.api as unknown as { peek: () => unknown }).peek = () => ({
      data: { n: 1 },
      asOf: 1,
      stale: true,
    });
    const page = createHomeCardPage({
      slots: slotsOf([{ options: { id: card.id, priority: 0 }, component: detailOf('热门股票详情') }]),
      data: data.api,
      openInstrument: () => true,
      openPage: () => true,
    });
    mounted = mount(createElement(page, { params: { cardId: card.id, card }, back: () => undefined, t }));
    const chip = mounted.query('.dsh-invest-home-card-chip');
    expect(chip?.textContent).toBe('缓存');
    expect(chip?.getAttribute('role')).toBe('status');
    expect(mounted.query('.dsh-invest-page-actions')?.contains(chip ?? null)).toBe(true);
  });

  it('没有详情组件时渲染空态而不是抛错', async () => {
    const data = makeData();
    const card = cardOf();
    const page = createHomeCardPage({
      slots: slotsOf([]),
      data: data.api,
      openInstrument: () => true,
      openPage: () => true,
    });
    mounted = mount(createElement(page, { params: { cardId: card.id }, back: () => undefined, t }));
    await flush(() => { data.emit('dsh-invest-home:layout', { data: snapshotOf(card), asOf: 1 }); });
    expect(mounted.text()).toContain('暂无详情');
  });
});
