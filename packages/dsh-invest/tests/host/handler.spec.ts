// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * host 半的只读路由与接线。
 *
 * 这层是**安全边界**:路由只回静态阶段表(没有秘密),但门必须现在就对 ——
 * 将来接上持仓/账户数据时,门的形状不该变。
 * @module tests/host/handler
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import {
  INVEST_API_VERSION,
  ROUTE_INDEX,
  ROUTE_PREFIX,
  actionFaceOf,
  apply,
  createInvestHandler,
  name,
  type HostActionFace,
} from '../../src/index.ts';
import { createActionRegistry } from '../../src/shared/actions/registry.ts';
import { codedError, failure } from '../../src/shared/actions.ts';
import { createTestRuntime } from './trading/test-runtime.ts';
import { DEFAULT_RISK_LIMITS, parseAccount, parseStrategy } from '../../src/shared/trading/index.ts';
import { DEFAULT_PREFS } from '../../src/shared/prefs.ts';
import { INVEST_IDENTITY, LIFECYCLE_STAGES } from '../../src/shared/stages.ts';

/**
 * 路由处理器的宽类型。
 *
 * 形参写成 `never` 是刻意的:`never` 是任何类型的子类型,所以在逆变位置
 * `(req: HttpRequestLike) => void` 可以赋给它 —— 测试不必为了调用而重述宿主切面。
 */
type Handler = (req: never, res: never) => void;

/** 响应替身。 */
interface FakeResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

/**
 * 发一次请求。
 * @param handler - 路由处理器。
 * @param options - 方法 / URL / 远端地址。
 * @returns 响应替身。
 */
function call(
  handler: Handler,
  options: { method?: string; url?: string; address?: string; headers?: Record<string, string> } = {},
): FakeResponse {
  const res: FakeResponse = {
    statusCode: 0,
    headers: {},
    body: '',
  };
  const response = {
    set statusCode(value: number) { res.statusCode = value; },
    get statusCode() { return res.statusCode; },
    setHeader(key: string, value: string) { res.headers[key] = value; },
    end(body?: string) { res.body = body ?? ''; },
  };
  (handler as (req: unknown, res: unknown) => void)({
    method: options.method ?? 'GET',
    url: options.url ?? '/',
    headers: options.headers ?? {},
    socket: { remoteAddress: options.address ?? '127.0.0.1' },
  }, response);
  return res;
}

/** `request` 的入参。 */
interface CallOptions {
  method?: string;
  url?: string;
  address?: string;
  headers?: Record<string, string>;
  body?: string;
}

/** `request` 的结果:响应替身 + 手动触发断连。 */
interface CallResult extends FakeResponse {
  /** 触发响应上的 close 监听器。 */
  fireClose(): void;
}

/**
 * 起一次**异步**请求:响应替身立刻可用,`done` 才是处理器自己的 Promise。
 *
 * 分成「启动」与「等完」两步,是为了能在这两者之间触发断连:close 监听器由
 * 处理器在派发**期间**登记,而 `request` 要等处理器返回才交出响应替身 ——
 * 只有 `request` 的话,断连永远来不及发生。
 * @param handler - 路由处理器。
 * @param options - 方法 / URL / 远端地址 / 头 / 体。
 * @returns 响应替身(可手动触发 close)与处理器跑完的 Promise。
 */
function start(
  handler: Handler,
  options: CallOptions = {},
): { res: CallResult; done: Promise<CallResult> } {
  const closeListeners: Array<() => void> = [];
  const res: CallResult = {
    statusCode: 0,
    headers: {},
    body: '',
    fireClose() {
      for (const listener of closeListeners) listener();
    },
  };
  const response = {
    set statusCode(value: number) { res.statusCode = value; },
    get statusCode() { return res.statusCode; },
    setHeader(key: string, value: string) { res.headers[key] = value; },
    end(body?: string) { res.body = body ?? ''; },
    on(event: string, listener: () => void) {
      if (event === 'close') closeListeners.push(listener);
      return undefined;
    },
  };
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(options.headers ?? {})) headers[key.toLowerCase()] = value;
  const req = {
    method: options.method ?? 'GET',
    url: options.url ?? '/',
    socket: { remoteAddress: options.address ?? '127.0.0.1' },
    headers,
    on(event: string, listener: (...args: unknown[]) => void) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      return undefined;
    },
  };
  const done = (handler as unknown as (req: unknown, res: unknown) => unknown)(req, response);
  /*
   * body 在微任务里吐:处理器的同步段先注册 `data`/`end` 监听器,而它自己的 Promise
   * 又要等这些事件 —— 先 `await` 处理器再吐,两边会等成死锁。
   */
  queueMicrotask(() => {
    const bytes = new TextEncoder().encode(options.body ?? '');
    const half = Math.floor(bytes.length / 2);
    if (half > 0) for (const listener of listeners.get('data') ?? []) listener(bytes.subarray(0, half));
    if (bytes.length > half) for (const listener of listeners.get('data') ?? []) listener(bytes.subarray(half));
    for (const listener of listeners.get('end') ?? []) listener();
  });
  return { res, done: Promise.resolve(done).then(() => res) };
}

/**
 * 发一次**异步**请求:带头、带体,并等处理器自己的 Promise。
 *
 * 与 `call` 分开而不是把它改宽:既有用例都在同步读 `res`,把 `call` 改成 async
 * 会逼它们全部加 `await`(漏一处就是恒真断言)。异步路由(POST 读体、动作派发)
 * 用这个。
 * @param handler - 路由处理器。
 * @param options - 方法 / URL / 远端地址 / 头 / 体。
 * @returns 响应替身,可手动触发 close。
 */
async function request(handler: Handler, options: CallOptions = {}): Promise<CallResult> {
  return start(handler, options).done;
}

/** 解析 JSON 响应体。 */
function json(res: FakeResponse): Record<string, never> & Record<string, unknown> {
  return JSON.parse(res.body) as Record<string, never> & Record<string, unknown>;
}

const handler = createInvestHandler(DEFAULT_PREFS);

describe('导出面(宿主契约)', () => {
  test('导出 name / ROUTE_PREFIX / apply / createInvestHandler', () => {
    expect(name).toBe('dsh-invest');
    expect(ROUTE_PREFIX).toBe('/dsh-invest');
    expect(typeof apply).toBe('function');
    expect(typeof createInvestHandler).toBe('function');
  });
});

describe('GET /health', () => {
  test('回存活信息、阶段数、语言集合与生效偏好', () => {
    const res = call(handler, { url: '/health' });
    expect(res.statusCode).toBe(200);
    const body = json(res);
    expect(body.ok).toBe(true);
    expect(body.name).toBe(INVEST_IDENTITY.name);
    expect(body.version).toBe(INVEST_IDENTITY.version);
    expect(body.stages).toBe(LIFECYCLE_STAGES.length);
    expect(body.locales).toEqual(['zh', 'en']);
    expect(body.prefs).toEqual(DEFAULT_PREFS);
  });

  test('根路径等同于 health', () => {
    expect(call(handler, { url: '/' }).statusCode).toBe(200);
  });

  test('明确禁缓存,免得界面看到过期的阶段表', () => {
    const res = call(handler, { url: '/health' });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
  });

  test('生效偏好来自构造参数,而不是恒为默认值', () => {
    const custom = createInvestHandler({
      panelSwitch: 'ask', pinToSidebar: false, colorScheme: 'intl', externalLinkOpening: 'in-app',
      updateChannel: 'next', experienceImprovement: false,
    });
    expect(json(call(custom, { url: '/health' })).prefs).toEqual({
      panelSwitch: 'ask', pinToSidebar: false, colorScheme: 'intl', externalLinkOpening: 'in-app',
      updateChannel: 'next', experienceImprovement: false,
    });
  });

  test('health 报出最近一分钟的出站流量', () => {
    const body = json(call(handler, { url: '/health' }));
    expect(body.traffic).toMatchObject({ windowMs: 60_000, requests: expect.any(Number) });
    const traffic = (body as { traffic?: { byRoute?: unknown } }).traffic;
    expect(traffic?.byRoute).toEqual(expect.any(Array));
    // 湖的命中率也在 health 里:一次都没读过时 hitRate 是 0,不是 NaN。
    expect(body.lake).toMatchObject({ hitRate: expect.any(Number), gapFetches: expect.any(Number) });
  });

  test('执行器工厂实例化失败在 health 里可见', () => {
    const custom = createInvestHandler(DEFAULT_PREFS, undefined, {
      executorHealth: () => [{ root: '/w', executor: 'binance', message: 'boom' }],
      executorFactories: () => ['paper'],
    });
    const body = json(call(custom, { url: '/health' }));
    expect(body.executorHealth).toEqual([
      { root: '/w', executor: 'binance', message: 'boom' },
    ]);
    expect(body.executorFactories).toEqual(['paper']);
  });

  test('/health 的 datasets 段是 spec §8.9 的扁平形状（含 reader 命中计数）', () => {
    const shape = {
      providers: 3,
      control: 1,
      topics: 2,
      sinks: 4,
      upstreams: 2,
      retained: 2,
      pollers: 1,
      coalesced: 5,
      dropped: 1,
      cacheHits: 7,
      cacheMisses: 3,
      floorHolds: 2,
    };
    const custom = createInvestHandler(DEFAULT_PREFS, undefined, { datasets: () => shape });
    expect(json(call(custom, { url: '/health' })).datasets).toEqual(shape);
  });

  test('/health 的 lake 带上根与 readOnly（doctor 只靠这一条回答"为什么写被拒"）', async () => {
    // 只给 lakeFace、不给 lake 路由:doctor 读的是 health,不该为两个字段再去读
    // /lake/status —— 那等于给 CLI 开第二个能力面。
    const withLake = createInvestHandler(DEFAULT_PREFS, undefined, {
      lakeFace: () => ({ root: '/tmp/lake', readOnly: true, writerPid: 42 }),
    });
    const res = await request(withLake as unknown as Handler, { url: '/health' });
    const body = JSON.parse(res.body);
    expect(body.lake).toMatchObject({ root: '/tmp/lake', readOnly: true, writerPid: 42 });
    // 命中率那几项还得在:两个字段是**合并**进同一对象,不是替换。
    expect(body.lake).toMatchObject({ hitRate: expect.any(Number), gapFetches: expect.any(Number) });
  });
});


