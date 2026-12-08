// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 三项宿主动作(`home.cards.list` / `.set` / `.reset`)的判据。
 *
 * 动作层是一层**薄适配**:参数形状 + 结果投影 + 失败码翻译。所以这里钉的是三条只有
 * 这一层才存在的契约(服务已经钉过的完整排列、CAS 不重复钉):
 *
 * 1. 元数据能让 agent 发现它们(`list_actions {query:"发现页卡片"}`),且 `displayAt` 只
 *    是建议 —— 没有页面也能执行,`class` 必须是 `display` 而不是 `render`;
 * 2. 非法参数在**碰服务之前**被拒(`bad-args`),一次非法写不该留下 revision 痕迹;
 * 3. 服务的 `bad-args` / `stale-revision` 原样上来,其余写失败折成 `storage-unavailable`
 *    (路由侧按它回 503)。
 */

import { describe, expect, it } from 'vitest';
import type { ActionRegistry, InvestAction } from 'dsh-invest';
import type { HomeCardView, LayoutRow } from '../../src/shared/cards.ts';
import { registerHomeCardActions } from '../../src/host/actions.ts';
import { StaleLayoutRevisionError } from '../../src/host/layout-db.ts';
import {
  BadLayoutArgsError,
  type HomeLayoutPatch,
  type HomeLayoutSnapshot,
  type InvestHomeCardsService,
} from '../../src/host/registry.ts';

/** 两种语言同文的测试文案。 */
function text(value: string): { zh: string; en: string } {
  return { zh: value, en: value };
}

function row(local: string, overrides: Partial<LayoutRow> = {}): LayoutRow {
  return { local, enabled: true, span: 1, ...overrides };
}

function view(local: string, position: number, overrides: Partial<HomeCardView> = {}): HomeCardView {
  return {
    id: `acme:${local}`,
    local,
    variants: [],
    name: text(local),
    description: text(local),
    available: false,
    reason: 'no-provider',
    enabled: true,
    position,
    span: 1,
    ...overrides,
  };
}

/** 一个可控的假服务:记录调用、按需失败,不碰文件。 */
interface FakeService {
  readonly service: InvestHomeCardsService;
  readonly setCalls: HomeLayoutPatch[];
  readonly resetCalls: Array<number | undefined>;
  /** 让下一次读/写/重置抛出指定的东西。 */
  readonly errors: { read?: unknown; set?: unknown; reset?: unknown };
  readonly rows: LayoutRow[];
}

function fakeService(): FakeService {
  let revision = 0;
  let persisted = false;
  let rows: LayoutRow[] = [row('a', { span: 2 }), row('b')];
  let catalog: HomeCardView[] = [view('a', 0, { span: 2 }), view('b', 1)];
  const errors: FakeService['errors'] = {};
  const setCalls: HomeLayoutPatch[] = [];
  const resetCalls: Array<number | undefined> = [];

  const snapshot = (): HomeLayoutSnapshot => ({
    revision,
    persisted,
    status: 'ready',
    cards: [...rows],
    catalog: [...catalog],
  });

  const service: InvestHomeCardsService = {
    features: ['cards', 'layout'],
    register: () => () => {},
    cards: () => catalog,

    async readLayout() {
      if (errors.read !== undefined) throw errors.read;
      return snapshot();
    },

    async setLayout(patch) {
      setCalls.push(patch);
      if (errors.set !== undefined) throw errors.set;
      if (patch.baseRevision !== undefined && patch.baseRevision !== revision) {
        throw new StaleLayoutRevisionError(revision);
      }
      revision += 1;
      persisted = true;
      if (patch.order !== undefined) {
        const byId = new Map(rows.map((one) => [one.local, one]));
        rows = patch.order.map((local) => byId.get(local) ?? row(local));
        catalog = rows.map((one, position) => view(one.local, position, { span: one.span, enabled: one.enabled }));
      }
      return snapshot();
    },

    async resetLayout(baseRevision) {
      resetCalls.push(baseRevision);
      if (errors.reset !== undefined) throw errors.reset;
      if (baseRevision !== undefined && baseRevision !== revision) {
        throw new StaleLayoutRevisionError(revision);
      }
      revision += 1;
      persisted = true;
      rows = [row('a', { span: 2 }), row('b')];
      catalog = [view('a', 0, { span: 2 }), view('b', 1)];
      return snapshot();
    },

    subscribe: () => () => {},
    subscribeLayout: () => () => {},
  };

  return { service, setCalls, resetCalls, errors, rows };
}

/** 一个只记账的动作注册表。 */
function fakeRegistry(): { registry: ActionRegistry; actions: Map<string, InvestAction> } {
  const actions = new Map<string, InvestAction>();
  const registry: ActionRegistry = {
    register(action) {
      actions.set(action.name, action);
      return () => {
        if (actions.get(action.name) === action) actions.delete(action.name);
      };
    },
    get: (name) => actions.get(name),
    list: () => [],
    describe: () => () => {},
    descriptions: () => [],
    subscribe: () => () => {},
  };
  return { registry, actions };
}

