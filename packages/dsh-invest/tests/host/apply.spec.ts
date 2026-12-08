/**
 * apply 的 CLI 接线:令牌、端点记录与 extras。
 *
 * 这里断的是**装配**(`handler.spec.ts` 已经覆盖路由行为):
 * webServer 到位后记录真的落到 `$DSH_HOME`,`/actions` 真的拿这份令牌放行,
 * dispose 后记录真的消失。记录是两个进程之间唯一的通道,内存里接对了不算数 ——
 * CLI 只看磁盘。
 * @module tests/host/apply
 */

import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSqliteExecutorSessionPersistence } from 'dsh-invest-executor-session-persistence-sqlite';
import { apply, actionFaceOf, type EndpointRecord } from '../../src/index.ts';
import { buildExecutorSessionHeader } from '../../src/host/trading/executor-session-header.ts';
import { createActionRegistry } from '../../src/shared/actions/registry.ts';
import { codedError } from '../../src/shared/actions.ts';
import type { InvestRuntime, InvestSeam } from '../../src/host/invest/runtime.ts';
import type { InvestSourcesRegistry } from '../../src/host/sources/contracts.ts';
import { sampleManifest } from '../shared/invest/helpers.ts';

/** `apply` 的 ctx 参数(宿主契约没有单独导出,从签名取)。 */
type ApplyCtx = Parameters<typeof apply>[0];

/** 注册进来的路由。 */
interface Route {
  kind: 'prefix' | 'exact';
  path: string;
  handler: (req: unknown, res: unknown) => void | Promise<void>;
  auth?: AuthRule;
}

type AuthRule = string | ((request: {
  url: URL;
  headers?: { get(name: string): string | null } | Record<string, string | readonly string[] | undefined>;
}) => string);

/** 响应替身。 */
interface FakeResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

/** 用例的临时 `DSH_HOME`(也是 `DSH_INVEST_WORKSPACE`,让工作区不取决于 cwd)。 */
let home = '';
/** 用例开始前的环境变量,结束时原样还回去。 */
let savedHome: string | undefined;
let savedWorkspace: string | undefined;
/** 本用例的 ctx;`afterEach` 兜底清理,断言中途失败也不留后台句柄。 */
let ctx: ReturnType<typeof fakeCtx> | undefined;

/**
 * 最小宿主 ctx。
 *
 * `inject` 只在 webServer 这条上真的调用回调 —— 其余接缝(sessions / storageDomain /
 * tools)在单测里本就缺席,apply 必须照常返回,不能因为它们 pending。
 * @param hasOrigin - 替身 webServer 是否提供 `getOrigin()`(老宿主没有它)。
 * @returns 可调用的 ctx 与它注册的路由。
 */
function fakeCtx(hasOrigin = true) {
  const routes: Route[] = [];
  const upgrades: Array<{ path: string; auth?: AuthRule }> = [];
  const cleanups: Array<() => void> = [];
  /** apply 提供过的服务键（顺序即调用顺序）与值。 */
  const provided: string[] = [];
  const services = new Map<string, unknown>();
  const webServer = {
    register(route: Route): () => void {
      routes.push(route);
      return () => {};
    },
    registerUpgrade(route: { path: string; handler: (...args: unknown[]) => void; auth?: AuthRule }): () => void {
      upgrades.push({ path: route.path, ...(route.auth === undefined ? {} : { auth: route.auth }) });
      return () => {};
    },
    ...(hasOrigin ? { getOrigin: (): string => 'http://127.0.0.1:1234' } : {}),
  };
  const ctx = {
    effect(fn: () => (() => void) | void): void {
      const cleanup = fn();
      if (typeof cleanup === 'function') cleanups.push(cleanup);
    },
    inject(
      deps: readonly string[],
      fn: (injected: { get(name: string): unknown }) => (() => void) | void,
    ): { dispose(): void } {
      if (deps.includes('webServer')) {
        fn({ get: (name) => (name === 'webServer' ? webServer : undefined) });
      }
      return { dispose() { /* 子 fiber 的清理由 apply 的清理链负责 */ } };
    },
    provide(name: string, value?: unknown): void { provided.push(name); services.set(name, value); },
    provided,
    services,
    routes,
    upgrades,
    /** 跑 apply 登记的全部清理;重复调用是空操作。 */
    disposeAll(): void {
      for (const cleanup of cleanups.splice(0).reverse()) cleanup();
    },
  };
  return ctx;
}

/** 本进程的端点记录路径(与实现无关,由记录契约推出)。 */
function endpointFile(): string {
  return join(home, 'invest', 'hosts', `${process.pid}.json`);
}

