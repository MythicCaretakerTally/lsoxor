// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `catalog.*` 宿主动作：查询透传、命中/未命中分档、刷新目标解析与只读 SQL。
 *
 * 这里用真的动作注册表 + 真的 `handleCatalogRoute`，只把 `CatalogService` 换成
 * 不让 SQLite 参与的替身 —— 动作的价值在「参数怎么折成目录请求、结果怎么投影」，
 * 那两层必须走生产路径才会被这组用例盯住。
 */

import { describe, expect, it } from 'vitest';
import { createBroker } from '../../../src/host/actions/broker.ts';
import { createActionRegistry } from '../../../src/host/actions/registry.ts';
import { registerCatalogActions } from '../../../src/host/catalog/actions.ts';
import type { CatalogService } from '../../../src/host/catalog/service.ts';
import { CatalogScreenError } from '../../../src/host/catalog/screen.ts';
import type {
  CatalogSearchQuery,
  CatalogSlotDecl,
  CatalogSlotState,
} from '../../../src/shared/invest/catalog.ts';

function slotDecl(patch: Partial<CatalogSlotDecl> = {}): CatalogSlotDecl {
  return {
    id: 'sse:etf',
    venue: 'sse',
    market: 'etf',
    assetClass: 'etf',
    title: { zh: '沪市 ETF', en: 'SSE ETFs' },
    version: 1,
    needs: ['ticker', 'assetClass'],
    cadence: { kind: 'interval', softTtlMs: 60_000 },
    retention: { softTtlMs: 60_000, hardTtlMs: 120_000, keepGenerations: 3 },
    merge: { mode: 'single' },
    limits: { maxRows: 1_000, maxBytes: 1_000_000, minRows: 1 },
    ...patch,
  };
}

function slotState(patch: Partial<CatalogSlotState> = {}): CatalogSlotState {
  return {
    id: 'sse:etf',
    venue: 'sse',
    market: 'etf',
    generation: 1,
    source: 'provider:sse',
    contributors: [{ source: 'provider:sse', rows: 1, asOf: 1 }],
    asOf: 1,
    indexedAt: 2,
    rows: 1,
    bytes: 100,
    digest: 'abc',
    state: 'active',
    stale: false,
    missing: [],
    ...patch,
  };
}

interface Capture {
  readonly searches: CatalogSearchQuery[];
  readonly refreshed: { slots: readonly string[]; force: boolean | undefined }[];
  readonly screens: { sql: string; limit: number }[];
}

/** 造一个不碰 SQLite 的目录服务；用例用 `overrides` 改单条读面。 */
function service(capture: Capture, overrides: Partial<CatalogService> = {}): CatalogService {
  const base: CatalogService = {
    available: () => true,
    start: () => {},
    close: () => {},
    search: (query) => {
      capture.searches.push(query);
      return {
        q: query.q,
        rows: [{ venue: 'sse', ticker: '510050', market: 'etf', assetClass: 'etf', name: '50ETF' }],
        total: 1,
        limit: query.limit ?? 500,
        revision: 7,
        nextCursor: 'n2',
        staleSlots: [],
      };
    },
    get: (key) => key.ticker === '510050'
      ? {
        row: { venue: 'sse', ticker: '510050', market: 'etf', assetClass: 'etf', name: '50ETF' },
        asOf: 11,
        stale: false,
        generation: 3,
      }
      : undefined,
    eventRows: (venue, ticker) => (ticker === '1'
      ? [
        { venue, ticker: '1', market: 'prediction', assetClass: 'prediction', eventId: 'e1' },
        { venue, ticker: '2', market: 'prediction', assetClass: 'prediction', eventId: 'e1' },
      ]
      : undefined),
    snapshot: () => undefined,
    snapshotFor: () => undefined,
    screen: (sql, limit) => {
      capture.screens.push({ sql, limit });
      return {
        rows: [{ venue: 'sse', ticker: '510050', market: 'etf', assetClass: 'etf' }],
        truncated: true,
      };
    },
    catalogRowsForVenue: async () => undefined,
    slotSummaries: () => [],
    ensureFresh: async () => { throw new Error('unused'); },
    refresh: (slots, options) => {
      capture.refreshed.push({ slots: [...slots], force: options?.force });
      return { accepted: [...slots], skipped: [] };
    },
    report: () => ({ revision: 7, slots: [], sources: [] }),
    subscribe: () => () => {},
    registerVenue: () => () => {},
    slotDecls: () => [slotDecl()],
    slots: () => [slotState()],
    revision: () => 7,
    scheduler: () => ({ running: true, pending: 0, active: 0, nextDueAt: 5 }),
    slotForVenue: () => undefined,
    resume: () => 0,
  };
  return { ...base, ...overrides };
}

function setup(overrides: Partial<CatalogService> = {}) {
  const capture: Capture = { searches: [], refreshed: [], screens: [] };
  const registry = createActionRegistry();
  const dispose = registerCatalogActions(registry, () => ({ service: service(capture, overrides) }));
  const broker = createBroker({ hostActions: registry, clientActions: () => [] });
  return { capture, registry, broker, dispose };
}