/** 一次性装好三件东西。 */
function setup(): {
  readonly actions: Map<string, InvestAction>;
  readonly fake: FakeService;
  readonly dispose: () => void;
} {
  const fake = fakeService();
  const { registry, actions } = fakeRegistry();
  const dispose = registerHomeCardActions(registry, fake.service);
  return { actions, fake, dispose };
}

describe('动作元数据', () => {
  it('注册三条 home.cards.* 宿主动作,并在撤销时一次摘干净', () => {
    const { actions, dispose } = setup();
    expect([...actions.keys()]).toEqual(['home.cards.list', 'home.cards.set', 'home.cards.reset']);
    for (const action of actions.values()) {
      expect(action.side).toBe('host');
      // display 而不是 render:没有页面也能改布局,做完只是建议用户去首页看。
      expect(action.class).toBe('display');
      expect(action.displayAt).toBe('home');
      expect(action.title).toContain('卡片面');
      expect(action.args).toMatchObject({ type: 'object' });
    }
    expect(actions.get('home.cards.list')?.idempotency).toBe('pure');
    expect(actions.get('home.cards.set')?.idempotency).toBe('mutable');
    expect(actions.get('home.cards.reset')?.idempotency).toBe('mutable');

    dispose();
    expect(actions.size).toBe(0);
    // 幂等:第二次撤销不该抛,也不该误删别人后注册的同名动作。
    dispose();
    expect(actions.size).toBe(0);
  });

  it('注册到一半被拒(同名已在)时撤掉已注册的再抛,不留半套动作', () => {
    const actions = new Map<string, InvestAction>();
    let calls = 0;
    const registry: ActionRegistry = {
      register(action) {
        calls += 1;
        if (calls === 2) throw new Error('动作 home.cards.set 已经注册过');
        actions.set(action.name, action);
        return () => { actions.delete(action.name); };
      },
      get: (name) => actions.get(name),
      list: () => [],
      describe: () => () => {},
      descriptions: () => [],
      subscribe: () => () => {},
    };
    expect(() => registerHomeCardActions(registry, fakeService().service)).toThrow(/已经注册过/);
    expect(actions.size).toBe(0);
  });
});

describe('home.cards.list', () => {
  it('把读快照投影成 {revision,status,persisted,surface,views},且不写', async () => {
    const { actions, fake } = setup();
    const list = actions.get('home.cards.list')!;

    const result = await list.run({}) as Record<string, unknown>;
    expect(result).toMatchObject({
      revision: 0,
      status: 'ready',
      persisted: false,
      surface: 'unknown',
    });
    expect((result['views'] as HomeCardView[]).map((one) => one.local)).toEqual(['a', 'b']);
    expect(fake.setCalls).toHaveLength(0);
    expect(fake.resetCalls).toHaveLength(0);
  });

  it('默认是摘要行:不带 variants/description;detail:"full" 才回完整视图', async () => {
    const { actions } = setup();
    const list = actions.get('home.cards.list')!;
    const compact = await list.run({}) as { views: Array<Record<string, unknown>>; count: number };
    expect(compact.count).toBe(2);
    expect(compact.views[0]).toMatchObject({ local: 'a', enabled: true, position: 0, span: 2 });
    expect(compact.views[0]).not.toHaveProperty('variants');
    expect(compact.views[0]).not.toHaveProperty('description');

    const full = await list.run({ detail: 'full' }) as { views: HomeCardView[] };
    expect(full.views[0]).toHaveProperty('variants');
    expect(full.views[0]).toHaveProperty('description');
  });

  it('没有参数也能读(工具会把 args 省略成 undefined)', async () => {
    const { actions } = setup();
    await expect(actions.get('home.cards.list')!.run(undefined)).resolves.toMatchObject({ revision: 0 });
  });

  it('读失败(DB 已释放这类)折成 storage-unavailable,不冒充空布局', async () => {
    const { actions, fake } = setup();
    fake.errors.read = new Error('home layout: DB 已释放');
    await expect(actions.get('home.cards.list')!.run({})).rejects.toMatchObject({
      code: 'storage-unavailable',
    });
  });
});