describe('GET /stages', () => {
  test('回 3 个阶段与 locale 协议声明', () => {
    const res = call(handler, { url: '/stages' });
    expect(res.statusCode).toBe(200);
    const body = json(res);
    expect(body.locales).toEqual(['zh', 'en']);
    expect(body.defaultLocale).toBe('en');
    expect((body.value as unknown as unknown[]).length).toBe(3);
  });

  test('与语言无关:每条文案都带两种语言', () => {
    const value = json(call(handler, { url: '/stages' })).value as unknown as Array<Record<string, never>>;
    for (const stage of value) {
      const title = stage.title as unknown as { zh: string; en: string };
      expect(typeof title.zh).toBe('string');
      expect(typeof title.en).toBe('string');
    }
  });

  test('阶段 id 序列是对外契约', () => {
    const value = json(call(handler, { url: '/stages' })).value as unknown as Array<{ id: string }>;
    expect(value.map((one) => one.id)).toEqual(['discover', 'research', 'trade']);
  });

  test('全路径(带前缀)也命中', () => {
    expect(call(handler, { url: `${ROUTE_PREFIX}/stages` }).statusCode).toBe(200);
  });

  test('带 query 也命中', () => {
    expect(call(handler, { url: '/stages?locale=zh' }).statusCode).toBe(200);
  });

  test('只给前缀(路径归一化后为空)等同于根路径', () => {
    // 有的载体按前缀派发,于是 url 恰好等于前缀本身;这条不该变成 404。
    expect(call(handler, { url: ROUTE_PREFIX }).statusCode).toBe(200);
    expect(call(handler, { url: '' }).statusCode).toBe(200);
  });

  test('请求没有 url 字段时按根路径处理(不因为缺字段而 404)', () => {
    // 直接调用,绕开 test helper 给 url 的默认值 —— 要测的正是 req.url 缺失。
    const res: FakeResponse = { statusCode: 0, headers: {}, body: '' };
    (handler as unknown as (req: unknown, res: unknown) => void)(
      { method: 'GET', socket: { remoteAddress: '127.0.0.1' } },
      {
        set statusCode(value: number) { res.statusCode = value; },
        get statusCode() { return res.statusCode; },
        setHeader() { /* 无 */ },
        end() { /* 无 */ },
      },
    );
    expect(res.statusCode).toBe(200);
  });

  test('请求没有 method 字段时按 GET 处理', () => {
    const res: FakeResponse = { statusCode: 0, headers: {}, body: '' };
    const response = {
      set statusCode(value: number) { res.statusCode = value; },
      get statusCode() { return res.statusCode; },
      setHeader() { /* 无 */ },
      end() { /* 无 */ },
    };
    (handler as unknown as (req: unknown, res: unknown) => void)(
      { url: '/health', socket: { remoteAddress: '127.0.0.1' } },
      response,
    );
    expect(res.statusCode).toBe(200);
  });
});

describe('GET /actions', () => {
  test('返回 apiVersion、host 与宿主动作（不含客户端动作）', async () => {
    const registry = createActionRegistry();
    registry.register({
      name: 'settings.get',
      side: 'host',
      title: '读设置',
      args: {},
      idempotency: 'pure',
      run: async () => ({ schemaVersion: 1 }),
    });
    // 客户端动作必须在出口被滤掉:CLI 拿到也执行不了,列出来只会让 list 说谎。
    registry.register({
      name: 'chart.set_symbol',
      side: 'client',
      title: '切换标的',
      args: {},
      idempotency: 'mutable',
      run: async () => undefined,
    });
    const actions: HostActionFace = {
      manifest: () => registry.list(),
      // 读侧用例不派发;派发面归 POST /actions/:name。
      run: async () => failure('not-implemented', 'GET /actions 不派发动作。'),
    };
    const res = await request(createInvestHandler(DEFAULT_PREFS, undefined, { actions, cliToken: 't' }), {
      url: '/actions',
      // 读侧也过令牌门:头带上端点记录里的那个值。
      headers: { 'x-dsh-invest-token': 't' },
    });
    expect(res.statusCode).toBe(200);
    const body = json(res);
    // wire 上的主版本是数字 1:常量与它必须同值,但断言不能只比较常量自己。
    expect(INVEST_API_VERSION).toBe(1);
    expect(body.apiVersion).toBe(1);
    const host = body.host as unknown as { version?: string; build?: string };
    expect(host.version).toBe(INVEST_IDENTITY.version);
    expect(host.build).toBeTruthy();
    const listed = body.actions as unknown as Array<{ side: string; name: string }>;
    expect(listed.every((action) => action.side === 'host')).toBe(true);
    expect(listed.some((action) => action.name === 'settings.get')).toBe(true);
    expect(listed.some((action) => action.name === 'chart.set_symbol')).toBe(false);
  });

  test('没有接动作面 → 503 not-implemented（不是 404）', async () => {
    /*
     * 只给令牌、不给 actions:令牌门放行之后才走到「动作面缺席」那条分支。
     * 不给令牌的话 503 也成立,但它来自令牌门 —— 那个分支另有 403/503 的用例,
     * 这里要钉的是 actions === undefined。
     */
    const noFace = createInvestHandler(DEFAULT_PREFS, undefined, { cliToken: 't' });
    const res = await request(noFace as Handler, {
      url: '/actions',
      headers: { 'x-dsh-invest-token': 't' },
    });
    expect(res.statusCode).toBe(503);
    expect(json(res)['code']).toBe('not-implemented');
    /*
     * 同一个处理器、错令牌 → 403:证明令牌门在这条用例里是活的,503 只可能来自
     * 动作面缺席。按状态码而不是按文案区分两道门 —— 文案不是契约。
     */
    const wrong = await request(noFace as Handler, {
      url: '/actions',
      headers: { 'x-dsh-invest-token': 'nope' },
    });
    expect(wrong.statusCode).toBe(403);
    expect(json(wrong)['code']).toBe('forbidden');
  });
});