/** 等记录落盘并读回来。 */
async function readRecord(): Promise<EndpointRecord> {
  const file = endpointFile();
  await vi.waitFor(async () => expect((await stat(file)).isFile()).toBe(true));
  return JSON.parse(await readFile(file, 'utf8')) as EndpointRecord;
}

/**
 * 发一次请求给 apply 注册的 `/dsh-invest` 路由。
 * @param routes - 注册表。
 * @param url - 前缀之后的相对路径。
 * @param headers - 请求头。
 * @param init - 方法与请求体(POST 才需要)。
 * @returns 响应替身。
 */
async function callRoute(
  routes: Route[],
  url: string,
  headers: Record<string, string> = {},
  init: { readonly method?: string; readonly body?: string } = {},
): Promise<FakeResponse> {
  const route = routes.find((one) => one.path === '/dsh-invest');
  if (route === undefined) throw new Error('apply 没有注册 /dsh-invest 路由');
  const res: FakeResponse = { statusCode: 0, headers: {}, body: '' };
  const response = {
    set statusCode(value: number) { res.statusCode = value; },
    get statusCode(): number { return res.statusCode; },
    setHeader(name: string, value: string) { res.headers[name] = value; },
    end(body?: string) { res.body = body ?? ''; },
  };
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  let bodySent = false;
  const req = {
    method: init.method ?? 'GET',
    url,
    socket: { remoteAddress: '127.0.0.1' },
    headers,
    on(event: string, listener: (...args: unknown[]) => void): unknown {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      /*
       * 请求体只在处理器**挂上 end 监听之后**才回放：真实 socket 上数据不会
       * 早于监听到达，而 readBody 是先挂监听再等。分两次队列会漏掉一半。
       */
      if (event === 'end' && init.body !== undefined && !bodySent) {
        bodySent = true;
        queueMicrotask(() => {
          for (const notify of listeners.get('data') ?? []) notify(Buffer.from(init.body!, 'utf8'));
          for (const notify of listeners.get('end') ?? []) notify();
        });
      }
      return req;
    },
  };
  const done = route.handler(req, response);
  await done;
  return res;
}

/**
 * 一个真的活着、但不是本进程的 pid —— 锁的「另一台宿主」判据用 `kill(pid,0)`，
 * 死 pid 会被当作 stale 回收，测不出冲突。
 */
async function foreignProcess(): Promise<{ readonly pid: number; stop(): Promise<void> }> {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  if (child.pid === undefined) throw new Error('child has no pid');
  // 等 it 真的起来:刚 spawn 的 pid 在 kill(pid,0) 之前也可能已经可用,但稳一点。
  await new Promise<void>((resolve) => { setTimeout(resolve, 50); });
  return {
    pid: child.pid,
    async stop() {
      child.kill('SIGKILL');
      await new Promise<void>((resolve) => { child.once('exit', () => { resolve(); }); });
    },
  };
}

beforeEach(async () => {
  savedHome = process.env.DSH_HOME;
  savedWorkspace = process.env.DSH_INVEST_WORKSPACE;
  home = await mkdtemp(join(tmpdir(), 'dsh-cli-apply-'));
  process.env.DSH_HOME = home;
  process.env.DSH_INVEST_WORKSPACE = home;
});

