// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 价格预警列表/编辑器/详情：状态、打开、校验与命中。
 */

import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import type { PriceAlertApi } from '../../src/client/price-alert-api.ts';
import { PriceAlertStore } from '../../src/client/price-alert-store.ts';
import { PriceAlertPage } from '../../src/client/components/price-alert-page.tsx';
import { PriceAlertEditorPage } from '../../src/client/components/price-alert-editor-page.tsx';
import { PriceAlertDetailPage } from '../../src/client/components/price-alert-detail-page.tsx';
import { createLocaleSource } from '../../src/client/i18n.ts';
import type { CreatePriceAlertInput, PriceAlertDetail, PriceAlertView, PriceHit } from '../../src/shared/price-alert.ts';
import { flush, mount, settle, stubRoster } from './kit.ts';
import { fakeSessionCatalog, setInput } from './fixtures.ts';

function at(month: number, day: number, hour: number, minute: number): string {
  return new Date(2026, month - 1, day, hour, minute).toISOString();
}

const VIEW: PriceAlertView = {
  record: {
    id: 'alert-1',
    title: 'BTC 上破',
    rule: { venue: 'binance', ticker: 'BTCUSDT', timeframe: '1m', direction: 'above', level: 100 },
    agentSessionIds: [],
    enabled: true,
    createdAt: at(12, 6, 9, 0),
    updatedAt: at(12, 6, 9, 0),
  },
  status: { alertId: 'alert-1', state: 'active', transport: 'polling', lastBarAt: at(12, 6, 9, 1), lastClose: 101, attempts: 0 },
};

const HIT: PriceHit = {
  id: 'hit-1',
  alertId: 'alert-1',
  occurrenceKey: 'alert-1:1',
  barAt: at(12, 6, 9, 1),
  price: 101,
  level: 100,
  direction: 'above',
  timeframe: '1m',
  deliveries: [],
  createdAt: at(12, 6, 9, 1),
};

function apiOf(views: readonly PriceAlertView[] = [VIEW], detail: PriceAlertDetail = { view: VIEW, hits: [HIT] }): PriceAlertApi {
  const calls: string[] = [];
  const created: CreatePriceAlertInput[] = [];
  return {
    calls,
    created,
    async list() { return { ok: true, value: { alerts: views } }; },
    async view() { return { ok: true, value: detail }; },
    async create(input: CreatePriceAlertInput) { calls.push(`create:${input.rule.ticker}`); created.push(input); return { ok: true, value: VIEW }; },
    async update(id: string) { calls.push(`update:${id}`); return { ok: true, value: VIEW }; },
    async pause(id: string) { calls.push(`pause:${id}`); return { ok: true, value: { ...VIEW, record: { ...VIEW.record, enabled: false } } }; },
    async resume(id: string) { calls.push(`resume:${id}`); return { ok: true, value: VIEW }; },
    async remove(id: string) { calls.push(`remove:${id}`); return { ok: true, value: { deleted: true } }; },
  } as unknown as PriceAlertApi;
}

function listPage(api: PriceAlertApi) {
  const store = new PriceAlertStore(api);
  const localeSource = createLocaleSource();
  const opened: string[] = [];
  const news: number[] = [];
  return {
    store,
    opened,
    news,
    element: createElement(PriceAlertPage, {
      params: {},
      back: () => undefined,
      t: (key: string) => key,
      store,
      localeSource,
      sessionCatalog: fakeSessionCatalog({ 'sess-1': { displayTitle: 'Session one' } }),
      onOpen: (view) => { opened.push(view.record.id); },
      onNew: () => { news.push(1); },
    }),
  };
}