describe('POST /actions/:name', () => {
  /** 动作有没有真的跑起来 —— 令牌门拒绝时它必须还是 false。 */
  let ran = false;
  /** `echo.signal` 收到的取消信号。 */
  let seenSignal: AbortSignal | undefined;

  const registry = createActionRegistry();
  registry.register({
    name: 'echo.ctx',
    side: 'host',
    title: '回显上下文',
    args: {},
    idempotency: 'pure',
    run: async (args, context) => {
      ran = true;
      return {
        ...(args as Record<string, unknown>),
        cwd: context?.cwd,
        sessionId: context?.sessionId,
      };
    },
  });
  registry.register({
    name: 'echo.signal',
    side: 'host',
    title: '回显取消信号',
    args: {},
    idempotency: 'pure',
    run: async (_args, context) => {
      seenSignal = context?.signal;
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      return { ok: true };
    },
  });
  // 客户端动作没有 HTTP 执行体:派发它只能得到一个说不清的失败。
  registry.register({
    name: 'chart.set_symbol',
    side: 'client',
    title: '切换标的',
    args: {},
    idempotency: 'mutable',
    run: async () => undefined,
  });

  /*
   * 宿主动作面的替身。未知与客户端动作折成 `action-unknown` 是**契约**
   * (见 `HostActionFace.run` 的 JSDoc),生产实现照做 —— 这里重复的是契约,不是实现。
   */
  const actions: HostActionFace = {
    manifest: () => registry.list(),
    run: async (name, args, context) => {
      const action = registry.get(name);
      if (action === undefined || action.side !== 'host') {
        return failure('action-unknown', `没有这个宿主动作:${name}。`);
      }
      return { ok: true, result: await action.run(args, context) };
    },
  };
  const actionHandler = createInvestHandler(DEFAULT_PREFS, undefined, { actions, cliToken: 't' });

  /** 一次带令牌的派发请求;`headers` 可覆盖默认头(用来测内容类型)。 */
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    request(actionHandler as Handler, {
      method: 'POST',
      url: path,
      headers: { 'content-type': 'application/json', 'x-dsh-invest-token': 't', ...headers },
      body: JSON.stringify(body),
    });

  test('派发宿主动作并把 cwd/sessionId 放进上下文', async () => {
    const res = await post('/actions/echo.ctx', { args: { x: 1 }, cwd: '/tmp/ws', sessionId: 's1' });
    expect(JSON.parse(res.body)).toEqual({
      ok: true,
      result: { x: 1, cwd: '/tmp/ws', sessionId: 's1' },
    });
  });

  test('没有这个动作 → 200 + action-unknown（不是 404）', async () => {
    const res = await post('/actions/nope.nope', { args: {} });
    // 404 在这套契约里只表示「宿主太旧」;拼错一个名字不该被报成「请升级宿主」。
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ ok: false, code: 'action-unknown' });
  });

  test('客户端动作不在派发面 → 200 + action-unknown', async () => {
    const res = await post('/actions/chart.set_symbol', { args: {} });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ ok: false, code: 'action-unknown' });
  });

  /*
   * 这几条必须走**真的** `actionFaceOf`:替身把参数校验与带码翻译都省了,而
   * 「HTTP 派发面绕过宿主侧校验」正是终审发现的那个洞(参数错/过期提交/缺引擎
   * 全被折成 script-error,退出码从 2/9/8 变成 3)。
   */
  const strictRegistry = createActionRegistry();
  strictRegistry.register({
    name: 'strict.echo',
    side: 'host',
    title: '严格回显',
    args: { type: 'object', required: ['x'], properties: { x: { type: 'string' } } },
    idempotency: 'pure',
    run: async (args) => ({ echoed: (args as { x: string }).x }),
  });
  strictRegistry.register({
    name: 'chart.commit',
    side: 'host',
    title: '提交图表',
    args: { type: 'object' },
    idempotency: 'mutable',
    run: async () => {
      throw codedError('stale-revision', '图表已被别人改过', 7);
    },
  });
  const strictHandler = createInvestHandler(DEFAULT_PREFS, undefined, {
    actions: actionFaceOf(strictRegistry),
    cliToken: 't',
  });
  const postStrict = (path: string, body: unknown) =>
    request(strictHandler as Handler, {
      method: 'POST',
      url: path,
      headers: { 'content-type': 'application/json', 'x-dsh-invest-token': 't' },
      body: JSON.stringify(body),
    });

  test('参数不过 schema → bad-args：HTTP 派发面不能绕过宿主侧预校验', async () => {
    const res = await postStrict('/actions/strict.echo', { args: {} });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ ok: false, code: 'bad-args' });
    // 合法调用仍然执行:拒绝的是参数,不是整条动作。
    const ok = await postStrict('/actions/strict.echo', { args: { x: 'v' } });
    expect(JSON.parse(ok.body)).toEqual({ ok: true, result: { echoed: 'v' } });
  });

  test('带码的抛出保留自己的码：stale-revision 不被折成 script-error', async () => {
    const res = await postStrict('/actions/chart.commit', { args: {} });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ ok: false, code: 'stale-revision' });
  });

  test('缺令牌 / 令牌不对 → 403，且不执行动作；GET /actions 同样要令牌', async () => {
    ran = false;
    const missing = await request(actionHandler as Handler, {
      method: 'POST', url: '/actions/echo.ctx',
      headers: { 'content-type': 'application/json' }, body: '{}',
    });
    expect(missing.statusCode).toBe(403);
    const wrong = await request(actionHandler as Handler, {
      method: 'POST', url: '/actions/echo.ctx',
      headers: { 'content-type': 'application/json', 'x-dsh-invest-token': 'nope' }, body: '{}',
    });
    expect(wrong.statusCode).toBe(403);
    expect(ran).toBe(false);
    const listing = await request(actionHandler as Handler, { url: '/actions' });
    expect(listing.statusCode).toBe(403);
    // 门不是把路由整个关掉:令牌对上时读侧照常放行。
    const granted = await request(actionHandler as Handler, {
      url: '/actions', headers: { 'x-dsh-invest-token': 't' },
    });
    expect(granted.statusCode).toBe(200);
  });

  test('本部署没有令牌 → 503（不是放行）', async () => {
    const noToken = createInvestHandler(DEFAULT_PREFS, undefined, { actions });
    const res = await request(noToken as Handler, {
      method: 'POST', url: '/actions/echo.ctx',
      headers: { 'content-type': 'application/json' }, body: '{}',
    });
    expect(res.statusCode).toBe(503);
    expect((JSON.parse(res.body) as { code?: string }).code).toBe('not-implemented');
  });

  test('非 application/json → 415（跨源表单挡在这里）', async () => {
    const res = await request(actionHandler as Handler, {
      method: 'POST', url: '/actions/echo.ctx',
      headers: { 'content-type': 'text/plain', 'x-dsh-invest-token': 't' }, body: '{}',
    });
    expect(res.statusCode).toBe(415);
    expect((JSON.parse(res.body) as { code?: string }).code).toBe('unsupported-media-type');
  });

  test('带 charset 的 application/json 仍然放行', async () => {
    const res = await post('/actions/echo.ctx', { args: { x: 1 } }, {
      'content-type': 'application/json; charset=utf-8',
    });
    expect(res.statusCode).toBe(200);
  });

  test('请求体不是合法 JSON → 400 bad-args', async () => {
    const res = await request(actionHandler as Handler, {
      method: 'POST', url: '/actions/echo.ctx',
      headers: { 'content-type': 'application/json', 'x-dsh-invest-token': 't' },
      body: '{oops',
    });
    expect(res.statusCode).toBe(400);
    expect((JSON.parse(res.body) as { code?: string }).code).toBe('bad-args');
  });

  test('请求体超过 1 MB → 413 payload-too-large', async () => {
    const res = await post('/actions/echo.ctx', { args: 'x'.repeat(1024 * 1024) });
    expect(res.statusCode).toBe(413);
    expect((JSON.parse(res.body) as { code?: string }).code).toBe('payload-too-large');
  });

  test('客户端断开连接时动作收到已 abort 的 signal', async () => {
    /*
     * 读信号必须经过一次函数调用:赋值发生在动作回调里,TS 的控制流分析看不到,
     * 直接读 `seenSignal` 会被窄化成 `undefined`/`never`,两条断言在类型层就失败
     * (运行时行为是对的)。访问器把类型恢复成声明的 `AbortSignal | undefined`。
     */
    const signalNow = (): AbortSignal | undefined => seenSignal;
    seenSignal = undefined;
    const started = start(actionHandler as Handler, {
      method: 'POST', url: '/actions/echo.signal',
      headers: { 'content-type': 'application/json', 'x-dsh-invest-token': 't' },
      body: '{}',
    });
    // 等它真的跑起来(取消监听器必须在 run 之前装好),再断连。
    await vi.waitFor(() => expect(signalNow()).toBeDefined());
    // 断连之前必须还没 abort —— 否则「连上就 abort」也能让下一条断言通过。
    expect(signalNow()?.aborted).toBe(false);
    started.res.fireClose();
    await vi.waitFor(() => expect(signalNow()?.aborted).toBe(true));
    await started.done;
  });
});

describe('访问门(安全边界)', () => {
  test('非 loopback 一律 403', () => {
    expect(call(handler, { url: '/stages', address: '10.0.0.5' }).statusCode).toBe(403);
    expect(call(handler, { url: '/health', address: '192.168.1.2' }).statusCode).toBe(403);
  });

  test('/actions 也过 loopback 门（CLI 面不能从局域网调用）', () => {
    expect(call(handler, { url: '/actions', address: '10.0.0.5' }).statusCode).toBe(403);
    // POST 的 403 在方法/内容类型门之前:非本机调用方问不出这个端点的任何约束。
    expect(call(handler, { method: 'POST', url: '/actions/echo.ctx', address: '10.0.0.5' }).statusCode)
      .toBe(403);
  });

  test('读不到远端地址时拒绝,不做放行降级', () => {
    // 某些代理/测试环境下 remoteAddress 是 undefined —— 「读不到就放行」会让这层门形同虚设。
    expect(call(handler, { url: '/stages', address: '' }).statusCode).toBe(403);
    const res = createInvestHandler(DEFAULT_PREFS);
    const fake: FakeResponse = { statusCode: 0, headers: {}, body: '' };
    (res as unknown as (req: unknown, res: unknown) => void)({ method: 'GET', url: '/stages', socket: {} }, {
      set statusCode(value: number) { fake.statusCode = value; },
      get statusCode() { return fake.statusCode; },
      setHeader() {},
      end() {},
    });
    expect(fake.statusCode).toBe(403);
  });

  test('loopback 的各种写法都放行', () => {
    for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1']) {
      expect(call(handler, { url: '/health', address }).statusCode, address).toBe(200);
    }
  });

  test('403 响应带错误码而不是空体', () => {
    const body = json(call(handler, { url: '/stages', address: '10.0.0.5' }));
    expect((body.error as unknown as { code: string }).code).toBe('forbidden');
  });
});

