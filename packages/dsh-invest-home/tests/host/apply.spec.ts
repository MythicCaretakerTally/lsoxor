// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * host 半入口的判据:真正把 DB / 服务 / dataset / 路由 / 动作接到宿主上,并在卸载时
 * 清干净。
 *
 * 这里钉三件只有 `apply` 才存在的事:
 *
 * 1. **R24:重置写回注册表的默认行,不是空布局。** `LayoutDb` 的 `defaultCards` 必须是
 *    `() => registry.defaults()`(闭包,不是启动时快照);写成 `() => []` 的结果是用户点一次
 *    「恢复默认」就把十张卡全丢了,而且**看起来像正常保存**。
 * 2. **缺能力只降级。** `invest` / `webServer` / `investActions` / `provide` / `inject` 任一
 *    缺席都只告警 —— 首页本身是浏览器半,host 接线少一条不该让整页起不来。
 * 3. **清理是 effect 作用域。** 卸载后 DB 关闭(读写抛错)、dataset/路由/动作各自撤销;
 *    `apply` 跑两次(重挂/HMR)不抛。
 */

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatasetInfo, DatasetProvider } from 'dsh-invest';
import type { HomeCardRegistration } from '../../src/shared/cards.ts';
import { fullCardId } from '../../src/shared/card-id.ts';
import { HOME_CARD_SEED } from '../../src/shared/catalog.ts';

/** 发现面默认目录:十张 seed + 首页自己的热榜卡(重排在末尾)。 */
const HOME_CARD_LOCALS: readonly string[] = [
  ...HOME_CARD_SEED.map((one) => one.local),
  'hot',
];
/** 首页自己注册的卡片 local（reset 后带 selected 的就是这些）。 */
const HOME_REGISTERED: ReadonlySet<string> = new Set([
  'today', 'hot', 'hot-stocks', 'hot-sectors', 'limit-up', 'turnover', 'capital-flow', 'global', 'calendar',
]);
const HOME_CARD_IDS: readonly string[] = [
  ...HOME_CARD_SEED.map((one) => fullCardId(one.owner ?? 'dsh-invest-home', one.local)),
  'dsh-invest-home:hot',
];
import { apply, name } from '../../src/index.ts';
import type { InvestHomeCardsService } from '../../src/host/registry.ts';

/** 两种语言同文的测试文案。 */
function text(value: string): { zh: string; en: string } {
  return { zh: value, en: value };
}

/** 一份最小卡片注册。 */
function registration(local: string): HomeCardRegistration {
  return { local, name: text(local), description: text(local) };
}

interface RouteRegistration {
  readonly kind: 'prefix' | 'exact';
  readonly path: string;
  readonly handler: (req: unknown, res: unknown) => unknown;
}

/** 替身宿主能看到的一切。 */
interface Host {
  readonly ctx: Record<string, unknown>;
  readonly provided: Map<string, unknown>;
  readonly datasets: DatasetProvider[];
  readonly routes: RouteRegistration[];
  readonly actionNames: string[];
  readonly warns: string[];
  /** 跑完全部 effect 清理与注入 fiber 的撤销;可重复调用。 */
  cleanup(): void;
}

/**
 * 一个结构替身的宿主。
 *
 * `provide` / `inject` / `get` 都按 cordis 的行为建模:**重复提供、重复路由、重复动作、
 * 重复 dataset 都抛错**(这正是「apply 跑两次」要处理的那条);依赖不齐时注入不执行。
 * @param options - 想模拟缺席哪条接缝。
 */
