// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `watchlist.json` 解析/校验。
 *
 * 这些用例按**失败路径**组织:解析器的职责是「坏文件给出可定位的错误,并且永远不把价格读进来」。
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GROUP_ID,
  clampColumnWidth,
  createEmptyWatchlist,
  defaultWatchlistView,
  parseWatchlist,
} from '../../../src/host/watchlist/shape.ts';
import { WATCHLIST_LIMITS } from '../../../src/shared/watchlist.ts';

/** 一份最小 v3 文档的原始对象。 */
function docRaw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const base = createEmptyWatchlist(1000) as unknown as Record<string, unknown>;
  return { ...base, ...overrides };
}

/** 断言解析失败且码正确。 */
function expectInvalid(raw: unknown, match?: string): void {
  const parsed = parseWatchlist(raw);
  expect(parsed.ok).toBe(false);
  if (parsed.ok) return;
  expect(parsed.code).toBe('invalid');
  if (match !== undefined) expect(parsed.message).toContain(match);
}

describe('空文档', () => {
  it('默认分组、revision 0 与默认 view', () => {
    const doc = createEmptyWatchlist(42);
    expect(doc).toMatchObject({
      schemaVersion: 3,
      revision: 0,
      createdAt: 42,
      updatedAt: 42,
      items: [],
    });
    expect(doc.groups).toHaveLength(1);
    expect(doc.groups[0]).toMatchObject({ id: DEFAULT_GROUP_ID, parentId: null, color: 'accent' });
    expect(doc.view?.sort).toEqual({ key: 'order', dir: 'asc' });
    expect(doc.view?.columns).toEqual([]);
  });

  it('每次给新数组(默认文档不被调用方原地改污染)', () => {
    const a = createEmptyWatchlist(0);
    const b = createEmptyWatchlist(0);
    expect(a.groups).not.toBe(b.groups);
    expect(a.items).not.toBe(b.items);
    expect(defaultWatchlistView()).not.toBe(defaultWatchlistView());
  });
});