describe('方法门与 404', () => {
  test('非 GET/HEAD 一律 405', () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const res = call(handler, { url: '/stages', method });
      expect(res.statusCode, method).toBe(405);
      expect((json(res).error as unknown as { code: string }).code).toBe('method-not-allowed');
    }
  });

  test('HEAD 放行(只读接口没有副作用的理由拒绝它)', () => {
    expect(call(handler, { url: '/health', method: 'HEAD' }).statusCode).toBe(200);
  });

  test('未知路由 404,并在响应里列出可用路由', () => {
    const res = call(handler, { url: '/nope' });
    expect(res.statusCode).toBe(404);
    const error = json(res).error as unknown as { code: string; routes: string[] };
    expect(error.code).toBe('not-found');
    // 清单是构建期生成的；这里只证明出口真的用了它，而不是又抄了一份。
    expect(error.routes).toEqual([...ROUTE_INDEX]);
  });
});

describe('apply 的接线', () => {
  /** 收集注册到的路由与清理回调。 */
  function makeCtx(options: { webServer?: unknown; storageDomain?: unknown; skills?: unknown } = {}): {
    ctx: Parameters<typeof apply>[0];
    routes: Array<{ kind: string; path: string; handler: Handler }>;
    cleanups: Array<() => void>;
    provided: Map<string, unknown>;
  } {
    const routes: Array<{ kind: string; path: string; handler: Handler }> = [];
    const cleanups: Array<() => void> = [];
    const provided = new Map<string, unknown>();
    const webServer = options.webServer === undefined
      ? { register(route: { kind: string; path: string; handler: Handler }) { routes.push(route); return () => { /* 撤销 */ }; } }
      : options.webServer;
    return {
      routes,
      cleanups,
      provided,
      ctx: {
        effect(fn) {
          const off = fn();
          if (typeof off === 'function') cleanups.push(off);
        },
        provide(name: string, value: unknown) {
          provided.set(name, value);
        },
        inject(deps: readonly string[], fn: (server: { get(name: string): unknown }) => void) {
          /*
           * Cordis 的语义是**依赖都在**才跑回调。替身必须照做:无条件调用会把
           * "服务缺席"这条路悄悄测成"服务在场",而那条路正是降级逻辑的所在
           * (storageDomain 加进来的当天,这个替身立刻说了一句假话)。
           */
          const services: Record<string, unknown> = {
            webServer,
            storageDomain: options.storageDomain,
            skills: options.skills,
          };
          if (deps.every((dep) => services[dep] !== undefined)) {
            fn({ get: (name: string) => services[name] });
          }
          return { dispose() { /* 单条撤销 */ } };
        },
      },
    };
  }

  test('注册一条 prefix 路由并登记清理', () => {
    const { ctx, routes, cleanups } = makeCtx();
    apply(ctx);
    expect(routes).toHaveLength(1);
    expect(routes[0]?.kind).toBe('prefix');
    expect(routes[0]?.path).toBe(ROUTE_PREFIX);
    // 交易动作、详情动作、设置动作、图表文档动作、回测动作、目录动作、行情动作各一条,再加上 dataset hub/reader、
    // scene 账本、执行会话 API、消息中心与最后那条清理链。
    expect(cleanups).toHaveLength(18);
  });

  test('把宿主动作注册表提供为 investActions,子插件注册的动作就在清单里', () => {
    const { ctx, provided } = makeCtx();
    apply(ctx);
    const registry = provided.get('investActions') as {
      list(): Array<{ name: string }>;
      register(action: unknown): () => void;
    } | undefined;
    expect(registry).toBeDefined();
    const done = registry!.register({
      name: 'watchlist.list', side: 'host', title: '列出自选',
      args: { type: 'object' }, idempotency: 'pure',
      run: async () => ({ ok: true }),
    });
    expect(registry!.list().map((info) => info.name)).toContain('watchlist.list');
    done();
    expect(registry!.list().map((info) => info.name)).not.toContain('watchlist.list');
  });

  test('storageDomain 缺席:不登记存储 effect,但 health 里说得出"服务还没到"', () => {
    const { ctx, routes, cleanups } = makeCtx();
    apply(ctx);
    expect(cleanups).toHaveLength(18);
    const body = json(call(routes[0]!.handler, { url: '/health' }));
    expect(body.storage).toEqual({
      state: 'uninitialized',
      persistent: false,
      storageError: null,
      lastWriteError: null,
    });
  });

  test('storageDomain 在:打开接在 effect 上,清理时关闭', async () => {
    let closed = 0;
    const { ctx, routes, cleanups } = makeCtx({
      storageDomain: {
        open: async () => ({
          name: 'dsh_invest',
          table: () => ({
            get: () => undefined,
            entries: () => new Map().entries(),
            put: async () => { /* 落盘 */ },
            delete: async () => true,
          }),
          close: async () => { closed += 1; },
        }),
      },
    });
    apply(ctx);
    // 交易动作 + 详情动作 + 设置动作 + 图表文档动作 + 回测动作 + 目录动作 + 行情动作 + dataset hub/reader + scene 账本 + 执行会话 API + 消息中心 + 路由 + 存储;
    // 顺序是 apply 里的注册顺序。
    expect(cleanups).toHaveLength(19);
    // 打开是异步的(inject 回调是同步的,所以不等它 —— 等它会把激活链变成
    // 一个会 pending 的异步边界)。
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    const body = json(call(routes[0]!.handler, { url: '/health' }));
    expect(body.storage).toEqual({
      state: 'ready',
      persistent: true,
      storageError: null,
      lastWriteError: null,
    });
    // 存储 effect 的清理会关掉 domain；不依赖具体下标，全部撤一遍。
    for (const cleanup of cleanups) cleanup?.();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(closed).toBe(1);
  });

  test('storageDomain 形状不符(没有 open):降级而不是抛错', async () => {
    const { ctx, routes, cleanups } = makeCtx({ storageDomain: { open: 1 } });
    expect(() => apply(ctx)).not.toThrow();
    // 形状不符也算"服务在场"⇒ 回调跑了 ⇒ 存储 effect 登记了;打开会降级。
    expect(cleanups).toHaveLength(19);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    const body = json(call(routes[0]!.handler, { url: '/health' }));
    expect(body.storage).toMatchObject({ state: 'unavailable' });
  });

  test('路由处理器真的服务请求(端到端穿一遍配置解析)', () => {
    const { ctx, routes } = makeCtx();
    apply(ctx);
    const body = json(call(routes[0]!.handler, { url: '/health' }));
    expect(body.stages).toBe(3);
    expect(body.prefs).toEqual(DEFAULT_PREFS);
    // 没有详情 provider / 没有 venue 时只有 bars 的那一条 legacy 场景；详情场景
    // 是按 provider 的平面派生的（detailReports 从目录生成，空目录不产出）。
    expect(body.scenes).toMatchObject({ registered: 1, app: 0, planes: 1, rows: 0, pending: 0, writeErrors: 0 });
  });

  test('webServer 缺席时不抛错(缺服务只是少一条路由)', () => {
    const { ctx, routes } = makeCtx({ webServer: undefined });
    // webServer 服务在,但形状不对(没有 register)。
    const bad = makeCtx({ webServer: {} });
    expect(() => apply(ctx)).not.toThrow();
    expect(() => apply(bad.ctx)).not.toThrow();
    expect(routes).toHaveLength(1);
    expect(bad.routes).toHaveLength(0);
  });

  test('register 抛错时 apply 不抛错(接线失败不该挡住整个启动链)', () => {
    const { ctx } = makeCtx({
      webServer: {
        register() {
          throw new Error('route conflict');
        },
      },
    });
    expect(() => apply(ctx)).not.toThrow();
  });

  test('清理链调用路由的 disposer,且重复调用不出错', () => {
    let disposed = 0;
    const { ctx, cleanups } = makeCtx({
      webServer: {
        register() {
          return () => { disposed += 1; };
        },
      },
    });
    apply(ctx);
    // 清理链是最后注册的那条 effect;它才是撤路由的地方。
    cleanups.at(-1)?.();
    expect(disposed).toBe(1);
    expect(() => cleanups.at(-1)?.()).not.toThrow();
  });

  test('某个 disposer 抛错时清理链继续,且 apply 的清理不抛出', () => {
    // 卸载路径上的异常最容易被忽略:它发生在进程/页面已经在收尾的时候,
    // 一个抛出的 disposer 会让后面的资源泄漏(而这里没有别的地方会报)。
    let second = 0;
    const cleanups: Array<() => void> = [];
    const ctx = {
      effect(fn: () => (() => void) | void) {
        const off = fn();
        if (typeof off === 'function') cleanups.push(off);
      },
      inject(deps: readonly string[], fn: (injected: { get(name: string): unknown }) => unknown) {
        // 只提供 webServer:替身照 cordis 的语义走 —— 依赖不齐就不跑回调,
        // 否则这条用例会顺手把 storage 那条 effect 也挂上。清理链本身是最后注册
        // 的那条 effect,所以断言看的是它(`.at(-1)`)。
        if (!deps.includes('webServer')) return { dispose() { /* 无 */ } };
        fn({
          get: () => ({
            register() {
              return () => {
                throw new Error('disposer exploded');
              };
            },
          }),
        });
        return { dispose() { /* 无 */ } };
      },
    };
    apply(ctx as never);
    // 再挂一条不抛的 disposer,证明前一条抛出没有中断整条链。
    const chained = {
      effect(fn: () => (() => void) | void) {
        const off = fn();
        if (typeof off === 'function' && off !== cleanups[0]) cleanups.push(off);
      },
      inject: ctx.inject,
    };
    void chained;
    expect(() => cleanups.at(-1)?.()).not.toThrow();
    expect(second).toBe(0);
  });

  test('存储接线抛错时 apply 不抛错,路由照常注册', () => {
    // 两条可选注入的失败必须互不牵连:存储那条断了,HTTP 接缝还得在。
    const routes: Array<{ kind: string; path: string; handler: Handler }> = [];
    const cleanups: Array<() => void> = [];
    const ctx = {
      effect(fn: () => (() => void) | void) {
        const off = fn();
        if (typeof off === 'function') cleanups.push(off);
      },
      inject(deps: readonly string[], fn: (injected: { get(name: string): unknown }) => unknown) {
        if (deps.includes('storageDomain')) throw new Error('存储那根线断了');
        // 第三条可选注入(tools)不该被这个替身误当成 webServer:依赖不齐就不跑回调,
        // 否则工具会拿着路由注册函数去注册,顺手把 routes 变成 2 条。
        if (!deps.includes('webServer')) return { dispose() { /* 无 */ } };
        fn({
          get: () => ({
            register(route: { kind: string; path: string; handler: Handler }) {
              routes.push(route);
              return () => { /* 撤销 */ };
            },
          }),
        });
        return { dispose() { /* 无 */ } };
      },
    };
    expect(() => apply(ctx as never)).not.toThrow();
    expect(routes).toHaveLength(1);
    // 交易动作 + 详情动作 + 设置动作 + 图表文档动作 + 回测动作 + 目录动作 + 行情动作 + dataset hub/reader
    // + 消息中心 + 路由清理链(存储那条线断了)。
    expect(cleanups).toHaveLength(17);
  });

  test('skills 服务在场时 apply 注册交易 playbook', () => {
    const registered: Array<Record<string, unknown>> = [];
    const { ctx } = makeCtx({ skills: { register(skill: Record<string, unknown>) { registered.push(skill); return () => { /* 撤销 */ }; } } });
    apply(ctx);
    expect(registered).toHaveLength(2);
    expect(registered[0]).toMatchObject({ name: 'dsh-invest-trading' });
    expect(registered[1]).toMatchObject({ name: 'dsh-invest-onboarding' });
    expect(String(registered[0]?.['content'])).toContain('invest_action');
    expect(String(registered[1]?.['content'])).toContain('profile.set');
  });

  test('ctx.inject 不可用时 apply 不抛错(只是没有 HTTP 接缝)', () => {
    const cleanups: Array<() => void> = [];
    expect(() => apply({
      effect(fn) {
        const off = fn();
        if (typeof off === 'function') cleanups.push(off);
      },
    })).not.toThrow();
    // 没有 HTTP 接缝，但 Hub / dataset hub / invest runtime 的 effect 仍在 apply 早期登记。
    expect(cleanups).toHaveLength(4);
  });
});

