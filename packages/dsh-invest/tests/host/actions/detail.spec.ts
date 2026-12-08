/**
 * `detail.*` 宿主动作:读三 section、简况两段式、失败分档与覆盖诊断。
 *
 * 这里用真的注册表 + 真的 `DetailService`(只把出站面换成不下网的替身),
 * 所以 provider 选择、缓存 key 与失败归一都走生产路径。
 */

import { describe, expect, it, vi } from 'vitest';
import { createBroker } from '../../../src/host/actions/broker.ts';
import { createActionRegistry } from '../../../src/host/actions/registry.ts';
import { createDetailActions, registerDetailActions } from '../../../src/host/detail/actions.ts';
import { createTestDetails } from '../../helpers/detail-catalog.ts';
import { createDetailService } from '../../../src/host/detail/service.ts';
import type {
  DetailProvider,
  DetailQuery,
  ProfileDocument,
} from '../../../src/shared/detail.ts';

const NEWS = {
  items: [{ id: 'n1', title: '一条新闻', source: '测试', publishedAt: 1, url: 'https://example.com/n1' }],
  nextCursor: 'c2',
};

const PROFILE: ProfileDocument = {
  title: '贵州茅台',
  subtitle: '600519 · 白酒',
  updatedAt: 2,
  sections: [
    { id: 'overview', title: '公司概况', kind: 'facts', facts: [{ label: '行业', value: '白酒' }] },
    { id: 'financials', title: '财务', kind: 'table', columns: ['年', '营收'], rows: [['2025', '1']] },
  ],
  warnings: ['股东数据缺失'],
};

const DEPTH = {
  name: '贵州茅台',
  last: 1500,
  bids: [{ price: 1499, volume: 100 }],
  asks: [],
};

/** 一个覆盖三个 section 的 provider;`spy` 用来核对参数真的透传。 */
function testProvider(spy?: (query: DetailQuery) => void): DetailProvider {
  const seen = (query: DetailQuery): void => { spy?.(query); };
  return {
    id: 'test:all',
    label: { zh: '测试源', en: 'Test' },
    priority: 10,
    accepts: ({ venue }) => venue === 'test',
    news: async (query) => {
      seen(query);
      return { ok: true, asOf: 1, data: NEWS };
    },
    profile: async () => ({ ok: true, asOf: 2, data: PROFILE }),
  };
}

/** 造一套生产路径上的服务与动作。 */
function setup(providers: DetailProvider[]) {
  const details = createTestDetails();
  for (const provider of providers) details.register(provider);
  const service = createDetailService({
    registry: details,
    // 所有 provider 都只回固定数据,出站面不该被调用。
    fetchJsonFor: async () => async () => ({ status: 200, body: {} }),
  });
  const registry = createActionRegistry();
  const dispose = registerDetailActions(registry, service, details);
  const broker = createBroker({ hostActions: registry, clientActions: () => [] });
  return { broker, details, registry, service, dispose };
}

/** 调一次动作。 */
function dispatch(broker: ReturnType<typeof createBroker>, args: unknown) {
  return broker.dispatch('detail.read', args, { cwd: '/tmp/w' });
}