describe('home.cards.set', () => {
  it('把 {baseRevision,order,cards} 原样交给服务,并回写后的快照', async () => {
    const { actions, fake } = setup();
    const set = actions.get('home.cards.set')!;

    const result = await set.run({
      baseRevision: 0,
      order: ['b', 'a'],
      cards: { a: { enabled: false, span: 2 } },
    }) as Record<string, unknown>;

    expect(fake.setCalls).toEqual([
      { baseRevision: 0, order: ['b', 'a'], cards: { a: { enabled: false, span: 2 } } },
    ]);
    expect(result).toMatchObject({ revision: 1, persisted: true, status: 'ready', surface: 'unknown' });
    expect((result['views'] as HomeCardView[]).map((one) => one.local)).toEqual(['b', 'a']);
  });

  it('只给 cards 时 order 不出现(不是空数组)', async () => {
    const { actions, fake } = setup();
    await actions.get('home.cards.set')!.run({ cards: { b: { span: 2 } } });
    expect(fake.setCalls[0]).toEqual({ cards: { b: { span: 2 } } });
    expect('order' in fake.setCalls[0]!).toBe(false);
    expect('baseRevision' in fake.setCalls[0]!).toBe(false);
  });

  it('空补丁也照原样交给服务:去重与「不涨 revision」归服务层', async () => {
    const empty = setup();
    await empty.actions.get('home.cards.set')!.run({});
    expect(empty.fake.setCalls).toEqual([{}]);

    const withBase = setup();
    await withBase.actions.get('home.cards.set')!.run({ baseRevision: 0, cards: {} });
    expect(withBase.fake.setCalls).toEqual([{ baseRevision: 0, cards: {} }]);
  });

  it('非法参数在碰服务之前被拒:bad-args', async () => {
    const { actions, fake } = setup();
    const set = actions.get('home.cards.set')!;
    const cases: unknown[] = [
      null,
      [],
      'order=1',
      { baseRevision: -1 },
      { baseRevision: 1.5 },
      { baseRevision: '0' },
      { order: 'a' },
      { order: ['a', 1] },
      { order: [''] },
      { cards: [] },
      { cards: { a: { enabled: 'yes' } } },
      { cards: { a: { span: 3 } } },
      { cards: { a: { span: '2' } } },
      { cards: { a: null } },
    ];
    for (const args of cases) {
      await expect(set.run(args)).rejects.toMatchObject({ code: 'bad-args' });
    }
    expect(fake.setCalls).toHaveLength(0);
  });

  it('服务抛的 bad-args / stale-revision 原样上来(带当前 revision)', async () => {
    const { actions, fake } = setup();
    const set = actions.get('home.cards.set')!;

    fake.errors.set = new BadLayoutArgsError('order 不是当前目录的完整排列');
    await expect(set.run({ order: ['a', 'b'] })).rejects.toMatchObject({ code: 'bad-args' });

    fake.errors.set = new StaleLayoutRevisionError(7);
    await expect(set.run({ baseRevision: 0, order: ['a', 'b'] })).rejects.toMatchObject({
      code: 'stale-revision',
      revision: 7,
    });
  });

  it('其余写失败折成 storage-unavailable(路由按它回 503)', async () => {
    const { actions, fake } = setup();
    fake.errors.set = new Error('SQLITE_FULL: database or disk is full');
    await expect(actions.get('home.cards.set')!.run({ order: ['a', 'b'] })).rejects.toMatchObject({
      code: 'storage-unavailable',
    });
  });
});

describe('home.cards.reset', () => {
  it('不带参数时 baseRevision 是 undefined(无条件重置)', async () => {
    const { actions, fake } = setup();
    const reset = actions.get('home.cards.reset')!;

    await reset.run({});
    await reset.run(undefined);
    expect(fake.resetCalls).toEqual([undefined, undefined]);
  });

  it('带 baseRevision 时原样传下去', async () => {
    const { actions, fake } = setup();
    await actions.get('home.cards.reset')!.run({ baseRevision: 0 });
    expect(fake.resetCalls).toEqual([0]);
  });

  it('返回重置后的快照(默认行,不是空数组)', async () => {
    const { actions, fake } = setup();
    const result = await actions.get('home.cards.reset')!.run({}) as Record<string, unknown>;
    expect(result).toMatchObject({ revision: 1, persisted: true, status: 'ready', surface: 'unknown' });
    expect((result['views'] as HomeCardView[]).map((one) => one.local)).toEqual(['a', 'b']);
    expect(fake.rows).toHaveLength(2);
  });

  it('非法 baseRevision 是 bad-args,并且不调服务', async () => {
    const { actions, fake } = setup();
    for (const args of [{ baseRevision: -1 }, { baseRevision: '1' }, null]) {
      await expect(actions.get('home.cards.reset')!.run(args)).rejects.toMatchObject({ code: 'bad-args' });
    }
    expect(fake.resetCalls).toHaveLength(0);
  });

  it('stale 与存储失败各有各的码', async () => {
    const { actions, fake } = setup();
    const reset = actions.get('home.cards.reset')!;

    fake.errors.reset = new StaleLayoutRevisionError(4);
    await expect(reset.run({ baseRevision: 0 })).rejects.toMatchObject({ code: 'stale-revision', revision: 4 });

    fake.errors.reset = new Error('SQLITE_BUSY');
    await expect(reset.run({})).rejects.toMatchObject({ code: 'storage-unavailable' });
  });
});