type Dispatch = ReturnType<typeof createBroker>['dispatch'];

function dispatch(broker: { dispatch: Dispatch }, name: string, args: unknown) {
  return broker.dispatch(name, args, { cwd: '/tmp/ws' });
}

describe('catalog 动作的注册面', () => {
  it('七条动作都自描述：参数、成功形状、示例与失败码都在动作面上', () => {
    const { registry } = setup();
    const infos = registry.list();
    expect(infos.map((info) => info.name).sort()).toEqual([
      'catalog.alternatives',
      'catalog.event',
      'catalog.instrument',
      'catalog.refresh',
      'catalog.screen',
      'catalog.search',
      'catalog.slots',
    ]);
    for (const info of infos) {
      expect(info.side).toBe('host');
      expect(info.class).toBe('headless');
      expect(Object.keys(info.args).length).toBeGreaterThan(0);
      expect(info.returns).toBeDefined();
      expect(info.examples?.length).toBeGreaterThan(0);
      expect(info.errors).toContain('bad-args');
    }
  });

  it('disposer 撤掉整组动作与分组说明', () => {
    const { registry, dispose } = setup();
    expect(registry.descriptions()).toHaveLength(1);
    dispose();
    expect(registry.list()).toHaveLength(0);
    expect(registry.descriptions()).toHaveLength(0);
  });
});

describe('catalog.search', () => {
  it('把关键词、venue/品种/市场过滤与游标折成目录查询，并回一整页', async () => {
    const { broker, capture } = setup();
    const result = await dispatch(broker, 'catalog.search', {
      q: 'BTC',
      venues: ['binance', 'ccxt.okx', 'binance'],
      classes: ['crypto'],
      market: 'spot',
      limit: 5,
      cursor: 'page-2',
    });
    expect(result.ok).toBe(true);
    expect(capture.searches[0]).toMatchObject({
      q: 'BTC',
      venues: ['binance', 'ccxt.okx'],
      classes: ['crypto'],
      market: 'spot',
      limit: 5,
      cursor: 'page-2',
    });
    expect(result.ok && result.result).toMatchObject({
      q: 'BTC',
      total: 1,
      limit: 5,
      nextCursor: 'n2',
      staleSlots: [],
    });
  });

  it('留空 q 也能浏览：缺省 limit 20，不写空查询键', async () => {
    const { broker, capture } = setup();
    await dispatch(broker, 'catalog.search', { venues: ['sse'] });
    expect(capture.searches[0]).toMatchObject({ q: '', venues: ['sse'], limit: 20 });
    expect(capture.searches[0]?.market).toBeUndefined();
    expect(capture.searches[0]?.cursor).toBeUndefined();
  });

  it('枚举外的品种在派发前就被拒成 bad-args', async () => {
    const { broker, capture } = setup();
    const result = await dispatch(broker, 'catalog.search', { classes: ['not-an-asset-class'] });
    expect(result).toMatchObject({ ok: false, code: 'bad-args' });
    expect(capture.searches).toHaveLength(0);
  });
});

describe('catalog.instrument / catalog.event', () => {
  it('命中时回目录行与时间语义', async () => {
    const { broker } = setup();
    const result = await dispatch(broker, 'catalog.instrument', { venue: 'sse', ticker: '510050' });
    expect(result.ok).toBe(true);
    expect(result.ok && result.result).toMatchObject({
      row: { venue: 'sse', ticker: '510050', name: '50ETF' },
      asOf: 11,
      stale: false,
      generation: 3,
    });
    // 成功回执不该带路由的 ok:true 外壳。
    expect(result.ok && (result.result as Record<string, unknown>)['ok']).toBeUndefined();
  });

  it('未命中是业务拒绝，并指路 catalog.search', async () => {
    const { broker } = setup();
    const result = await dispatch(broker, 'catalog.instrument', { venue: 'sse', ticker: 'NOPE' });
    expect(result.ok).toBe(true);
    const body = result.ok ? result.result as { ok: boolean; code: string; message: string } : undefined;
    expect(body).toMatchObject({ ok: false, code: 'not-found' });
    expect(body?.message).toContain('catalog.search');
  });

  it('event 回同事件的行；没有这只标的时也是 not-found', async () => {
    const { broker } = setup();
    const hit = await dispatch(broker, 'catalog.event', {
      venue: 'polymarket', ticker: '1', market: 'prediction',
    });
    expect(hit.ok && hit.result).toMatchObject({ rows: [{ ticker: '1' }, { ticker: '2' }] });
    const miss = await dispatch(broker, 'catalog.event', { venue: 'polymarket', ticker: 'nope' });
    expect(miss.ok && miss.result).toMatchObject({ ok: false, code: 'not-found' });
  });
});