function host(options: {
  readonly homeDir?: string;
  readonly invest?: boolean;
  readonly webServer?: boolean;
  readonly investActions?: boolean;
  readonly provide?: boolean;
  readonly get?: boolean;
  readonly inject?: boolean;
} = {}): Host {
  const provided = new Map<string, unknown>();
  const datasets: DatasetProvider[] = [];
  const routes: RouteRegistration[] = [];
  const actionNames: string[] = [];
  const warns: string[] = [];
  const effectCleanups: Array<() => void> = [];
  const fibers: Array<{ dispose(): void }> = [];

  const homeDir = options.homeDir ?? '/nonexistent-dsh-home';
  const seam = {
    homeDir,
    datasets: (): readonly DatasetInfo[] => [],
    provideDataset(provider: DatasetProvider) {
      if (datasets.some((one) => one.id === provider.id)) {
        throw new Error(`dataset '${provider.id}' 已经注册过了`);
      }
      datasets.push(provider);
      return () => {
        const index = datasets.indexOf(provider);
        if (index >= 0) datasets.splice(index, 1);
      };
    },
  };

  const values: Record<string, unknown> = {
    invest: seam,
    webServer: {
      register(route: RouteRegistration) {
        if (routes.some((one) => one.path === route.path)) {
          throw new Error(`路由 ${route.path} 已经注册过了`);
        }
        routes.push(route);
        return () => {
          const index = routes.indexOf(route);
          if (index >= 0) routes.splice(index, 1);
        };
      },
    },
    investActions: {
      register(action: { readonly name: string }) {
        if (actionNames.includes(action.name)) throw new Error(`动作 ${action.name} 已经注册过`);
        actionNames.push(action.name);
        return () => {
          const index = actionNames.indexOf(action.name);
          if (index >= 0) actionNames.splice(index, 1);
        };
      },
    },
  };
  const available = (dep: string): boolean => {
    if (dep === 'invest') return options.invest !== false;
    if (dep === 'webServer') return options.webServer !== false;
    if (dep === 'investActions') return options.investActions !== false;
    return values[dep] !== undefined;
  };

  const ctx: Record<string, unknown> = {
    fiber: { name: 'dsh-invest-home' },
    effect(fn: () => (() => void) | void) {
      const off = fn();
      if (typeof off === 'function') effectCleanups.push(off);
    },
    logger: () => ({
      warn: (message: string) => { warns.push(message); },
      info: () => {},
    }),
  };
  if (options.provide !== false) {
    ctx['provide'] = (key: string, value: unknown) => {
      if (provided.has(key)) throw new Error(`服务 ${key} 已经提供过了`);
      provided.set(key, value);
    };
  }
  if (options.get !== false) {
    ctx['get'] = (key: string) => (key === 'invest' ? (options.invest === false ? undefined : seam) : values[key]);
  }
  if (options.inject !== false) {
    ctx['inject'] = (
      deps: readonly string[],
      fn: (injected: { get(name: string): unknown }) => (() => void) | void,
    ) => {
      // 依赖不齐时 cordis 不执行回调;这里同样不执行。
      if (!deps.every(available)) return { dispose() {} };
      const off = fn({
        get: (key: string) => (key === 'invest' ? (options.invest === false ? undefined : seam) : values[key]),
      });
      const fiber = { dispose: () => { if (typeof off === 'function') off(); } };
      fibers.push(fiber);
      return fiber;
    };
  }

  return {
    ctx,
    provided,
    datasets,
    routes,
    actionNames,
    warns,
    cleanup() {
      for (const off of effectCleanups.splice(0).reverse()) off();
      for (const fiber of fibers.splice(0)) fiber.dispose();
    },
  };
}

/** 响应替身:健康面/写路由的断言要看状态、头与 body。 */
interface FakeResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  ended: number;
  setHeader(name: string, value: string): void;
  end(body?: string): void;
}

function response(): FakeResponse {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    ended: 0,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    end(value) {
      this.ended += 1;
      this.body = value ?? '';
    },
  };
}

/** 一条本机请求;给了 body 就带上可读流(与真实 http 请求同形)。 */
function request(url: string, method = 'GET', body?: unknown): Record<string, unknown> {
  const req: Record<string, unknown> = { method, url, socket: { remoteAddress: '127.0.0.1' } };
  if (body !== undefined) {
    const text = JSON.stringify(body);
    req['on'] = (event: string, listener: (...args: unknown[]) => void) => {
      if (event === 'data') listener(text);
      if (event === 'end') listener();
      return req;
    };
  }
  return req;
}

/** 走**注册进宿主的那条 handler**(不是直接调 handleHomeRoute)。 */
async function callRoute(
  h: Host,
  url: string,
  method = 'GET',
  body?: unknown,
): Promise<{
  readonly handled: unknown;
  readonly res: FakeResponse;
  readonly json: Record<string, unknown>;
}> {
  const route = h.routes[0];
  if (route === undefined) throw new Error('没有注册前缀路由');
  const res = response();
  const handled = await route.handler(request(url, method, body), res);
  return { handled, res, json: res.body === '' ? {} : JSON.parse(res.body) as Record<string, unknown> };
}