describe('价格预警列表页', () => {
  it('显示标题/状态/规则，点行打开详情，点新建打开编辑器', async () => {
    const api = apiOf();
    const { store, opened, news, element } = listPage(api);
    await store.refresh();
    const mounted = mount(element);
    await settle();
    expect(mounted.text()).toContain('BTC 上破');
    expect(mounted.text()).toContain('Active');
    expect(mounted.text()).toContain('Cross above 100');
    mounted.query('[data-testid="price-alert-row"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(opened).toEqual(['alert-1']);
    mounted.query('[data-testid="price-alert-new"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(news).toEqual([1]);
    mounted.unmount();
    store.dispose();
  });

  it('暂停的预警显示 Paused 并出现在暂停筛选里', async () => {
    const paused: PriceAlertView = { ...VIEW, record: { ...VIEW.record, enabled: false } };
    const { store, element } = listPage(apiOf([paused]));
    await store.refresh();
    const mounted = mount(element);
    await settle();
    expect(mounted.text()).toContain('Paused');
    const pausedTab = mounted.queryAll('.dsh-invest-schedule-filter').find((one) => one.textContent?.startsWith('Paused'));
    pausedTab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect(mounted.query('[data-testid="price-alert-row"]')).not.toBeNull();
    mounted.unmount();
    store.dispose();
  });
});

describe('价格预警编辑器', () => {
  it('缺代码/价位时本地报错，不写请求', async () => {
    const api = apiOf();
    const store = new PriceAlertStore(api);
    const localeSource = createLocaleSource();
    const mounted = mount(createElement(PriceAlertEditorPage, {
      params: {},
      back: () => undefined,
      t: (key: string) => key,
      store,
      api,
      localeSource,
      sessionCatalog: fakeSessionCatalog({ 'sess-1': { displayTitle: 'Session one' } }),
      workspace: '/tmp/ws',
    }));
    await settle();
    mounted.query('[data-testid="price-alert-save"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect(mounted.query('[data-testid="price-alert-form-error"]')).not.toBeNull();
    expect((api as unknown as { calls: string[] }).calls).toEqual([]);
    mounted.unmount();
    store.dispose();
  });

  it('投递目标默认当前会话，保存提交 agentSessionIds', async () => {
    stubRoster([
      { id: 'sess-1', live: true, status: 'idle', archived: false, subagent: false },
    ]);
    const api = apiOf();
    const store = new PriceAlertStore(api);
    const localeSource = createLocaleSource();
    const mounted = mount(createElement(PriceAlertEditorPage, {
      params: {},
      sessionId: 'sess-1',
      back: () => undefined,
      t: (key: string) => key,
      store,
      api,
      localeSource,
      sessionCatalog: fakeSessionCatalog({ 'sess-1': { displayTitle: 'Session one' } }),
      workspace: '/tmp/ws',
    }));
    await settle();
    expect(mounted.query('[data-testid="session-target-sess-1"]')).not.toBeNull();
    await flush(() => { setInput(mounted.query('[data-testid="price-alert-title"]'), 'BTC'); });
    await flush(() => { setInput(mounted.query('[data-field="ticker"]'), 'BTCUSDT'); });
    await flush(() => { setInput(mounted.query('[data-testid="price-alert-level"]'), '100'); });
    await flush(() => { mounted.query('[data-testid="price-alert-save"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await settle();
    expect((api as unknown as { created: CreatePriceAlertInput[] }).created[0]?.agentSessionIds).toEqual(['sess-1']);
    mounted.unmount();
    store.dispose();
  });
});

describe('价格预警详情', () => {
  it('显示规则、最近命中，暂停调用 API', async () => {
    const api = apiOf();
    const store = new PriceAlertStore(api);
    const localeSource = createLocaleSource();
    const mounted = mount(createElement(PriceAlertDetailPage, {
      params: { alertId: 'alert-1' },
      back: () => undefined,
      t: (key: string) => key,
      store,
      api,
      localeSource,
      sessionCatalog: fakeSessionCatalog({ 'sess-1': { displayTitle: 'Session one' } }),
      onEdit: () => undefined,
    }));
    await settle();
    expect(mounted.text()).toContain('BTC 上破');
    expect(mounted.text()).toContain('101');
    mounted.query('[data-testid="price-alert-toggle"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect((api as unknown as { calls: string[] }).calls).toContain('pause:alert-1');
    mounted.unmount();
    store.dispose();
  });
});