describe('catalog.slots', () => {
  const twoSlots = () => [
    slotState(),
    slotState({
      id: 'sse:stock', market: 'stock', rows: 5, assetClass: 'equity',
      state: 'stale', stale: true, nextRefreshAt: 9,
      lastError: { code: 'rate-limited', message: '上游限速', at: 3 },
    }),
    slotState({ id: 'binance:spot', venue: 'binance', market: 'spot', assetClass: 'crypto', rows: 3 }),
  ];

  it('按 venue/品种过滤，只留 agent 决策要用的字段', async () => {
    const { broker } = setup({ slots: twoSlots });
    const result = await dispatch(broker, 'catalog.slots', { venue: 'sse' });
    expect(result.ok).toBe(true);
    const body = result.ok ? result.result as Record<string, unknown> : {};
    expect(body).toMatchObject({ available: true, revision: 7, total: 2, truncated: false });
    const slots = body['slots'] as Record<string, unknown>[];
    expect(slots).toHaveLength(2);
    expect(slots[0]).not.toHaveProperty('contributors');
    expect(slots[0]).not.toHaveProperty('digest');
    expect(slots[1]).toMatchObject({
      id: 'sse:stock',
      rows: 5,
      state: 'stale',
      stale: true,
      nextRefreshAt: 9,
      lastError: { code: 'rate-limited', message: '上游限速' },
    });
  });

  it('超出行数上限时截断但仍报告过滤后的总数', async () => {
    const { broker } = setup({ slots: twoSlots });
    const result = await dispatch(broker, 'catalog.slots', { venue: 'sse', limit: 1 });
    const body = result.ok ? result.result as Record<string, unknown> : {};
    expect(body).toMatchObject({ total: 2, truncated: true });
    expect(body['slots']).toHaveLength(1);
  });
});

describe('catalog.refresh', () => {
  it('用结构化身份解析 slot，不拼 slot id；force 原样下传', async () => {
    const { broker, capture } = setup();
    const result = await dispatch(broker, 'catalog.refresh', {
      venue: 'sse', market: 'etf', assetClass: 'etf', force: true,
    });
    expect(result.ok).toBe(true);
    expect(capture.refreshed).toEqual([{ slots: ['sse:etf'], force: true }]);
    expect(result.ok && result.result).toMatchObject({
      accepted: [{ slot: 'sse:etf', venue: 'sse', marketType: 'etf', assetClass: 'etf' }],
      skipped: [],
    });
  });

  it('一个 slot 都没命中时是 bad-args，并指路 catalog.slots', async () => {
    const { broker, capture } = setup();
    const result = await dispatch(broker, 'catalog.refresh', { venue: 'nope' });
    expect(result).toMatchObject({ ok: false, code: 'bad-args' });
    expect(result.ok ? '' : result.message).toContain('catalog.slots');
    expect(capture.refreshed).toHaveLength(0);
  });
});

describe('catalog.alternatives', () => {
  it('按名称与类型找其它 venue 的等价代码', async () => {
    const { broker } = setup({
      get: () => ({
        row: { venue: 'sse', ticker: '510050', market: 'etf', assetClass: 'etf', name: '50ETF', type: 'etf' },
        asOf: 1,
        stale: false,
        generation: 1,
      }),
      search: (query) => ({
        q: query.q,
        rows: [{
          venue: 'tencent', ticker: '510050', market: 'etf', assetClass: 'etf', name: '50ETF', type: 'etf',
        }],
        total: 1,
        limit: 500,
        revision: 7,
        staleSlots: [],
      }),
    });
    const result = await dispatch(broker, 'catalog.alternatives', { venue: 'sse', ticker: '510050' });
    expect(result.ok && result.result).toMatchObject({
      name: '50ETF',
      candidates: [{ venue: 'tencent', ticker: '510050' }],
    });
  });
});

describe('catalog.screen', () => {
  it('只读 SQL 与行数上限原样交给目录服务', async () => {
    const { broker, capture } = setup();
    const result = await dispatch(broker, 'catalog.screen', {
      sql: 'SELECT * FROM screen_instrument LIMIT 5',
      limit: 50,
    });
    expect(result.ok).toBe(true);
    expect(capture.screens).toEqual([{ sql: 'SELECT * FROM screen_instrument LIMIT 5', limit: 50 }]);
    expect(result.ok && result.result).toMatchObject({ truncated: true });
  });

  it('SQL 被安全校验拒绝时折成 bad-args，消息原样带出', async () => {
    const { broker } = setup({
      screen: () => { throw new CatalogScreenError('invalid-sql', '只允许 SELECT 查询，收到 update'); },
    });
    const result = await dispatch(broker, 'catalog.screen', { sql: 'UPDATE screen_instrument SET price = 0' });
    expect(result).toMatchObject({ ok: false, code: 'bad-args' });
    expect(result.ok ? '' : result.message).toContain('只允许 SELECT 查询');
  });

  it('索引没打开时是 not-implemented，而不是空结果', async () => {
    const { broker } = setup({ available: () => false });
    const result = await dispatch(broker, 'catalog.screen', { sql: 'SELECT * FROM screen_instrument' });
    expect(result).toMatchObject({ ok: false, code: 'not-implemented' });
  });

  it('缺 sql 在派发前就被拒', async () => {
    const { broker, capture } = setup();
    const result = await dispatch(broker, 'catalog.screen', {});
    expect(result).toMatchObject({ ok: false, code: 'bad-args' });
    expect(capture.screens).toHaveLength(0);
  });
});