let dir = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-home-apply-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('host 入口', () => {
  it('导出 name 与 apply', () => {
    expect(name).toBe('dsh-invest-home');
    expect(typeof apply).toBe('function');
  });

  it('提供 investHomeCards、注册控制 dataset / 前缀路由 / 三条动作', async () => {
    const h = host({ homeDir: dir });
    apply(h.ctx as never);

    const service = h.provided.get('investHomeCards') as InvestHomeCardsService;
    expect(service).toBeDefined();
    expect(service.features).toEqual(['cards', 'layout', 'actions', 'catalog']);

    expect(h.datasets.map((one) => one.id)).toEqual(['dsh-invest-home:layout', 'dsh-invest-home:rankings']);
    expect(h.datasets[0]).toMatchObject({ control: true, minIntervalMs: 0, cacheTtlMs: 0 });

    expect(h.routes.map((one) => one.path)).toEqual(['/dsh-invest-home']);
    expect(h.routes[0]).toMatchObject({ kind: 'prefix' });

    expect(h.actionNames).toEqual(['home.cards.list', 'home.cards.set', 'home.cards.reset']);

    // 路由真的接在服务上,不是一条空注册:健康面按 Spec §8.9 报四项。
    const { handled, res, json } = await callRoute(h, '/health');
    expect(handled).toBe(true);
    expect(res.statusCode).toBe(200);
    expect(json).toEqual({
      ok: true,
      data: {
        db: join(dir, 'invest', 'home', 'home.sqlite'),
        exists: false,
        revision: 0,
        cards: HOME_CARD_IDS.length,
        boards: [
          { board: 'discover', revision: 0, cards: HOME_CARD_IDS.length, status: 'ready' },
        ],
        controlDataset: true,
      },
    });
  });

  it('布局落在 invest.homeDir 下的 invest/home/home.sqlite,写才建目录', async () => {
    const h = host({ homeDir: dir });
    apply(h.ctx as never);
    const service = h.provided.get('investHomeCards') as InvestHomeCardsService;
    const file = join(dir, 'invest', 'home', 'home.sqlite');

    expect(existsSync(file)).toBe(false);
    await service.setLayout({ order: HOME_CARD_LOCALS });
    expect(existsSync(file)).toBe(true);
  });

  it('写之后健康面报 exists: true 与当前 revision', async () => {
    const h = host({ homeDir: dir });
    apply(h.ctx as never);
    const service = h.provided.get('investHomeCards') as InvestHomeCardsService;
    await service.setLayout({ order: [...HOME_CARD_LOCALS].reverse() });

    const { json } = await callRoute(h, '/health');
    expect(json['data']).toMatchObject({
      db: join(dir, 'invest', 'home', 'home.sqlite'),
      exists: true,
      revision: 1,
      cards: HOME_CARD_IDS.length,
      controlDataset: true,
    });
    h.cleanup();
  });

  it('invest 缺席时健康面如实报 controlDataset: false,其余照常', async () => {
    const previous = process.env.DSH_HOME;
    process.env.DSH_HOME = dir;
    try {
      const h = host({ invest: false });
      apply(h.ctx as never);
      const { json } = await callRoute(h, '/health');
      expect(json['data']).toMatchObject({
        db: join(dir, 'invest', 'home', 'home.sqlite'),
        controlDataset: false,
      });
      h.cleanup();
    } finally {
      if (previous === undefined) delete process.env.DSH_HOME;
      else process.env.DSH_HOME = previous;
    }
  });

  it('坏库:健康面 200 + unavailable 原因(不是 503),诊断面照常给默认视图', async () => {
    const file = join(dir, 'invest', 'home', 'home.sqlite');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'not a sqlite database at all');
    const h = host({ homeDir: dir });
    apply(h.ctx as never);

    const health = await callRoute(h, '/health');
    expect(health.res.statusCode).toBe(200);
    const data = health.json['data'] as Record<string, unknown>;
    expect(data).toMatchObject({ db: file, exists: true, revision: 0, cards: HOME_CARD_IDS.length });
    expect(typeof data['unavailable']).toBe('string');
    expect(String(data['unavailable']).length).toBeGreaterThan(0);

    const diagnostic = await callRoute(h, '/layout');
    expect(diagnostic.res.statusCode).toBe(200);
    expect((diagnostic.json['data'] as Record<string, unknown>)['status']).toBe('unavailable');
    h.cleanup();
  });

  it('空写不涨 revision:空补丁 200 原样返回,baseRevision 过期仍是 409', async () => {
    const h = host({ homeDir: dir });
    apply(h.ctx as never);
    const revisionOf = (json: Record<string, unknown>): unknown =>
      (json['data'] as Record<string, unknown>)['revision'];

    const empty = await callRoute(h, '/layout', 'PUT', { cards: {} });
    expect(empty.res.statusCode).toBe(200);
    expect(revisionOf(empty.json)).toBe(0);

    const sameBase = await callRoute(h, '/layout', 'PUT', { baseRevision: 0 });
    expect(sameBase.res.statusCode).toBe(200);
    expect(revisionOf(sameBase.json)).toBe(0);

    const perCardEmpty = await callRoute(h, '/layout', 'PUT', { baseRevision: 0, cards: { [HOME_CARD_SEED[0]!.local]: {} } });
    expect(perCardEmpty.res.statusCode).toBe(200);
    expect(revisionOf(perCardEmpty.json)).toBe(0);

    const stale = await callRoute(h, '/layout', 'PUT', { baseRevision: 7, cards: {} });
    expect(stale.res.statusCode).toBe(409);
    expect(stale.json).toMatchObject({ ok: false, code: 'stale-revision', revision: 0 });

    // 真改一项才涨:反序 order 是一次显式排序命令。
    const order = [...HOME_CARD_LOCALS].reverse();
    const changed = await callRoute(h, '/layout', 'PUT', { baseRevision: 0, order });
    expect(changed.res.statusCode).toBe(200);
    expect(revisionOf(changed.json)).toBe(1);
    h.cleanup();
  });

  it('前缀下未知路径回 404;载体剥前缀后的相对未知路径由包装器兜底 404', async () => {
    const h = host({ homeDir: dir });
    apply(h.ctx as never);

    for (const url of ['/dsh-invest-home/nope', '/dsh-invest-home/']) {
      const { handled, res, json } = await callRoute(h, url);
      expect(handled, url).toBe(true);
      expect(res.statusCode, url).toBe(404);
      expect(json, url).toMatchObject({ ok: false, code: 'not-found' });
      expect(res.headers['cache-control'], url).toBe('no-store');
    }

    const relative = await callRoute(h, '/whatever');
    expect(relative.handled).toBe(false);
    expect(relative.res.statusCode).toBe(404);
    expect(relative.json).toMatchObject({ ok: false, code: 'not-found' });
    h.cleanup();
  });

  it('R24:重置写回的是注册表默认行,不是空布局', async () => {
    const h = host({ homeDir: dir });
    apply(h.ctx as never);
    const service = h.provided.get('investHomeCards') as InvestHomeCardsService;

    // 从没存过:读出来就是十张 seed 的默认行。
    const initial = await service.readLayout();
    expect(initial.cards.map((row) => row.local)).toEqual(HOME_CARD_LOCALS);
    expect(initial.persisted).toBe(false);

    // 先写一份**反序**布局,再重置:重置必须写回默认行而不是空数组。
    await service.setLayout({ order: [...HOME_CARD_LOCALS].reverse() });
    const reset = await service.resetLayout();
    expect(reset.cards).toEqual([
      ...HOME_CARD_SEED.map((one) => ({
        local: one.local,
        ...(HOME_REGISTERED.has(one.local) ? { selected: fullCardId('dsh-invest-home', one.local) } : {}),
        enabled: true,
        span: one.defaultSpan,
      })),
      { local: 'hot', selected: 'dsh-invest-home:hot', enabled: true, span: 1 },
    ]);
    expect(reset.cards.length).toBe(HOME_CARD_IDS.length);
    expect(reset.persisted).toBe(true);

    // 默认行是闭包:之后注册的卡也进下一次重置。
    service.register({ fiber: { name: 'acme' } }, registration('extra'));
    const again = await service.resetLayout();
    expect(again.cards.map((row) => row.local)).toContain('extra');
    // 真的落盘了 —— 再读一次还是这份。
    expect((await service.readLayout()).cards).toEqual(again.cards);
  });

  it('发现页的通用卡片由首页注册，场景绑定写进 dataset 引用', () => {
    const h = host({ homeDir: dir });
    apply(h.ctx as never);
    const service = h.provided.get('investHomeCards') as InvestHomeCardsService;
    const cards = new Map(service.cards().map((one) => [one.local, one]));
    for (const local of ['today', 'hot-stocks', 'hot-sectors', 'limit-up', 'turnover', 'capital-flow', 'calendar', 'global']) {
      expect(cards.get(local)?.dataset?.scene).toBeDefined();
      expect(cards.get(local)?.provider).toBeDefined();
    }
    // 人气榜与榜单面共用同一条双源场景（同花顺 + 东财）。
    expect(cards.get('hot')?.dataset).toMatchObject({
      id: 'ths:hot-list',
      scene: 'home:ranking:dsh-invest-home.ths-hot',
    });
    // 留在东财的两张卡没有场景绑定，也不由首页注册。
    expect(cards.get('ma')?.dataset?.scene).toBeUndefined();
    expect(cards.get('data-center')?.dataset).toBeUndefined();
  });

  it('缺 invest / webServer / investActions 只降级:服务照提供,不抛', () => {
    const h = host({ homeDir: dir, invest: false, webServer: false, investActions: false });
    expect(() => apply(h.ctx as never)).not.toThrow();
    expect(h.provided.get('investHomeCards')).toBeDefined();
    expect(h.datasets).toHaveLength(0);
    expect(h.routes).toHaveLength(0);
    expect(h.actionNames).toHaveLength(0);
    expect(h.warns.length).toBeGreaterThan(0);
  });

  it('没有 provide / inject / get 的旧宿主也不抛,只立生命周期', () => {
    const h = host({ homeDir: dir, provide: false, inject: false, get: false });
    expect(() => apply(h.ctx as never)).not.toThrow();
    expect(h.provided.size).toBe(0);
    expect(h.warns.length).toBeGreaterThan(0);
    h.cleanup();
  });

  it('homeDir 拿不到 invest 时回落到 $DSH_HOME', async () => {
    const previous = process.env.DSH_HOME;
    process.env.DSH_HOME = dir;
    try {
      const h = host({ get: false });
      apply(h.ctx as never);
      const service = h.provided.get('investHomeCards') as InvestHomeCardsService;
      await service.setLayout({ order: HOME_CARD_LOCALS });
      expect(existsSync(join(dir, 'invest', 'home', 'home.sqlite'))).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.DSH_HOME;
      else process.env.DSH_HOME = previous;
    }
  });

  it('清理后 DB 关闭、dataset / 路由 / 动作全部撤销,且重复清理不抛', async () => {
    const h = host({ homeDir: dir });
    apply(h.ctx as never);
    const service = h.provided.get('investHomeCards') as InvestHomeCardsService;
    await service.setLayout({ order: HOME_CARD_LOCALS });

    h.cleanup();
    await expect(service.readLayout()).rejects.toThrow();
    expect(h.datasets).toHaveLength(0);
    expect(h.routes).toHaveLength(0);
    expect(h.actionNames).toHaveLength(0);
    expect(() => h.cleanup()).not.toThrow();
  });

  it('apply 跑两次不抛:重复的 provide / dataset / 路由 / 动作各自降级成告警', async () => {
    const h = host({ homeDir: dir });
    expect(() => apply(h.ctx as never)).not.toThrow();
    expect(() => apply(h.ctx as never)).not.toThrow();
    expect(h.warns.length).toBeGreaterThan(0);

    // 只保留第一次那份注册(第二次全被拒),卸载后服务仍然关闭。
    expect(h.routes).toHaveLength(1);
    expect(h.actionNames).toHaveLength(3);
    expect(h.datasets).toHaveLength(2);
    const service = h.provided.get('investHomeCards') as InvestHomeCardsService;
    h.cleanup();
    await expect(service.readLayout()).rejects.toThrow();
    expect(h.datasets).toHaveLength(0);
  });
});