describe('detail.read', () => {
  it('news:返回条目、来源与 asOf', async () => {
    const { broker } = setup([testProvider()]);
    const result = await dispatch(broker, { venue: 'test', ticker: '600519', section: 'news' });
    expect(result).toMatchObject({
      ok: true,
      result: {
        section: 'news',
        source: { id: 'test:all' },
        asOf: 1,
        data: { items: [{ id: 'n1' }], nextCursor: 'c2' },
      },
    });
  });

  it('news:默认 10 条、默认不带摘要;include:["summary"] 才带', async () => {
    const many = {
      items: Array.from({ length: 12 }, (_, index) => ({
        id: `n${index}`, title: `标题 ${index}`, summary: `摘要 ${index}`, source: '测试', publishedAt: index,
      })),
    };
    const details = createTestDetails();
    details.register({
      id: 'test:many', label: { zh: '多条', en: 'Many' }, priority: 10,
      accepts: ({ venue }) => venue === 'test',
      news: async (query) => ({ ok: true, asOf: 1, data: { items: many.items.slice(0, query.limit ?? 20) } }),
    });
    const service = createDetailService({
      registry: details,
      fetchJsonFor: async () => async () => ({ status: 200, body: {} }),
    });
    const registry = createActionRegistry();
    registerDetailActions(registry, service, details);
    const broker = createBroker({ hostActions: registry, clientActions: () => [] });

    const compact = await dispatch(broker, { venue: 'test', ticker: '600519', section: 'news' });
    if (!compact.ok) throw new Error(compact.message);
    const data = (compact.result as { data: { items: Array<Record<string, unknown>>; returned: number } }).data;
    expect(data.returned).toBe(10);
    expect(data.items[0]).not.toHaveProperty('summary');

    const withSummary = await dispatch(broker, { venue: 'test', ticker: '600519', section: 'news', include: ['summary'] });
    if (!withSummary.ok) throw new Error(withSummary.message);
    expect((withSummary.result as { data: { items: Array<Record<string, unknown>> } }).data.items[0]?.['summary'])
      .toBe('摘要 0');
  });

  it('news:provider 不认 limit 时切成 limit 条并丢掉 nextCursor', async () => {
    const details = createTestDetails();
    details.register({
      id: 'test:no-limit', label: { zh: '不认 limit', en: 'No limit' }, priority: 10,
      accepts: ({ venue }) => venue === 'test',
      // 老 provider:不看 query.limit,整页 30 条 + 自己的游标。
      news: async () => ({
        ok: true,
        asOf: 1,
        data: {
          items: Array.from({ length: 30 }, (_, index) => ({
            id: `n${index}`, title: `标题 ${index}`, source: '测试', publishedAt: index,
          })),
          nextCursor: 'c30',
        },
      }),
    });
    const service = createDetailService({
      registry: details,
      fetchJsonFor: async () => async () => ({ status: 200, body: {} }),
    });
    const registry = createActionRegistry();
    registerDetailActions(registry, service, details);
    const broker = createBroker({ hostActions: registry, clientActions: () => [] });

    const result = await dispatch(broker, { venue: 'test', ticker: '600519', section: 'news', limit: 5 });
    if (!result.ok) throw new Error(result.message);
    const data = (result.result as { data: Record<string, unknown> }).data;
    expect((data['items'] as unknown[])).toHaveLength(5);
    expect(data['truncated']).toBe(true);
    expect(data['moreInPage']).toBe(25);
    expect(data['nextCursor']).toBeUndefined();
  });

  it('news:limit/cursor/locale 透传给 provider', async () => {
    const spy = vi.fn();
    const { broker } = setup([testProvider(spy)]);
    await dispatch(broker, {
      venue: 'test', ticker: '600519', section: 'news', limit: 5, cursor: 'c2', locale: 'en',
    });
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({
      venue: 'test', ticker: '600519', locale: 'en', limit: 5, cursor: 'c2',
    }));
  });

  it('profile:不传 sectionIds 只回目录 + hint', async () => {
    const { broker } = setup([testProvider()]);
    const result = await dispatch(broker, { venue: 'test', ticker: '600519', section: 'profile' });
    expect(result).toMatchObject({
      ok: true,
      result: {
        section: 'profile',
        source: { id: 'test:all' },
        data: {
          title: '贵州茅台',
          warnings: ['股东数据缺失'],
          outline: [
            { id: 'overview', title: '公司概况', kind: 'facts' },
            { id: 'financials', title: '财务', kind: 'table' },
          ],
          hint: expect.stringContaining('sectionIds'),
        },
      },
    });
    const data = (result as { result: { data: Record<string, unknown> } }).result.data;
    expect(data['sections']).toBeUndefined();
  });

  it('profile:传 sectionIds 只回选中正文;未知 id 进 missing', async () => {
    const { broker } = setup([testProvider()]);
    const result = await dispatch(broker, {
      venue: 'test', ticker: '600519', section: 'profile', sectionIds: ['overview', 'nope'],
    });
    const data = (result as { result: { data: Record<string, unknown> } }).result.data;
    expect(data['sections']).toEqual([PROFILE.sections[0]]);
    expect(data['missing']).toEqual(['nope']);
    // 目录仍然完整:下一次还能按 id 读另一段。
    expect(data['outline']).toHaveLength(2);
  });

  it('未知 section（含已删除的 depth）一律 bad-args', async () => {
    const { broker } = setup([testProvider()]);
    const result = await dispatch(broker, { venue: 'test', ticker: '600519', section: 'depth' });
    expect(result).toMatchObject({ ok: false, code: 'bad-args' });
  });

  it('参数不合法一律 bad-args', async () => {
    const { broker } = setup([testProvider()]);
    await expect(dispatch(broker, { venue: 'test', ticker: '', section: 'news' }))
      .resolves.toMatchObject({ ok: false, code: 'bad-args' });
    await expect(dispatch(broker, { venue: 'test', ticker: '600519', section: 'kline' }))
      .resolves.toMatchObject({ ok: false, code: 'bad-args' });
    await expect(dispatch(broker, { venue: 'test', ticker: '600519', section: 'news', locale: 'ja' }))
      .resolves.toMatchObject({ ok: false, code: 'bad-args' });
    await expect(dispatch(broker, { venue: 'test', ticker: '600519', section: 'news', limit: 0 }))
      .resolves.toMatchObject({ ok: false, code: 'bad-args' });
    await expect(dispatch(broker, { venue: 'test', ticker: '600519', section: 'news', limit: 51 }))
      .resolves.toMatchObject({ ok: false, code: 'bad-args' });
    await expect(dispatch(broker, { venue: 'test', ticker: '600519', section: 'profile', sectionIds: [] }))
      .resolves.toMatchObject({ ok: false, code: 'bad-args' });
  });

  it('没有 provider 认这只标的:业务拒绝 not-covered(不是可重试失败)', async () => {
    const { broker } = setup([testProvider()]);
    const result = await dispatch(broker, { venue: 'other', ticker: '600519', section: 'news' });
    expect(result).toMatchObject({ ok: true, result: { ok: false, code: 'not-covered' } });
  });

  it('限速/上游故障:data-unavailable(可重试)', async () => {
    const failing: DetailProvider = {
      id: 'test:slow', label: { zh: '限速源', en: 'Slow' },
      accepts: ({ venue }) => venue === 'slow',
      news: async () => ({ ok: false, code: 'rate-limited', message: '慢点' }),
    };
    const { broker } = setup([failing]);
    await expect(dispatch(broker, { venue: 'slow', ticker: 'X', section: 'news' }))
      .resolves.toMatchObject({ ok: false, code: 'data-unavailable', retryable: true });
  });

  it('provider 说这个部署不可用:核心按 not-covered 收束(不把其中一家的话当结论)', async () => {
    const unavailable: DetailProvider = {
      id: 'test:key', label: { zh: '缺凭据', en: 'Needs key' },
      accepts: ({ venue }) => venue === 'key',
      profile: async () => ({ ok: false, code: 'unavailable', message: '需要 API Key' }),
    };
    const { broker } = setup([unavailable]);
    const result = await dispatch(broker, { venue: 'key', ticker: 'AAPL', section: 'profile' });
    // 与 DetailService 的既有政策一致:unavailable 只影响这个 source,不覆盖整体结论;
    // 想知道是哪一家缺凭据,用 detail.providers 看覆盖与 sequence。
    expect(result).toMatchObject({ ok: true, result: { ok: false, code: 'not-covered' } });
  });
});