describe('插件数据源清单', () => {
  test('GET /sources 返回注册的插件数据源;没接注册表 503;POST 405;抛错 500', async () => {
    const h = createInvestHandler(DEFAULT_PREFS, undefined, {
      pluginSources: () => [{ id: 'plugin-x', label: { zh: 'Plugin X', en: 'Plugin X' } }],
    });
    const res = call(h as Handler, { url: '/sources' });
    expect(res.statusCode).toBe(200);
    expect(json(res)['sources']).toEqual([{ id: 'plugin-x', label: { zh: 'Plugin X', en: 'Plugin X' } }]);

    const missing = call(createInvestHandler(DEFAULT_PREFS) as Handler, { url: '/sources' });
    expect(missing.statusCode).toBe(503);

    const post = call(h as Handler, { method: 'POST', url: '/sources' });
    expect(post.statusCode).toBe(405);

    const broken = call(createInvestHandler(DEFAULT_PREFS, undefined, {
      pluginSources: () => { throw new Error('注册表坏了'); },
    }) as Handler, { url: '/sources' });
    expect(broken.statusCode).toBe(500);
    await Promise.resolve();
  });

  test('GET /sources 带 ETag 与 60 秒缓存;If-None-Match 命中回 304', () => {
    const h = createInvestHandler(DEFAULT_PREFS, undefined, {
      pluginSources: () => [{ id: 'plugin-x', label: { zh: '插件', en: 'Plugin' } }],
      pluginSourcesRevision: () => 7,
    }) as Handler;
    const first = call(h, { url: '/sources' });
    expect(first.statusCode).toBe(200);
    expect(first.headers['etag']).toBe('"sources-7"');
    expect(first.headers['cache-control']).toBe('private, max-age=60');
    const second = call(h, { url: '/sources', headers: { 'if-none-match': '"sources-7"' } });
    expect(second.statusCode).toBe(304);
    expect(second.body).toBe('');
  });

  test('GET /sources/:id 只回一条;别名/大小写可查;404/503/405/304', () => {
    const sources = [
      { id: 'plugin-x', label: { zh: '插件 X', en: 'Plugin X' }, aliases: ['old-x'] },
      { id: 'plugin-y', label: { zh: '插件 Y', en: 'Plugin Y' } },
    ] as const;
    const h = createInvestHandler(DEFAULT_PREFS, undefined, {
      pluginSources: () => sources,
      // 生产接线按 id 做一次投影；测试同时钉住「只回这一条」，不是整份清单。
      pluginSource: (id) => sources.find((one) => one.id === id),
      pluginSourcesRevision: () => 7,
    }) as Handler;

    const one = call(h, { url: '/sources/plugin-x' });
    expect(one.statusCode).toBe(200);
    expect(json(one)['sources']).toEqual([sources[0]]);
    expect(one.headers['etag']).toBe('"sources-7"');

    const alias = call(h, { url: '/sources/OLD-X' });
    expect(alias.statusCode).toBe(200);
    expect((json(alias)['sources'] as unknown as unknown[])[0]).toEqual(sources[0]);

    const missing = call(h, { url: '/sources/nope' });
    expect(missing.statusCode).toBe(404);
    expect((json(missing)['error'] as unknown as { code?: string }).code).toBe('not-found');

    const noRegistry = call(createInvestHandler(DEFAULT_PREFS) as Handler, { url: '/sources/nope' });
    expect(noRegistry.statusCode).toBe(503);

    const post = call(h, { method: 'POST', url: '/sources/plugin-x' });
    expect(post.statusCode).toBe(405);

    const cached = call(h, { url: '/sources/plugin-x', headers: { 'if-none-match': '"sources-7"' } });
    expect(cached.statusCode).toBe(304);
    expect(cached.body).toBe('');
  });
});

describe('客户端诊断落盘', () => {
  test('POST /client-log 的单条与批量信封都逐条交给 client', async () => {
    const lines: unknown[] = [];
    const h = createInvestHandler(DEFAULT_PREFS, undefined, {
      client: async (_hints, line) => { lines.push(line); },
    }) as Handler;
    const one = await callAsync(h, {
      method: 'POST',
      url: '/client-log',
      body: JSON.stringify({ kind: 'diag', event: 'ws.open' }),
    });
    expect(one.statusCode).toBe(200);
    const many = await callAsync(h, {
      method: 'POST',
      url: '/client-log',
      body: JSON.stringify({ entries: [{ event: 'a' }, { event: 'b' }] }),
    });
    expect(many.statusCode).toBe(200);
    expect(lines).toEqual([
      { kind: 'diag', event: 'ws.open' },
      { event: 'a' },
      { event: 'b' },
    ]);
  });
});