afterEach(async () => {
  ctx?.disposeAll();
  ctx = undefined;
  if (savedHome === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = savedHome;
  if (savedWorkspace === undefined) delete process.env.DSH_INVEST_WORKSPACE;
  else process.env.DSH_INVEST_WORKSPACE = savedWorkspace;
  await rm(home, { recursive: true, force: true });
});

describe('invest 服务装配', () => {
  it('apply 提供的 invest / investMarket 都是冻结的窄面', async () => {
    ctx = fakeCtx();
    apply(ctx as unknown as ApplyCtx, {});
    await readRecord();
    const seam = ctx.services.get('invest') as object;
    const market = ctx.services.get('investMarket') as object;
    expect(Object.isFrozen(seam)).toBe(true);
    expect(Object.keys(seam).sort()).toEqual(['credentialStore', 'credentials', 'datasets', 'features', 'fetchBytes', 'homeDir', 'provideDataset', 'provideDatasets', 'provideProviderConfig', 'provideScene', 'provideSceneBinding', 'provideVenue', 'provideVenues', 'providerConfigs', 'scenes', 'venues']);
    expect(Object.isFrozen(market)).toBe(true);
    expect(Object.keys(market).sort()).toEqual(['catalog', 'quoteBatch', 'revision', 'sources', 'venues']);
  });

  it('invest 已被占用时 apply 仍提供 investMarket', async () => {
    ctx = fakeCtx();
    const provide = ctx.provide.bind(ctx);
    ctx.provide = (name: string, value?: unknown): void => {
      if (name === 'invest') throw new Error('invest 已被提供');
      provide(name, value);
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      apply(ctx as unknown as ApplyCtx, {});
      // 等端点记录落盘，避免 afterEach 删临时目录与异步写竞争。
      await readRecord();
      expect(ctx.services.has('invest')).toBe(false);
      // invest 的失败不能连带吞掉另一个消费面。
      expect(ctx.services.has('investMarket')).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('端点记录', () => {
  it('webServer 接上后写端点记录,dispose 时删掉', async () => {
    ctx = fakeCtx();
    apply(ctx as unknown as ApplyCtx, {});
    const record = await readRecord();
    expect(record.apiVersion).toBe(1);
    expect(record.token).toMatch(/^[0-9a-f]{32}$/);
    expect(record.origin).toBe('http://127.0.0.1:1234');
    expect(record.pid).toBe(process.pid);
    expect(record.workspace).toBe(home);
    expect(record.startedAt).toEqual(expect.any(Number));

    ctx.disposeAll();
    await vi.waitFor(() => expect(existsSync(endpointFile())).toBe(false));
  });

  it('同一进程第二个 apply 拥有记录:第一个 dispose 不会删掉它', async () => {
    /*
     * 同一进程里 apply 可能跑不止一次(会话切换/重载),它们共用 `<pid>.json`。
     * 后一个 apply 会用**自己的**新令牌覆盖记录;前一个的 disposer 若无条件 rm,
     * 就会把活着的后一份删掉 —— CLI 从此发现不了宿主,而磁盘上干净的像正常退出。
     */
    ctx = fakeCtx();
    apply(ctx as unknown as ApplyCtx, {});
    const first = await readRecord();
    const secondCtx = fakeCtx();
    apply(secondCtx as unknown as ApplyCtx, {});
    // 记录换成第二个 apply 的令牌。用 waitFor 而不是 sleep:改名是异步的。
    let second: EndpointRecord | undefined;
    await vi.waitFor(async () => {
      const current = JSON.parse(await readFile(endpointFile(), 'utf8')) as EndpointRecord;
      second = current;
      expect(current.token).not.toBe(first.token);
    });
    if (second === undefined) throw new Error('记录没有换成第二个 apply 的令牌');

    // 先清理第一个;afterEach 再清理第二个,所以先把它交给 ctx。
    ctx.disposeAll();
    ctx = secondCtx;
    // 清理链里的删记录是异步的(读回令牌再删),给它落定的时间。
    await new Promise<void>((resolve) => { setTimeout(resolve, 100); });
    const kept = JSON.parse(await readFile(endpointFile(), 'utf8')) as EndpointRecord;
    expect(kept.token).toBe(second.token);
    expect(kept.origin).toBe('http://127.0.0.1:1234');
  });

  it('老宿主没有 getOrigin:不写记录,令牌仍然生效', async () => {
    ctx = fakeCtx(false);
    apply(ctx as unknown as ApplyCtx, {});
    // 异步 IIFE 应当直接返回;给微任务一个落定的机会。
    await new Promise<void>((resolve) => { setTimeout(resolve, 20); });
    await expect(readdir(join(home, 'invest', 'hosts'))).rejects.toThrow();
    /*
     * 记录写不出来,但令牌门不能因此变成「没有令牌」:那会让 /actions 回 503
     * (本部署没接 CLI 面),而真实情况是「接了,但这一位调用方不知道令牌」。
     */
    const res = await callRoute(ctx.routes, '/actions', { 'x-dsh-invest-token': 'whatever' });
    expect(res.statusCode).toBe(403);
  });
});

describe('CLI extras', () => {
  it('端点记录里的令牌能敲开 /actions(不再是 503)', async () => {
    ctx = fakeCtx();
    apply(ctx as unknown as ApplyCtx, {});
    const record = await readRecord();
    const res = await callRoute(ctx.routes, '/actions', { 'x-dsh-invest-token': record.token });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      apiVersion: number;
      actions: Array<{ side: string; name: string }>;
    };
    expect(body.apiVersion).toBe(1);
    // 宿主动作本来就在(下载/交易/回测……),装配后 CLI 应当看得见它们。
    expect(body.actions.length).toBeGreaterThan(0);
    expect(body.actions.every((action) => action.side === 'host')).toBe(true);

    // 反证:错令牌 403 而不是 503 —— 说明门是活的,不是「缺令牌就放行」。
    const wrong = await callRoute(ctx.routes, '/actions', { 'x-dsh-invest-token': 'nope' });
    expect(wrong.statusCode).toBe(403);
  });

  it('/health 的 lake 带上湖根与只读状态', async () => {
    ctx = fakeCtx();
    apply(ctx as unknown as ApplyCtx, {});
    await readRecord();
    const res = await callRoute(ctx.routes, '/health');
    expect(res.statusCode).toBe(200);
    const lake = (JSON.parse(res.body) as { lake?: Record<string, unknown> }).lake;
    // 只有 lakeFace 接上,doctor 才能只读 /health 回答「为什么写被拒」。
    expect(lake).toMatchObject({
      root: join(home, 'invest', 'lake'),
      // 测试进程不启动湖(没有写锁),所以这里如实是只读。
      readOnly: true,
    });
    // 没有别人持锁时不该凭空造一个 pid;而且这次 /health 绝不该建出 sqlite 缓存
    // —— 健康检查带写盘副作用,正是终审要拆掉的那条。
    expect(lake).not.toHaveProperty('writerPid');
    expect(existsSync(join(home, 'invest', 'lake', '_cache', 'lake.sqlite'))).toBe(false);
  });

  it('/health 的 lake：本实例持锁时 readOnly false 且不带 writerPid', async () => {
    /*
     * 测试进程平时不启动湖(VITEST=true)。这条要的正是「锁在本进程手里」,
     * 所以临时让 apply 走生产分支;start 是后台的,轮询 /health 等锁落定。
     * 归还 VITEST 不撤回已经开始的 start —— 它的 disposer 在 afterEach 里收。
     */
    const savedVitest = process.env['VITEST'];
    process.env['VITEST'] = 'false';
    try {
      ctx = fakeCtx();
      const applied = ctx;
      apply(applied as unknown as ApplyCtx, {});
      await readRecord();
      let lake: Record<string, unknown> | undefined;
      await vi.waitFor(async () => {
        const res = await callRoute(applied.routes, '/health');
        lake = (JSON.parse(res.body) as { lake?: Record<string, unknown> }).lake;
        expect(lake).toMatchObject({ readOnly: false });
      }, { timeout: 5000 });
      // 持锁的就是自己:报自己的 pid 对「谁占着」没有信息量。
      expect(lake).not.toHaveProperty('writerPid');
    } finally {
      if (savedVitest === undefined) delete process.env['VITEST'];
      else process.env['VITEST'] = savedVitest;
    }
  });

  it('/health 的 lake：只读时 writerPid 是握着锁的另一个进程', async () => {
    const lakeDir = join(home, 'invest', 'lake');
    await mkdir(lakeDir, { recursive: true });
    // 本用例的父进程一定活着,且不可能是自己 —— 用它当「另一个写者」。
    const otherPid = process.ppid;
    await writeFile(
      join(lakeDir, '.writer.lock'),
      JSON.stringify({ pid: otherPid, at: Date.now() }),
      'utf8',
    );

    ctx = fakeCtx();
    apply(ctx as unknown as ApplyCtx, {});
    await readRecord();
    const res = await callRoute(ctx.routes, '/health');
    const lake = (JSON.parse(res.body) as { lake?: Record<string, unknown> }).lake;
    expect(lake).toMatchObject({ root: lakeDir, readOnly: true, writerPid: otherPid });
  });
});

describe('工具描述的动态注入', () => {
  it('动作注册表 describe 变化后重注册 invest_action 并带上新描述', () => {
    // 不要端点记录:这个用例只关心工具描述,异步落盘会和 afterEach 的 rm 抢目录。
    const fake = fakeCtx(false);
    const definitions: Array<{ description: string }> = [];
    const tools = {
      register(definition: { description: string }) {
        definitions.push(definition);
        return () => {
          const at = definitions.indexOf(definition);
          if (at >= 0) definitions.splice(at, 1);
        };
      },
    };
    type CtxWithGet = typeof fake & { get(name: string): unknown };
    const withGet = fake as CtxWithGet;
    withGet.get = (name: string): unknown => (name === 'tools' ? tools : undefined);
    const originalInject = fake.inject;
    fake.inject = (deps, fn) => {
      if (deps.includes('tools')) fn({ get: (name) => (name === 'tools' ? tools : undefined) });
      return originalInject(deps, fn);
    };
    try {
      apply(fake as ApplyCtx, {});
      const actions = fake.services.get('investActions') as { describe(id: string, text: string): () => void };
      const before = definitions.at(-1)?.description ?? '';
      expect(before).not.toContain('me.token_plan.*');
      actions.describe('me.token_plan', 'me.token_plan.*:Token Plan 账户');
      const after = definitions.at(-1)?.description ?? '';
      expect(after).toContain('me.token_plan.*:Token Plan 账户');
    } finally {
      fake.disposeAll();
    }
  });
});

describe('actionFaceOf', () => {
  /** 造一条最小的宿主动作。 */
  function action(name: string, side: 'host' | 'client', run: () => Promise<unknown>) {
    return { name, side, title: name, args: {}, idempotency: 'pure' as const, run };
  }

  it('只投影宿主侧动作,并把执行结果折成结果信封', async () => {
    const registry = createActionRegistry();
    registry.register(action('echo', 'host', async () => ({ x: 1 })));
    // 客户端动作在出口被滤掉:CLI 拿到也执行不了,列出来只会让 list 说谎。
    registry.register(action('chart.set_symbol', 'client', async () => undefined));
    const face = actionFaceOf(registry);
    expect(face.manifest().map((one) => one.name)).toEqual(['echo']);
    await expect(face.run('echo', {}, {})).resolves.toEqual({ ok: true, result: { x: 1 } });
  });

  it('名字不存在 / 不是宿主动作 → action-unknown;执行体抛错折成带码的失败', async () => {
    const registry = createActionRegistry();
    registry.register(action('chart.set_symbol', 'client', async () => undefined));
    registry.register(action('boom', 'host', async () => { throw new Error('boom'); }));
    const face = actionFaceOf(registry);
    expect(await face.run('nope', {}, {})).toMatchObject({ ok: false, code: 'action-unknown' });
    expect(await face.run('chart.set_symbol', {}, {})).toMatchObject({ ok: false, code: 'action-unknown' });
    // 抛错在这一层翻译成信封(与代理同一个出口):路由只认得 HTTP,再往下折只会
    // 把带码的失败压成 script-error。
    expect(await face.run('boom', {}, {})).toMatchObject({
      ok: false,
      code: 'script-error',
      message: 'boom 执行失败:boom',
    });
  });

  it('参数不合声明 → bad-args，且执行体不被调用', async () => {
    const registry = createActionRegistry();
    let ran = false;
    registry.register({
      name: 'strict.echo',
      side: 'host',
      title: '严格回显',
      args: { type: 'object', required: ['x'], properties: { x: { type: 'string' } } },
      idempotency: 'pure',
      run: async () => {
        ran = true;
        return {};
      },
    });
    const face = actionFaceOf(registry);
    expect(await face.run('strict.echo', {}, {})).toMatchObject({
      ok: false,
      code: 'bad-args',
      message: 'args 缺少 x',
    });
    expect(ran).toBe(false);
  });

  it('带码的抛出保留自己的码（stale-revision 不被折成 script-error）', async () => {
    const registry = createActionRegistry();
    registry.register({
      name: 'chart.commit',
      side: 'host',
      title: '提交图表',
      args: {},
      idempotency: 'mutable',
      run: async () => {
        throw codedError('stale-revision', '图表已被别人改过', 7);
      },
    });
    expect(await actionFaceOf(registry).run('chart.commit', {}, {})).toMatchObject({
      ok: false,
      code: 'stale-revision',
    });
  });
});

describe('invest 注册面', () => {
  it('apply 只提供 ctx.invest；investSources/executors/exchanges/lake 都不再提供', () => {
    // 不需要端点记录：没有 getOrigin 的老宿主路径照样提供全部服务面。
    const fake = fakeCtx(false);
    apply(fake as never);
    expect(fake.provided).toContain('invest');
    const invest = fake.services.get('invest') as InvestRuntime;
    expect(invest).toBeDefined();
    expect(fake.services.has('investSources')).toBe(false);
    expect(fake.services.has('investExecutors')).toBe(false);
    expect(fake.services.has('investExchanges')).toBe(false);
    expect(fake.services.has('investLakeVenues')).toBe(false);

    const handle = invest.provideVenue(sampleManifest());
    expect(invest.venues().map((one) => one.id)).toEqual(['sse']);
    handle();
    expect(invest.venues()).toEqual([]);
    fake.disposeAll();
  });

  it('provides investSchedule with the three built-in projections', () => {
    const fake = fakeCtx(false);
    apply(fake as never);
    expect(fake.provided).toContain('investSchedule');
    const scheduler = fake.services.get('investSchedule') as { list(): Array<{ id: string; origin: string }>; detail(id: string): unknown };
    const views = scheduler.list();
    expect(views.map((view) => view.id).sort()).toEqual([
      'core:catalog:refresh',
      'core:executor-schedules',
      'core:lake:sync',
    ]);
    expect(views.every((view) => view.origin === 'built-in')).toBe(true);
    expect(scheduler.detail('missing')).toBeUndefined();
    fake.disposeAll();
  });

  it('/health 带上 Hub 统计（/router/hub 之外的诊断入口）', async () => {
    const fake = fakeCtx(false);
    apply(fake as never);
    const res = await callRoute(fake.routes, '/health');
    expect(JSON.parse(res.body).hub).toMatchObject({ topics: [], slots: [], upstreams: 0, retrying: 0 });
    fake.disposeAll();
  });

  it('浏览器路由要求宿主认证;CLI 动作与健康检查凭令牌放行', async () => {
    const fake = fakeCtx();
    ctx = fake;
    apply(fake as never);
    const route = fake.routes[0];
    expect(typeof route?.auth).toBe('function');
    const decide = route?.auth as (request: {
      url: URL;
      headers?: Record<string, string>;
    }) => string;
    expect(decide({ url: new URL('http://127.0.0.1:1234/dsh-invest/charts') })).toBe('required');
    expect(decide({ url: new URL('http://127.0.0.1:1234/dsh-invest/health') })).toBe('required');
    expect(fake.upgrades.map((upgrade) => upgrade.auth)).toEqual(['required']);
    const record = await readRecord();
    const token = { 'x-dsh-invest-token': record.token };
    expect(decide({ url: new URL('http://127.0.0.1:1234/dsh-invest/health'), headers: token })).toBe('anonymous');
    expect(decide({ url: new URL('http://127.0.0.1:1234/dsh-invest/actions'), headers: token })).toBe('anonymous');
    expect(decide({ url: new URL('http://127.0.0.1:1234/dsh-invest/actions/order.place'), headers: token })).toBe('anonymous');
    expect(decide({ url: new URL('http://127.0.0.1:1234/dsh-invest/health'), headers: { 'x-dsh-invest-token': 'nope' } })).toBe('required');
    expect(decide({ url: new URL('http://127.0.0.1:1234/dsh-invest/charts'), headers: token })).toBe('required');
    fake.disposeAll();
  });

  it('apply 只注册 mux 的升级路由', () => {
    const fake = fakeCtx(false);
    apply(fake as never);
    expect(fake.upgrades.map((route) => route.path)).toEqual(['/dsh-invest/mux']);
    fake.disposeAll();
  });

  it('dataset 面接通：seam 注册的 provider 出现在 /datasets、/datasets/:id 与 /health', async () => {
    const fake = fakeCtx(false);
    apply(fake as never);
    const seam = fake.services.get('invest') as InvestSeam;
    // `homeDir` 是宿主解析好的 `$DSH_HOME`，插件不必自己再读环境变量。
    expect(seam.homeDir).toBe(home);

    seam.provideDataset({
      id: 'x:y',
      title: { zh: 'x', en: 'y' },
      control: true,
      read: async () => ({ rows: [] }),
    });

    const list = await callRoute(fake.routes, '/datasets');
    expect(list.statusCode).toBe(200);
    const listed = JSON.parse(list.body) as { ok: boolean; data: Array<{ id: string; control?: boolean }> };
    expect(listed.ok).toBe(true);
    expect(listed.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'x:y', control: true }),
    ]));

    const one = await callRoute(fake.routes, '/datasets/x:y?params=%7B%7D');
    expect(one.statusCode).toBe(200);
    expect(JSON.parse(one.body)).toMatchObject({ ok: true, data: { rows: [] } });

    const health = JSON.parse((await callRoute(fake.routes, '/health')).body) as {
      datasets?: { providers: number; control: number; cacheMisses: number };
    };
    // spec §8.9 的扁平形状:providers 是注册数,reader 的命中计数与 hub 的账本平铺。
    // x:y + 3 个 detail section + 5 个执行会话 dataset(view / journal / execution-events / signals / list)。
    expect(health.datasets).toMatchObject({ providers: 9, control: 1, cacheMisses: expect.any(Number) });
    fake.disposeAll();
  });

  it('apply 建了一个 Hub，并通过 /router/hub 暴露统计', async () => {
    const fake = fakeCtx(false);
    apply(fake as never);
    const route = fake.routes.find((one) => one.path === '/dsh-invest')!;
    const res = { statusCode: 0, headers: {} as Record<string, string>, body: '' };
    await route.handler(
      { method: 'GET', url: '/router/hub', headers: {}, socket: { remoteAddress: '127.0.0.1' } },
      {
        set statusCode(value: number) { res.statusCode = value; },
        get statusCode() { return res.statusCode; },
        setHeader(name: string, value: string) { res.headers[name] = value; },
        end(body?: string) { res.body = body ?? ''; },
      },
    );
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ ok: true, data: { topics: [], slots: [] } });
    fake.disposeAll();
  });

  it('apply 暴露 /router/*；feed/目录缺席时 502 而不是让旧分派回 404', async () => {
    const fake = fakeCtx(false);
    apply(fake as never);
    const route = fake.routes.find((one) => one.path === '/dsh-invest')!;
    const res = { statusCode: 0, headers: {} as Record<string, string>, body: '' };
    await route.handler(
      { method: 'GET', url: '/router/catalog', headers: {}, socket: { remoteAddress: '127.0.0.1' } },
      {
        set statusCode(value: number) { res.statusCode = value; },
        get statusCode() { return res.statusCode; },
        setHeader(name: string, value: string) { res.headers[name] = value; },
        end(body?: string) { res.body = body ?? ''; },
      },
    );
    // 没有注册任何源：Router 分支必须回答 not-covered，而不是让旧分派回 not-found。
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body).code).toBe('not-covered');
    fake.disposeAll();
  });



  it('提供 investTelemetry,并把日志/事件与 /telemetry 接起来', async () => {
    const fake = fakeCtx();
    const exporters: Array<{ export(message: unknown): void }> = [];
    const logger = Object.assign(
      (_name?: string) => ({
        error() { /* 不用 */ },
        warn() { /* 不用 */ },
        info() { /* 不用 */ },
        debug() { /* 不用 */ },
      }),
      {
        exporter(exporter: { export(message: unknown): void }) {
          exporters.push(exporter);
          return () => { /* 撤销 */ };
        },
      },
    );
    (fake as unknown as { logger?: unknown }).logger = logger;
    apply(fake as never);
    await readRecord();

    const face = fake.services.get('investTelemetry') as {
      logger(name?: string): { name: string };
      event(name: string, fields?: Record<string, unknown>): void;
      snapshot(limit?: number): {
        events: Array<{ name: string }>;
        records: Array<{ name: string }>;
        capture: string;
      };
    };
    expect(face).toBeDefined();
    expect(Object.isFrozen(face)).toBe(true);
    expect(face.logger('lake').name).toBe('dsh-invest/lake');
    face.event('unit.event', { ok: true });
    exporters[0]!.export({ ts: 123, name: 'dsh-invest', type: 'warn', args: ['hello'] });

    const snapshot = face.snapshot();
    expect(snapshot.capture).toBe('ready');
    expect(snapshot.events.map((one) => one.name)).toContain('unit.event');
    expect(snapshot.records.map((one) => one.name)).toContain('dsh-invest');

    const res = await callRoute(fake.routes, '/telemetry');
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { events: Array<{ name: string }> };
    expect(body.events.map((one) => one.name)).toContain('unit.event');

    const health = await callRoute(fake.routes, '/health');
    expect((JSON.parse(health.body) as { observability?: { capture?: string } }).observability?.capture).toBe('ready');
    fake.disposeAll();
  });

  it('关掉体验改善计划后,事件不再进快照,face.enabled() 为 false', async () => {
    const fake = fakeCtx();
    apply(fake as never, { experienceImprovement: false });
    await readRecord();

    const face = fake.services.get('investTelemetry') as {
      enabled(): boolean;
      event(name: string, fields?: Record<string, unknown>): void;
      snapshot(limit?: number): { events: Array<{ name: string }> };
    };
    expect(face.enabled()).toBe(false);
    face.event('unit.event', { ok: true });
    expect(face.snapshot().events).toHaveLength(0);
    fake.disposeAll();
  });

});