describe('detail.providers', () => {
  it('不带参数列出全部;带 venue+ticker 按 accepts 过滤', async () => {
    const other: DetailProvider = {
      id: 'other:news', label: { zh: '别的源', en: 'Other' }, priority: 5,
      accepts: ({ venue }) => venue === 'other',
      news: async () => ({ ok: true, asOf: 1, data: { items: [] } }),
    };
    const { broker } = setup([testProvider(), other]);
    await expect(broker.dispatch('detail.providers', {}, {}))
      .resolves.toMatchObject({ ok: true, result: { providers: [{ id: 'test:all' }, { id: 'other:news' }] } });
    const matched = await broker.dispatch('detail.providers', { venue: 'test', ticker: '600519' }, {});
    expect(matched).toMatchObject({
      ok: true,
      result: { venue: 'test', ticker: '600519', matched: [{ id: 'test:all', sections: ['news', 'profile'] }] },
    });
  });

  it('只给一半参数是 bad-args', async () => {
    const { broker } = setup([testProvider()]);
    await expect(broker.dispatch('detail.providers', { venue: 'test' }, {}))
      .resolves.toMatchObject({ ok: false, code: 'bad-args' });
    await expect(broker.dispatch('detail.providers', { ticker: '600519' }, {}))
      .resolves.toMatchObject({ ok: false, code: 'bad-args' });
  });
});

describe('注册', () => {
  it('注册两条动作并随 disposer 撤销', () => {
    const details = createTestDetails();
    details.register(testProvider());
    const service = createDetailService({
      registry: details,
      fetchJsonFor: async () => async () => ({ status: 200, body: {} }),
    });
    const registry = createActionRegistry();
    const actions = createDetailActions(service, details);
    expect(actions.map((action) => action.name)).toEqual(['detail.read', 'detail.providers']);
    expect(actions.every((action) => action.side === 'host' && action.idempotency === 'pure')).toBe(true);

    const dispose = registerDetailActions(registry, service, details);
    expect(registry.list().map((info) => info.name)).toEqual(['detail.read', 'detail.providers']);
    dispose();
    expect(registry.list()).toHaveLength(0);
  });
});