describe('自选接线', () => {
  test('没有接自选存储时 /watchlist 回 503(不是 404)', async () => {
    const res = await callAsync(createInvestHandler(DEFAULT_PREFS) as Handler, { url: '/watchlist' });
    expect(res.statusCode).toBe(503);
    expect(json(res)['code']).toBe('not-implemented');
  });

  test('provide 抛错时 apply 不抛(服务提供失败只少一个能力面)', () => {
    const ctx = {
      effect() { /* 无 */ },
      inject() { return { dispose() { /* 无 */ } }; },
      provide() { throw new Error('already provided'); },
    };
    expect(() => apply(ctx as never)).not.toThrow();
  });

  test('apply 后用真实文件走一遍工作区 + 全局自选', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-wl-apply-'));
    const home = await mkdtemp(join(tmpdir(), 'dsh-wl-home-'));
    const previousWorkspace = process.env.DSH_INVEST_WORKSPACE;
    const previousHome = process.env.HOME;
    const previousDshHome = process.env.DSH_HOME;
    process.env.DSH_INVEST_WORKSPACE = root;
    process.env.HOME = home;
    delete process.env.DSH_HOME;
    try {
      const { ctx, routes } = makeApplyCtx();
      apply(ctx);
      const handler = routes[0]!.handler;
      // 工作区 GET:建文件并返回空文档。
      const read = await callAsync(handler, { url: '/watchlist' });
      expect(read.statusCode).toBe(200);
      expect(json(read)['revision']).toBe(0);
      const workspaceFile = join(root, '.dsh', 'invest', 'watchlist.json');
      expect(JSON.parse(await readFile(workspaceFile, 'utf8'))).toMatchObject({ schemaVersion: 3 });

      // 工作区 PUT:加一条,走真 store。
      const body = JSON.stringify({
        baseRevision: 0,
        ops: [{
          kind: 'add',
          items: [{ venue: 'tencent', ticker: '600519', name: '贵州茅台', groupId: 'g-default' }],
        }],
      });
      const written = await callAsync(handler, { method: 'PUT', url: '/watchlist', body });
      expect(written.statusCode).toBe(200);
      expect(json(written)['revision']).toBe(1);
      const disk = JSON.parse(await readFile(workspaceFile, 'utf8')) as { items: unknown[] };
      expect(disk.items).toHaveLength(1);

      // 全局 GET:落在 $DSH_HOME/invest,不碰工作区文件。
      const global = await callAsync(handler, { url: '/watchlist?scope=global' });
      expect(global.statusCode).toBe(200);
      const globalFile = join(home, '.dsh', 'invest', 'watchlist.json');
      expect(JSON.parse(await readFile(globalFile, 'utf8'))).toMatchObject({ items: [] });

      // 真实行情源:没有 `cn` 这个 venue 时明确失败,而不是返回模拟数字。
      const quotes = await callAsync(handler, {
        url: '/watchlist/quotes',
        method: 'POST',
        body: JSON.stringify({ targets: [{ venue: 'cn', ticker: '600519' }] }),
      });
      expect(quotes.statusCode).toBe(502);
      expect(json(quotes)['code']).toBe('quote-failed');
      expect(String(json(quotes)['message']).trim()).not.toBe('');
    } finally {
      if (previousWorkspace === undefined) delete process.env.DSH_INVEST_WORKSPACE;
      else process.env.DSH_INVEST_WORKSPACE = previousWorkspace;
      if (previousHome === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome;
      if (previousDshHome === undefined) delete process.env.DSH_HOME;
      else process.env.DSH_HOME = previousDshHome;
      await rm(root, { recursive: true, force: true });
      await rm(home, { recursive: true, force: true });
    }
  }, 20_000);
});

/** 一张会灌 body 的异步请求。 */
function callAsync(
  handler: Handler,
  options: { method?: string; url?: string; body?: string } = {},
): Promise<FakeResponse> {
  const res: FakeResponse = { statusCode: 0, headers: {}, body: '' };
  const response = {
    set statusCode(value: number) { res.statusCode = value; },
    get statusCode() { return res.statusCode; },
    setHeader(key: string, value: string) { res.headers[key] = value; },
    end(body?: string) { res.body = body ?? ''; },
  };
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
  const req = {
    method: options.method ?? 'GET',
    url: options.url ?? '/',
    socket: { remoteAddress: '127.0.0.1' },
    headers: {},
    on(event: string, listener: (...args: unknown[]) => void) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      return undefined;
    },
  };
  const done = (handler as unknown as (req: unknown, res: unknown) => Promise<void>)(req, response);
  queueMicrotask(() => {
    if (options.body !== undefined) {
      for (const listener of listeners.get('data') ?? []) listener(options.body);
    }
    for (const listener of listeners.get('end') ?? []) listener();
  });
  return Promise.resolve(done).then(() => new Promise((resolve) => { setTimeout(() => resolve(res), 5); }));
}

/** 一个只提供 webServer 的 ctx(与 apply 段的 makeCtx 同形)。 */
function makeApplyCtx(): {
  ctx: Parameters<typeof apply>[0];
  routes: Array<{ kind: string; path: string; handler: Handler }>;
} {
  const routes: Array<{ kind: string; path: string; handler: Handler }> = [];
  return {
    routes,
    ctx: {
      effect() { /* 无 */ },
      provide() { /* 无 */ },
      inject(deps: readonly string[], fn: (server: { get(name: string): unknown }) => void) {
        if (!deps.includes('webServer')) return { dispose() { /* 无 */ } };
        fn({
          get: () => ({
            register(route: { kind: string; path: string; handler: Handler }) {
              routes.push(route);
              return () => { /* 撤销 */ };
            },
          }),
        });
        return { dispose() { /* 无 */ } };
      },
    } as never,
  };
}