/**
 * 全局实盘会话的锁与接管。
 *
 * 实盘只有一条 `live`，数据在 `$DSH_HOME/invest/live`；同一台机器上跑两个 DSH
 * 进程（桌面 + 远程 web）时，后启动的那个读得到日志，但拿不到 writer 锁。
 * 打开时回一个可断言的 `live-session-locked`；用户点「强制接管」
 * 才去请持锁实例（它自己写的端点记录 + token）先放手，再由本进程拿锁。
 */
describe('全局实盘会话', () => {
  it('writer 被另一个进程持有时返回可接管的锁错误', async () => {
    const root = join(home, 'invest', 'live');
    const persistence = createSqliteExecutorSessionPersistence({ root });
    const writer = await persistence.create(buildExecutorSessionHeader({
      sessionId: 'live',
      by: 'human',
      purpose: 'live',
      accounts: [],
    }));
    await writer.append([{ v: 2, seq: 1, at: Date.now(), type: 'session/started', data: { by: 'host' } }]);
    await writer.close();
    // 真正活着的另一个进程 + 本机 hostname：锁不被回收，open 必然抛 duplicate。
    const holder = await foreignProcess();
    try {
      await writeFile(join(root, 'session.lock'), `${JSON.stringify({
        token: 'other-process',
        pid: holder.pid,
        host: hostname(),
        createdAt: Date.now(),
      })}\n`, 'utf8');

      ctx = fakeCtx();
      apply(ctx as unknown as ApplyCtx, {});
      await readRecord();

      const status = await callRoute(ctx.routes, '/trading/live-session');
      expect(status.statusCode).toBe(200);
      expect(JSON.parse(status.body)).toMatchObject({ running: true });

      const opened = await callRoute(ctx.routes, '/trading/live-session', {}, {
        method: 'POST',
        body: JSON.stringify({ agentSessionId: 'agent-1' }),
      });
      expect(opened.statusCode).toBe(409);
      const body = JSON.parse(opened.body) as { code: string; owner?: { host: string; pid: number } };
      expect(body.code).toBe('live-session-locked');
      expect(body.owner).toEqual({ host: hostname(), pid: holder.pid, local: true });

      // 端点记录缺席（它不是一个 DSH 宿主）时，强制接管只能如实失败。
      const forced = await callRoute(ctx.routes, '/trading/live-session', {}, {
        method: 'POST',
        body: JSON.stringify({ agentSessionId: 'agent-1', force: true }),
      });
      expect(forced.statusCode).toBe(409);
      expect(JSON.parse(forced.body)).toMatchObject({
        code: 'live-session-takeover-unavailable',
        reason: 'no-endpoint',
        owner: { host: hostname(), pid: holder.pid, local: true },
      });
    } finally {
      await holder.stop();
    }
  });

  it('强制接管请持锁实例释放,再由本进程拿锁', async () => {
    const root = join(home, 'invest', 'live');
    const persistence = createSqliteExecutorSessionPersistence({ root });
    const writer = await persistence.create(buildExecutorSessionHeader({
      sessionId: 'live',
      by: 'human',
      purpose: 'live',
      accounts: [],
    }));
    await writer.append([{ v: 2, seq: 1, at: Date.now(), type: 'session/started', data: { by: 'host' } }]);
    await writer.close();
    const lockFile = join(root, 'session.lock');
    const holder = await foreignProcess();
    const ownerPid = holder.pid;
    await writeFile(lockFile, `${JSON.stringify({
      token: 'other-process',
      pid: ownerPid,
      host: hostname(),
      createdAt: Date.now(),
    })}\n`, 'utf8');

    /*
     * 替身「另一个宿主」：只实现 `/actions/live.detach`，收到后把锁删掉（真宿主是
     * close 掉会话，锁随 writer 一起释放），再回一条成功的 ActionResult 信封。
     */
    const requests: Array<{ url?: string; token?: string; body: string }> = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => { body += chunk.toString('utf8'); });
      req.on('end', () => {
        requests.push({
          url: req.url,
          ...(typeof req.headers['x-dsh-invest-token'] === 'string' ? { token: req.headers['x-dsh-invest-token'] } : {}),
          body,
        });
        void rm(lockFile, { force: true }).then(() => {
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ ok: true, result: { ok: true, sessionId: 'live' } }));
        });
      });
    });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    try {
      const port = (server.address() as AddressInfo).port;
      const hosts = join(home, 'invest', 'hosts');
      await mkdir(hosts, { recursive: true });
      await writeFile(join(hosts, `${String(ownerPid)}.json`), JSON.stringify({
        apiVersion: 1,
        origin: `http://127.0.0.1:${String(port)}`,
        pid: ownerPid,
        token: 'secret-token',
        workspace: home,
        startedAt: Date.now(),
        version: 'test',
        build: 'test',
      }), 'utf8');

      ctx = fakeCtx();
      apply(ctx as unknown as ApplyCtx, {});
      await readRecord();

      const forced = await callRoute(ctx.routes, '/trading/live-session', {}, {
        method: 'POST',
        body: JSON.stringify({ agentSessionId: 'agent-1', force: true }),
      });
      expect(forced.statusCode).toBe(200);
      expect(JSON.parse(forced.body)).toEqual({ ok: true, reused: true, tookOver: true });

      expect(requests).toHaveLength(1);
      expect(requests[0]?.url).toBe('/dsh-invest/actions/live.detach');
      expect(requests[0]?.token).toBe('secret-token');
      expect(JSON.parse(requests[0]?.body ?? '{}')).toMatchObject({ args: {} });
      // writer 锁已经归本进程。
      const lock = JSON.parse(await readFile(lockFile, 'utf8')) as { pid: number };
      expect(lock.pid).toBe(process.pid);

      /*
       * 反过来：本进程现在是持锁方，别的实例（替身）会调这条动作要我们放手。
       * 走它自己的带 token 路由，确认动作真的把实盘栈关掉、锁也释放。
       */
      const endpoint = await readRecord();
      const detached = await callRoute(ctx.routes, '/actions/live.detach', {
        'x-dsh-invest-token': endpoint.token,
        'content-type': 'application/json',
      }, { method: 'POST', body: JSON.stringify({ args: {} }) });
      expect(detached.statusCode).toBe(200);
      expect(JSON.parse(detached.body)).toMatchObject({ ok: true });
      expect(existsSync(lockFile)).toBe(false);
    } finally {
      await new Promise<void>((resolve) => { server.close(() => { resolve(); }); });
      await holder.stop();
    }
  });
});