describe('v3 正常形状', () => {
  it('往返并保留未知字段', () => {
    const parsed = parseWatchlist(docRaw({ future: { hello: 1 } }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect((parsed.doc as unknown as Record<string, unknown>).future).toEqual({ hello: 1 });
    expect(parsed.doc.schemaVersion).toBe(3);
  });

  it('分组描述与日浏览计数原样保留(管理页数据)', () => {
    const parsed = parseWatchlist(docRaw({
      groups: [{
        id: 'g1', name: '核心', parentId: null, order: 0,
        description: '核心持仓', views: { '2026-11-16': 2, '2026-11-15': 1 },
      }],
      items: [],
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.doc.groups[0]).toMatchObject({
      description: '核心持仓',
      views: { '2026-11-16': 2, '2026-11-15': 1 },
    });
  });

  it('未知列 id 保留,重复列 id 只保留第一条,宽度夹到 40–600', () => {
    const parsed = parseWatchlist(docRaw({
      view: {
        sort: { key: 'pct', dir: 'desc' },
        columns: [
          { id: 'alert:pe', order: 0, width: 10, visible: true, extra: 'keep' },
          { id: 'alert:pe', order: 9, width: 500, visible: false },
          { id: 'name', order: 1, width: 9999, visible: true },
        ],
      },
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.doc.view?.columns.map((one) => one.id)).toEqual(['alert:pe', 'name']);
    expect(parsed.doc.view?.columns[0]).toMatchObject({ width: 40, order: 0, visible: true, extra: 'keep' });
    expect(parsed.doc.view?.columns[1]?.width).toBe(600);
  });

  it('view 是可选的', () => {
    const parsed = parseWatchlist(docRaw({ view: undefined }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc.view).toBeUndefined();
  });

  it('动态分组元数据往返并保留 origin', () => {
    const parsed = parseWatchlist(docRaw({
      groups: [{
        id: 'g-dyn', name: '成交额前 5', parentId: null, order: 0,
        dynamic: {
          prompt: '24h 成交额前 5',
          sql: 'SELECT * FROM screen_instrument LIMIT 5',
          refreshMode: 'prompt',
          provider: 'deepseek-account',
          model: 'deepseek-flash',
          lastRunAt: 123,
          lastStatus: 'ok',
          rationale: '按成交额排序',
        },
      }],
      items: [{
        id: 'i1', venue: 'binance', ticker: 'BTCUSDT', groupId: 'g-dyn', order: 0, addedAt: 1, origin: 'dynamic',
      }],
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.doc.groups[0]?.dynamic).toMatchObject({
      prompt: '24h 成交额前 5',
      sql: 'SELECT * FROM screen_instrument LIMIT 5',
      refreshMode: 'prompt',
      lastStatus: 'ok',
    });
    expect(parsed.doc.items[0]?.origin).toBe('dynamic');
  });

  it('动态分组可选字段缺省时不造键', () => {
    const parsed = parseWatchlist(docRaw({
      groups: [{
        id: 'g-dyn', name: 'd', parentId: null, order: 0,
        dynamic: { prompt: 'p', provider: 'p', model: 'm' },
      }],
    }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.doc.groups[0]?.dynamic).not.toHaveProperty('lastRunAt');
      expect(parsed.doc.groups[0]?.dynamic).not.toHaveProperty('sql');
      expect(parsed.doc.groups[0]?.dynamic).not.toHaveProperty('refreshMode');
      expect(parsed.doc.groups[0]?.dynamic).not.toHaveProperty('lastStatus');
      expect(parsed.doc.groups[0]?.dynamic).not.toHaveProperty('lastError');
      expect(parsed.doc.groups[0]?.dynamic).not.toHaveProperty('rationale');
    }
  });

  it('动态分组每个坏字段都有定位错误', () => {
    const base = { prompt: 'p', provider: 'p', model: 'm' };
    const withDynamic = (dynamic: unknown, parentId: string | null = null): Record<string, unknown> => docRaw({
      groups: [{ id: 'g', name: 'd', parentId, order: 0, dynamic }],
    });
    expectInvalid(withDynamic('x'), 'dynamic 必须是对象');
    expectInvalid(withDynamic({ ...base, prompt: 'x'.repeat(4_001) }), '超过');
    expectInvalid(withDynamic({ ...base, provider: '' }), 'provider');
    expectInvalid(withDynamic({ ...base, model: '' }), 'model');
    expectInvalid(withDynamic({ ...base, sql: 1 }), 'sql');
    expectInvalid(withDynamic({ ...base, refreshMode: 'always' }), 'refreshMode');
    expectInvalid(withDynamic({ ...base, lastRunAt: -1 }), 'lastRunAt');
    expectInvalid(withDynamic({ ...base, lastStatus: 'bad' }), 'lastStatus');
    expectInvalid(withDynamic({ ...base, lastError: 1 }), 'lastError');
    expectInvalid(withDynamic({ ...base, rationale: 1 }), 'rationale');
    expectInvalid(withDynamic(base, 'parent'), '顶层');
    expectInvalid(docRaw({
      groups: [
        { id: 'p', name: 'p', parentId: null, order: 0 },
        { id: 'g', name: 'd', parentId: 'p', order: 0, dynamic: base },
      ],
    }), '顶层');
  });

  it('origin 只接受 manual/dynamic', () => {
    expectInvalid(docRaw({
      groups: [{ id: 'g', name: 'A', parentId: null, order: 0 }],
      items: [{ id: 'i', venue: 'x', ticker: 'y', groupId: 'g', order: 0, addedAt: 1, origin: 'other' }],
    }), 'origin');
  });

  it('动态分组必须顶层,且字段非法时拒绝', () => {
    expectInvalid(docRaw({
      groups: [{
        id: 'g1', name: 'p', parentId: null, order: 0,
        dynamic: { prompt: '', provider: 'p', model: 'm' },
      }],
    }), 'prompt 不能为空');
    expectInvalid(docRaw({
      groups: [{
        id: 'g1', name: 'p', parentId: null, order: 0,
        dynamic: { prompt: 'x', provider: 'p', model: 'm', lastStatus: 'bad' },
      }],
    }), 'lastStatus');
  });

  it('同一只票可以在两个组(两条 membership)', () => {
    const parsed = parseWatchlist(docRaw({
      groups: [
        { id: 'g1', name: 'A', parentId: null, order: 0 },
        { id: 'g2', name: 'B', parentId: null, order: 1 },
      ],
      items: [
        { id: 'i1', venue: 'tencent', ticker: '600519', groupId: 'g1', order: 0, addedAt: 1, pinned: true, note: 'x', tags: ['a'] },
        { id: 'i2', venue: 'tencent', ticker: '600519', groupId: 'g2', order: 0, addedAt: 1 },
      ],
    }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc.items).toHaveLength(2);
  });

  it('10,000 条能解析', () => {
    const items = Array.from({ length: 10_000 }, (_, index) => ({
      id: `i-${index}`,
      venue: 'tencent',
      ticker: `${600000 + index}`,
      groupId: DEFAULT_GROUP_ID,
      order: index,
      addedAt: 0,
    }));
    const parsed = parseWatchlist(docRaw({ items }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc.items).toHaveLength(10_000);
  });
});

describe('版本', () => {
  it('比本版本新 → not-implemented,并说明不覆盖', () => {
    const parsed = parseWatchlist({ schemaVersion: 99 });
    expect(parsed).toMatchObject({ ok: false, code: 'not-implemented' });
    if (!parsed.ok) expect(parsed.message).toContain('不覆盖');
  });

  it('旧版本(1/2)与坏版本 → invalid,并说明已废弃', () => {
    expectInvalid({ schemaVersion: 1 }, '已废弃');
    expectInvalid({ schemaVersion: 2 }, '已废弃');
    expectInvalid({ schemaVersion: 0 });
    expectInvalid({});
    expectInvalid({ schemaVersion: '2' });
  });
});

describe('价格字段', () => {
  it('顶层 / item 出现价格都 invalid', () => {
    expectInvalid(docRaw({ price: 1 }), '行情字段');
    expectInvalid(docRaw({
      items: [{ id: 'i', venue: 'cn', ticker: '1', groupId: DEFAULT_GROUP_ID, order: 0, addedAt: 0, pct: 1 }],
    }), 'items[0].pct');
  });

  it('顶层不是对象', () => {
    expectInvalid(null);
    expectInvalid([]);
    expectInvalid('x');
  });
});

describe('分组校验', () => {
  it('groups/items 必须是数组', () => {
    expectInvalid(docRaw({ groups: {} }), 'groups 必须是数组');
    expectInvalid(docRaw({ items: null }), 'items 必须是数组');
  });

  it('结构错误逐条报出', () => {
    expectInvalid(docRaw({ groups: [1] }), 'groups[0] 不是对象');
    expectInvalid(docRaw({ groups: [{ name: 'x', parentId: null, order: 0 }] }), 'id 必须是非空字符串');
    expectInvalid(docRaw({
      groups: [
        { id: 'g', name: 'a', parentId: null, order: 0 },
        { id: 'g', name: 'b', parentId: null, order: 1 },
      ],
    }), "id 'g' 重复");
    expectInvalid(docRaw({ groups: [{ id: 'g', order: 0 }] }), 'name 必须是字符串');
    expectInvalid(docRaw({ groups: [{ id: 'g', name: 'a', parentId: 1, order: 0 }] }), 'parentId 必须是字符串或 null');
    expectInvalid(docRaw({ groups: [{ id: 'g', name: 'a', parentId: null, order: -1 }] }), 'order 必须是非负数');
    expectInvalid(docRaw({ groups: [{ id: 'g', name: 'a', parentId: null, order: 0, color: 'pink' }] }), 'color 不在允许集合里');
  });

  it('父引用必须存在、不能是自己、最多两级', () => {
    expectInvalid(docRaw({ groups: [{ id: 'g', name: 'a', parentId: 'nope', order: 0 }] }), '父分组');
    expectInvalid(docRaw({ groups: [{ id: 'g', name: 'a', parentId: 'g', order: 0 }] }), '不能以自己为父分组');
    expectInvalid(docRaw({
      groups: [
        { id: 'a', name: 'a', parentId: null, order: 0 },
        { id: 'b', name: 'b', parentId: 'a', order: 0 },
        { id: 'c', name: 'c', parentId: 'b', order: 0 },
      ],
    }), '超过两级');
  });

  it('超过分组上限', () => {
    const groups = Array.from({ length: WATCHLIST_LIMITS.groups + 1 }, (_, index) => ({
      id: `g${index}`, name: `g${index}`, parentId: null, order: index,
    }));
    expectInvalid(docRaw({ groups }), '安全上限');
  });
});

describe('membership 校验', () => {
  const base = { id: 'i', venue: 'cn', ticker: '1', groupId: DEFAULT_GROUP_ID, order: 0, addedAt: 0 };

  it('结构错误逐条报出', () => {
    expectInvalid(docRaw({ items: [1] }), 'items[0] 不是对象');
    expectInvalid(docRaw({ items: [{ ...base, id: '' }] }), 'id 必须是非空字符串');
    expectInvalid(docRaw({ items: [base, { ...base, groupId: DEFAULT_GROUP_ID }] }), "id 'i' 重复");
    expectInvalid(docRaw({ items: [{ ...base, venue: ' ' }] }), 'venue 必须是非空字符串');
    expectInvalid(docRaw({ items: [{ ...base, ticker: ' ' }] }), 'ticker 必须是非空字符串');
    expectInvalid(docRaw({ items: [{ ...base, groupId: ' ' }] }), 'groupId 必须是非空字符串');
    expectInvalid(docRaw({ items: [{ ...base, groupId: 'missing' }] }), 'groupId \'missing\' 不存在');
    expectInvalid(docRaw({ items: [{ ...base, order: -1 }] }), 'order 必须是非负数');
    expectInvalid(docRaw({ items: [{ ...base, addedAt: 'x' }] }), 'addedAt 必须是时间戳');
    expectInvalid(docRaw({ items: [{ ...base, pinned: 'yes' }] }), 'pinned 必须是布尔值');
    expectInvalid(docRaw({ items: [{ ...base, note: 1 }] }), 'note 必须是字符串');
    expectInvalid(docRaw({ items: [{ ...base, tags: 'x' }] }), 'tags 必须是字符串数组');
    expectInvalid(docRaw({ items: [{ ...base, tags: ['ok', 1] }] }), 'tags 必须是字符串数组');
    expectInvalid(docRaw({ items: [base, { ...base, id: 'other' }] }), '重复');
    expectInvalid(docRaw({ items: [{ ...base, market: 1 }] }), 'market 必须是非空字符串');
    expectInvalid(docRaw({ items: [{ ...base, name: ' ' }] }), 'name 必须是非空字符串');
    expectInvalid(docRaw({ items: [{ ...base, family: 'nope' }] }), 'family 必须是已知市场家族');
  });

  it('venue/ticker/market/name(加入时记下的结构化身份)往返保留', () => {
    const parsed = parseWatchlist(docRaw({
      items: [{
        ...base,
        venue: 'binance',
        ticker: 'BTCUSDT',
        market: 'linear-usdt',
        name: 'BTC/USDT',
      }],
    }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.doc.items[0]).toMatchObject({
        venue: 'binance',
        ticker: 'BTCUSDT',
        market: 'linear-usdt',
        name: 'BTC/USDT',
      });
    }
  });

  it('超过条目上限(50,000)', () => {
    const items = Array.from({ length: WATCHLIST_LIMITS.items + 1 }, (_, index) => ({
      id: `i-${index}`,
      venue: 'tencent',
      ticker: `${index}`,
      groupId: DEFAULT_GROUP_ID,
      order: index,
      addedAt: 0,
    }));
    const parsed = parseWatchlist(docRaw({ items }));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.code).toBe('invalid');
      expect(parsed.message).toContain('安全上限');
    }
  }, 20_000);
});

describe('view 校验', () => {
  it('结构错误逐条报出', () => {
    expectInvalid(docRaw({ view: [] }), 'view 必须是对象');
    expectInvalid(docRaw({ view: { sort: 1 } }), 'view.sort 必须是对象');
    expectInvalid(docRaw({ view: { sort: { dir: 'asc' } } }), 'view.sort.key 必须是字符串');
    expectInvalid(docRaw({ view: { sort: { key: 'x', dir: 'up' } } }), "view.sort.dir 必须是 'asc' 或 'desc'");
    expectInvalid(docRaw({ view: { columns: {} } }), 'view.columns 必须是数组');
    expectInvalid(docRaw({ view: { columns: [1] } }), '不是对象');
    expectInvalid(docRaw({ view: { columns: [{ order: 0, width: 1, visible: true }] } }), 'id 必须是非空字符串');
    expectInvalid(docRaw({ view: { columns: [{ id: 'x', order: -1, width: 1, visible: true }] } }), 'order 必须是非负数');
    expectInvalid(docRaw({ view: { columns: [{ id: 'x', order: 0, width: '1', visible: true }] } }), 'width 必须是数字');
    expectInvalid(docRaw({ view: { columns: [{ id: 'x', order: 0, width: 1, visible: 1 }] } }), 'visible 必须是布尔值');
  });

  it('没有 sort 时回落默认排序', () => {
    const parsed = parseWatchlist(docRaw({ view: { columns: [{ id: 'x', order: 0, width: 100, visible: true }] } }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc.view?.sort).toEqual(defaultWatchlistView().sort);
  });
});

describe('顶层标量校验', () => {
  it('revision / createdAt / updatedAt', () => {
    expectInvalid(docRaw({ revision: -1 }), 'revision 必须是非负数');
    expectInvalid(docRaw({ createdAt: 'x' }), 'createdAt 必须是时间戳');
    expectInvalid(docRaw({ updatedAt: null }), 'updatedAt 必须是时间戳');
  });
});

describe('列宽夹取', () => {
  it('区间 40–600,非数回落到下界', () => {
    expect(clampColumnWidth(Number.NaN)).toBe(40);
    expect(clampColumnWidth(Number.POSITIVE_INFINITY)).toBe(40);
    expect(clampColumnWidth(-1)).toBe(40);
    expect(clampColumnWidth(39)).toBe(40);
    expect(clampColumnWidth(100)).toBe(100);
    expect(clampColumnWidth(601)).toBe(600);
  });
});