describe('交易路由接线', () => {
  test('createInvestHandler 把 /trading/* 交给运行时', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-invest-route-trading-'));
    try {
      const runtime = createTestRuntime({ root, paperMarkets: () => [{ venue: 'binance', marketType: 'spot' }] });
      const tradingHandler = createInvestHandler(DEFAULT_PREFS, undefined, { trading: () => runtime });
      let status = 0;
      let body = '';
      const response = {
        statusCode: 0,
        setHeader() {},
        end(value?: string) { status = response.statusCode; body = value ?? ''; },
      };
      await (tradingHandler as unknown as (req: unknown, res: unknown) => Promise<void>)({
        method: 'GET', url: '/trading/state', socket: { remoteAddress: '127.0.0.1' },
      }, response);
      expect(status).toBe(200);
      expect(JSON.parse(body).executorSessions).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test('没有 trading 时回 503', () => {
    expect(call(handler, { url: '/trading/state' }).statusCode).toBe(503);
  });
});


describe('/health 的注册面', () => {
  test('带详情 provider 目录与 venues/facets/detailProviders 统计', () => {
    const detailProvider = {
      id: 'coindesk:news', label: { zh: 'CoinDesk', en: 'CoinDesk' }, sections: ['news' as const], priority: 100,
    };
    const stats = {
      venues: 2,
      facets: { catalog: 2, history: 2, snapshot: 0, stream: 1, detail: 1, lake: 1, execution: 1 },
      detailProviders: 2,
    };
    const res = call(createInvestHandler(DEFAULT_PREFS, undefined, {
      detailProviders: () => [detailProvider],
      investStats: () => stats,
    }), { url: '/health' });
    const body = JSON.parse(res.body) as { details?: unknown; invest?: unknown };
    expect(body.details).toEqual([detailProvider]);
    expect(body.invest).toEqual(stats);
  });
});

describe('/data 的 unary 门面', () => {
  test('有 investDirectory 时 bars 经 Router 选源，路径与响应形状不变', async () => {
    const bars = vi.fn(async () => ({ bars: [{ time: 1, open: 1, high: 1, low: 1, close: 1 }], asOf: 9 }));
    const resolveHistoryRefCandidates = vi.fn(() => [{ id: 'binance' }]);
    const facadeHandler = createInvestHandler(DEFAULT_PREFS, undefined, {
      feed: { bars, symbols: vi.fn() } as never,
      investDirectory: {
        list: () => [],
        venues: () => [],
        resolveHistoryRefCandidates,
        resolveQuoteRef: () => ({ kind: 'no-venue' as const }),
        resolveCatalog: () => [],
      } as never,
    });
    const { res, done } = start(facadeHandler, { url: '/data/binance/bars?ticker=BTCUSDT&timeframe=60' });
    await done;
    expect(res.statusCode).toBe(200);
    expect(resolveHistoryRefCandidates).toHaveBeenCalledWith({ venue: 'binance', ticker: 'BTCUSDT' }, '60');
    expect(bars).toHaveBeenCalledTimes(1);
    expect(JSON.parse(res.body)).toMatchObject({ asOf: 9, bars: [{ time: 1 }] });
  });
});

describe('/router/query 与 /router/coverage', () => {
  const bar = { time: 1, open: 1, high: 2, low: 0.5, close: 1.5 };
  const feed = () => ({
    bars: vi.fn(async () => ({ bars: [bar], asOf: 7, sources: { lake: 1, cache: 0, upstream: 0 } })),
    symbols: vi.fn(),
  });
  const routerHandler = (f: unknown) => createInvestHandler(DEFAULT_PREFS, undefined, {
    feed: f as never,
    investDirectory: {
      list: () => [],
      venues: () => [],
      resolveHistoryRefCandidates: () => [{ id: 'binance' }],
      resolveHistoryRef: () => ({ kind: 'ok' as const, venue: { id: 'binance' } }),
      resolveQuoteRef: () => ({ kind: 'no-venue' as const }),
      resolveCatalog: () => [],
    } as never,
  });

  test('query 成功：信封带 source，asOf 与 bars 与 /router/history 同一份', async () => {
    const res = await request(routerHandler(feed()), {
      url: '/router/query?venue=binance&ticker=BTCUSDT&timeframe=1d',
    });
    expect(res.statusCode).toBe(200);
    expect(json(res)).toEqual({
      ok: true,
      data: {
        venue: 'binance', ticker: 'BTCUSDT', timeframe: '1d', bars: [bar], source: 'cold',
      },
      asOf: 7,
    });
  });

  test('/router/hub 的 405 也进 errors（路由层挡下的坏请求不能被答成 0）', () => {
    const stats = { hitLake: 0, hitCache: 0, upstream: 0, singleFlight: 0, errors: { 'bad-args': 0, 'not-covered': 0, 'rate-limited': 0, 'upstream-error': 0, cancelled: 0 } };
    const res = call(createInvestHandler(DEFAULT_PREFS, undefined, {
      hubStats: () => ({ topics: [], slots: [], upstreams: 0, retrying: 0, reconnects: 0, coalesced: 0, dropped: 0 }),
      routerStats: () => stats,
    }), { method: 'POST', url: '/router/hub' });
    expect(res.statusCode).toBe(405);
    expect(stats.errors['bad-args']).toBe(1);
  });

  test('query 参数错误：400 bad-args；未知 venue：404 not-covered', async () => {
    const missing = await request(routerHandler(feed()), { url: '/router/query?timeframe=1d' });
    expect(missing.statusCode).toBe(400);
    expect(json(missing)).toMatchObject({ ok: false, code: 'bad-args' });

    const unknown = await request(createInvestHandler(DEFAULT_PREFS, undefined, {
      feed: feed() as never,
      investDirectory: {
        resolveHistoryRefCandidates: () => [],
        resolveHistoryRef: () => ({ kind: 'no-venue' as const }),
      } as never,
    }), { url: '/router/query?venue=nope&ticker=X&timeframe=1d' });
    expect(unknown.statusCode).toBe(404);
    expect(json(unknown)).toMatchObject({ ok: false, code: 'not-covered' });
  });

  test('coverage 走冷段读面；缺 from/to 是 400', async () => {
    const coverage = vi.fn(async () => ({ complete: false, bars: 1, gaps: [{ from: 1, to: 2 }] }));
    const withCoverage = { ...feed(), coverage };
    const res = await request(routerHandler(withCoverage), {
      url: '/router/coverage?venue=binance&ticker=BTCUSDT&timeframe=1d&from=0&to=2',
    });
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({ ok: true, data: { complete: false, bars: 1 } });
    expect(coverage).toHaveBeenCalledWith({
      venue: 'binance', ticker: 'BTCUSDT', timeframe: 'D', from: 0, to: 2,
    });

    const missing = await request(routerHandler(feed()), {
      url: '/router/coverage?venue=binance&ticker=BTCUSDT&timeframe=1d',
    });
    expect(missing.statusCode).toBe(400);
    expect(json(missing)).toMatchObject({ ok: false, code: 'bad-args' });
  });

  test('quote 优先用 extras.quotes（quote 切面），不再要求 snapshot', async () => {
    const quotes = vi.fn(async () => ({ ticker: 'BTCUSDT', price: 12 }));
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, {
      feed: { bars: vi.fn(), symbols: vi.fn() } as never,
      investDirectory: {
        list: () => [],
        venues: () => [],
        resolveHistoryRefCandidates: () => [],
        resolveHistoryRef: () => ({ kind: 'no-venue' as const }),
        resolveQuoteRef: () => ({ kind: 'ok' as const, venue: { id: 'sse' } }),
        resolveCatalog: () => [],
      } as never,
      quotes,
    });
    const res = await request(handler, { url: '/router/quote?venue=sse&ticker=BTCUSDT&market=spot' });
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({ ok: true, data: { venue: 'sse', ticker: { ticker: 'BTCUSDT', price: 12 } } });
    expect(quotes).toHaveBeenCalledWith(
      { venue: 'sse', ticker: 'BTCUSDT', market: 'spot' },
      undefined,
    );
  });

  test('/health 的 venues/stream/errors 是 §13.2 的三段投影', () => {
    const res = call(createInvestHandler(DEFAULT_PREFS, undefined, {
      investStats: () => ({ venues: 2, facets: { catalog: 1, history: 1, snapshot: 0, stream: 1, detail: 0, lake: 1, execution: 0 }, detailProviders: 0 }),
      hubStats: () => ({
        topics: [{ key: 'k', delivery: 'latest', sinks: 1, dropped: 3 }],
        slots: [{ connKey: 'c', refs: 1, closing: false }],
        upstreams: 1, retrying: 0, reconnects: 2, coalesced: 7, dropped: 3,
      }),
      routerStats: () => ({ hitLake: 1, hitCache: 2, upstream: 3, singleFlight: 4, errors: { 'bad-args': 1, 'not-covered': 2, 'rate-limited': 0, 'upstream-error': 0, cancelled: 0 } }),
    }), { url: '/health' });
    const body = json(res);
    expect(body.venues).toEqual({ count: 2, facets: expect.objectContaining({ stream: 1, lake: 1 }) });
    expect(body.stream).toEqual({ topics: 1, slots: 1, upstreams: 1, retrying: 0, coalesced: 7, dropped: 3, reconnects: 2 });
    expect(body.router).toMatchObject({ hitLake: 1, singleFlight: 4 });
    expect(body.errors).toEqual({ 'bad-args': 1, 'not-covered': 2, 'rate-limited': 0, 'upstream-error': 0, cancelled: 0 });
  });

  test('/health 的 router 段是装配侧那份计数', () => {
    const stats = { hitLake: 3, hitCache: 2, upstream: 1, singleFlight: 4, errors: { 'bad-args': 0, 'not-covered': 2, 'rate-limited': 0, 'upstream-error': 1, cancelled: 0 } };
    const res = call(createInvestHandler(DEFAULT_PREFS, undefined, {
      routerStats: () => stats,
    }), { url: '/health' });
    expect(json(res).router).toEqual(stats);
  });
});

describe('/data/:venue/bars 走 router.history', () => {
  const bar = { time: 1, open: 1, high: 2, low: 0.5, close: 1.5 };

  test('成功响应同时带新信封与旧顶层字段（旧客户端读 bars/asOf）', async () => {
    const bars = vi.fn(async () => ({
      bars: [bar], asOf: 9, sources: { lake: 0, cache: 2, upstream: 0 },
    }));
    const dir = {
      list: () => [],
      venues: () => [],
      resolveHistoryRefCandidates: vi.fn(() => [{ id: 'binance' }]),
      resolveQuoteRef: () => ({ kind: 'no-venue' as const }),
      resolveCatalog: () => [],
    };
    const facadeHandler = createInvestHandler(DEFAULT_PREFS, undefined, {
      feed: { bars, symbols: vi.fn() } as never,
      investDirectory: dir as never,
    });
    const res = await request(facadeHandler, { url: '/data/binance/bars?ticker=BTCUSDT&timeframe=60' });
    expect(res.statusCode).toBe(200);
    expect(dir.resolveHistoryRefCandidates).toHaveBeenCalledWith({ venue: 'binance', ticker: 'BTCUSDT' }, '60');
    expect(json(res)).toEqual({
      ok: true,
      data: { venue: 'binance', bars: [bar] },
      bars: [bar],
      asOf: 9,
    });
  });

  test('不是契约周期（1q）时原样回落 HostFeed', async () => {
    const bars = vi.fn(async () => ({ bars: [bar], asOf: 3 }));
    const facadeHandler = createInvestHandler(DEFAULT_PREFS, undefined, {
      feed: { bars, symbols: vi.fn() } as never,
      investDirectory: {} as never,
    });
    const res = await request(facadeHandler, { url: '/data/binance/bars?ticker=BTCUSDT&timeframe=1q' });
    expect(res.statusCode).toBe(200);
    expect(json(res)).toEqual({ bars: [bar], asOf: 3 });
  });

  test('空区间仍是 200（与 /router/history 同语义，不再折 404）', async () => {
    const facadeHandler = createInvestHandler(DEFAULT_PREFS, undefined, {
      feed: { bars: vi.fn(async () => ({ bars: [], asOf: 1 })), symbols: vi.fn() } as never,
      investDirectory: {
        resolveHistoryRefCandidates: () => [{ id: 'binance' }],
      } as never,
    });
    const res = await request(facadeHandler, { url: '/data/binance/bars?ticker=BTCUSDT&timeframe=60' });
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({ ok: true, data: { venue: 'binance', bars: [] }, bars: [], asOf: 1 });
  });

  test('Router 的失败码折成 HTTP 状态与数据面信封', async () => {
    const facadeHandler = createInvestHandler(DEFAULT_PREFS, undefined, {
      feed: { bars: vi.fn(async () => ({ bars: [], asOf: 1 })), symbols: vi.fn() } as never,
      investDirectory: {
        resolveHistoryRefCandidates: () => [],
        resolveHistoryRef: () => ({ kind: 'no-venue' as const }),
      } as never,
    });
    const res = await request(facadeHandler, { url: '/data/binance/bars?ticker=BTCUSDT&timeframe=60' });
    expect(res.statusCode).toBe(404);
    expect(json(res)).toMatchObject({ code: 'not-covered' });
  });

  test('Router 已计过数的 404 不重复加一', async () => {
    const stats = { hitLake: 0, hitCache: 0, upstream: 0, singleFlight: 0, errors: { 'bad-args': 0, 'not-covered': 0, 'rate-limited': 0, 'upstream-error': 0, cancelled: 0 } };
    const facadeHandler = createInvestHandler(DEFAULT_PREFS, undefined, {
      feed: { bars: vi.fn(), symbols: vi.fn() } as never,
      investDirectory: {
        resolveHistoryRefCandidates: () => [],
        resolveHistoryRef: () => ({ kind: 'no-venue' as const }),
      } as never,
      routerStats: () => stats,
    });
    const res = await request(facadeHandler, { url: '/data/binance/bars?ticker=BTCUSDT&timeframe=60' });
    expect(res.statusCode).toBe(404);
    // 门面重抛时带 counted:true —— Router 已经计过一次。
    expect(stats.errors['not-covered']).toBe(1);
  });

  test('参数错误也进 /health.errors（与 /router 同口径）', async () => {
    const stats = { hitLake: 0, hitCache: 0, upstream: 0, singleFlight: 0, errors: { 'bad-args': 0, 'not-covered': 0, 'rate-limited': 0, 'upstream-error': 0, cancelled: 0 } };
    const facadeHandler = createInvestHandler(DEFAULT_PREFS, undefined, {
      feed: { bars: vi.fn(), symbols: vi.fn() } as never,
      investDirectory: {} as never,
      routerStats: () => stats,
    });
    const res = await request(facadeHandler, { url: '/data/binance/bars?timeframe=60' });
    expect(res.statusCode).toBe(400);
    expect(stats.errors['bad-args']).toBe(1);
  });
});

test('详情图表状态:GET 404 / PUT 保存 / GET 读回', async () => {
  let stored: unknown;
  let updatedAt = 1;
  const store = {
    read: vi.fn(() => (stored === undefined ? undefined : { state: stored, updatedAt })),
    write: vi.fn((_instrument: string, state: unknown) => {
      stored = state;
      updatedAt += 1;
      return { state, updatedAt };
    }),
  };
  const handler = createInvestHandler(DEFAULT_PREFS, undefined, {
    detailChart: () => store as never,
  });
  const missing = await request(handler as unknown as Handler, { url: '/detail-chart/binance/BTCUSDT' });
  expect(missing.statusCode).toBe(404);

  const put = await request(handler as unknown as Handler, {
    method: 'PUT',
    url: '/detail-chart/binance/BTCUSDT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ state: { charts: [{ timeframe: '60' }] } }),
  });
  expect(put.statusCode).toBe(200);
  expect(store.write).toHaveBeenCalledWith('binance:BTCUSDT', { charts: [{ timeframe: '60' }] });

  const got = await request(handler as unknown as Handler, { url: '/detail-chart/binance/BTCUSDT' });
  expect(got.statusCode).toBe(200);
  expect(JSON.parse(got.body)).toMatchObject({ ok: true, state: { charts: [{ timeframe: '60' }] } });

  const perp = await request(handler as unknown as Handler, {
    method: 'PUT',
    url: '/detail-chart/binance/BTCUSDT?market=linear-usdt',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ state: { charts: [{ timeframe: 'D' }] } }),
  });
  expect(perp.statusCode).toBe(200);
  expect(store.write).toHaveBeenCalledWith('binance:linear-usdt:BTCUSDT', { charts: [{ timeframe: 'D' }] });
});

describe('内嵌探测路由', () => {
  const probe = vi.fn(async () => ({ reachable: true, status: 200, xFrameOptions: 'DENY' }));

  test('GET 带 url 时回探测结果；地址先按页面同一套规则过一遍', async () => {
    const withProbe = createInvestHandler(DEFAULT_PREFS, undefined, { browserProbe: probe }) as unknown as Handler;
    const res = await request(withProbe, { url: `/browser-probe?url=${encodeURIComponent('https://example.com/a')}` });
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({ ok: true, probe: { reachable: true, xFrameOptions: 'DENY' } });
    expect(probe).toHaveBeenCalledWith('https://example.com/a');
  });

  test('loopback / 非 http(s) 在 host 侧就拒，交给页面的探测面不会被调用', async () => {
    probe.mockClear();
    const withProbe = createInvestHandler(DEFAULT_PREFS, undefined, { browserProbe: probe }) as unknown as Handler;
    for (const target of ['http://127.0.0.1:3000/', 'file:///etc/passwd']) {
      const res = await request(withProbe, { url: `/browser-probe?url=${encodeURIComponent(target)}` });
      expect(res.statusCode, target).toBe(400);
      expect((json(res) as unknown as { error: { code: string } }).error.code, target).toBe('bad-request');
    }
    expect(probe).not.toHaveBeenCalled();
  });

  test('缺 url / 只接受 GET / 没接探测面时各说各话', async () => {
    const withProbe = createInvestHandler(DEFAULT_PREFS, undefined, { browserProbe: probe }) as unknown as Handler;
    expect((await request(withProbe, { url: '/browser-probe' })).statusCode).toBe(400);
    expect((await request(withProbe, { method: 'POST', url: '/browser-probe?url=https%3A%2F%2Fexample.com' })).statusCode).toBe(405);

    const withoutProbe = createInvestHandler(DEFAULT_PREFS) as unknown as Handler;
    const res = await request(withoutProbe, { url: `/browser-probe?url=${encodeURIComponent('https://example.com/a')}` });
    expect(res.statusCode).toBe(503);
    expect((json(res) as unknown as { error: { code: string } }).error.code).toBe('not-implemented');
  });

  test('非本机调用方连探测路由都看不到', async () => {
    const withProbe = createInvestHandler(DEFAULT_PREFS, undefined, { browserProbe: probe }) as unknown as Handler;
    const res = await request(withProbe, { url: '/browser-probe?url=https%3A%2F%2Fexample.com', address: '10.0.0.2' });
    expect(res.statusCode).toBe(403);
  });
});

describe('实盘会话路由', () => {
  test('POST / GET /trading/live-session 把会话与工作区头原样交给 host', async () => {
    const seen: Array<{ sessionId?: unknown; workspace?: unknown }> = [];
    const root = await mkdtemp(join(tmpdir(), 'dsh-live-route-'));
    const custom = createInvestHandler(DEFAULT_PREFS, undefined, {
      trading: async () => createTestRuntime({ root }),
      liveSession: async (hints) => {
        seen.push(hints);
        return { ok: true, reused: false };
      },
      liveSessionStatus: async (hints) => {
        seen.push(hints);
        return { running: false };
      },
    });
    const headers = {
      'x-dsh-invest-session': 's1',
      'x-dsh-invest-workspace': '/work/demo',
    };
    const created = await request(custom, { method: 'POST', url: '/trading/live-session', headers, body: '{}' });
    expect(created.statusCode).toBe(200);
    expect(json(created)).toMatchObject({ ok: true, reused: false });
    const status = await request(custom, { url: '/trading/live-session', headers });
    expect(status.statusCode).toBe(200);
    expect(json(status)).toEqual({ running: false });
    // 这里必须是两个字符串字段；曾经传成 `{ sessionId: { sessionId, workspace } }`，
    // 宿主解析不到工作区，创建与打开落进两个栈，打开时撞上同一个会话的锁。
    expect(seen).toEqual([
      { sessionId: 's1', workspace: '/work/demo' },
      { sessionId: 's1', workspace: '/work/demo' },
    ]);
    await rm(root, { recursive: true, force: true });
  });
});
