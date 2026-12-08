// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest/settings` 与 `/dsh-invest/update-check` 两条路由。
 *
 * 与 `/chart` 同一条边界:访问门先于一切、方法门单独判、请求体有上限。这里的
 * 额外一条是**设置永远可读**:文件缺失/损坏由存储层折成出厂值,不会让 GET 失败 ——
 * 界面拿不到设置就画不出「当前数据源」。
 * @module tests/host/settings/routes
 */

import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { createInvestHandler, ROUTE_PREFIX } from '../../../src/index.ts';
import type { HostFeed } from '../../../src/host/feed/index.ts';
import { createSettingsStore, type SettingsStore } from '../../../src/host/settings/store.ts';
import type { WorkspaceHints } from '../../../src/host/workspace.ts';
import type { InvestUpdateSnapshot } from '../../../src/shared/update.ts';
import { DEFAULT_PREFS } from '../../../src/shared/prefs.ts';
import { DEFAULT_SETTINGS } from '../../../src/shared/settings.ts';

/** 处理器宽类型(形参 `never` 见 handler.spec 的说明)。 */
type Handler = (req: never, res: never) => void | Promise<void>;

/** 响应替身。 */
interface FakeResponse {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

/** 请求替身(POST 的 body 从它上面流出来)。 */
interface FakeRequest {
  url: string;
  method: string;
  socket: { remoteAddress: string };
  headers?: Record<string, string>;
  destroyed?: number;
  on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
  destroy?: () => void;
}

/** 临时工作区。 */
let dir = '';

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'dsh-invest-settings-routes-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** 设置文件路径。 */
function settingsFile(): string {
  return join(dir, '.dsh', 'invest', 'settings.json');
}

/** 发一次请求。 */
async function invoke(handler: Handler, options: {
  method?: string;
  url?: string;
  address?: string;
  headers?: Record<string, string>;
  chunks?: Array<string | Uint8Array>;
  ending?: 'end' | 'error' | 'aborted';
} = {}): Promise<FakeResponse> {
  const res: FakeResponse = { statusCode: 0, headers: {}, body: '' };
  const response = {
    set statusCode(value: number) { res.statusCode = value; },
    get statusCode() { return res.statusCode; },
    setHeader(key: string, value: string) { res.headers[key] = value; },
    end(body?: string) { res.body = body ?? ''; },
  };
  const req: FakeRequest = {
    method: options.method ?? 'GET',
    url: options.url ?? '/',
    socket: { remoteAddress: options.address ?? '127.0.0.1' },
    ...(options.headers === undefined ? {} : { headers: options.headers }),
  };
  let emitter: EventEmitter | undefined;
  if (options.chunks !== undefined) {
    emitter = new EventEmitter();
    req.on = (event, listener) => { emitter!.on(event, listener); return req; };
    req.destroy = () => { req.destroyed = (req.destroyed ?? 0) + 1; };
  }
  const outcome = (handler as unknown as (req: unknown, res: unknown) => void | Promise<void>)(
    req,
    response,
  );
  if (emitter !== undefined) {
    for (const chunk of options.chunks ?? []) emitter.emit('data', chunk);
    emitter.emit(options.ending ?? 'end');
  }
  if (outcome !== undefined) await outcome;
  return res;
}

/** 解析 JSON。 */
function json(res: FakeResponse): Record<string, unknown> {
  return JSON.parse(res.body) as Record<string, unknown>;
}

/** 一个参数化的设置存储替身。 */
function stubStore(overrides: Partial<SettingsStore> = {}): SettingsStore {
  return {
    read: async () => DEFAULT_SETTINGS,
    write: async (raw) => ({ ...DEFAULT_SETTINGS, ...(raw as object) }),
    ...overrides,
  };
}

/** 带设置存储的处理器。 */
function handlerWith(
  store: SettingsStore | undefined,
  options: {
    updateCheck?: (hints: WorkspaceHints, force: boolean) => Promise<InvestUpdateSnapshot>;
    feed?: HostFeed | ((hints: WorkspaceHints) => HostFeed | Promise<HostFeed>);
  } = {},
): Handler {
  return createInvestHandler(DEFAULT_PREFS, undefined, {
    ...(store === undefined ? {} : { settings: () => store }),
    ...(options.updateCheck === undefined ? {} : { updateCheck: options.updateCheck }),
    ...(options.feed === undefined ? {} : { feed: options.feed }),
  }) as unknown as Handler;
}

/** 一个永远不该被用到的 feed。 */
function brokenFeed(): HostFeed {
  return {
    bars: async () => { throw new Error('不该走到这里'); },
    symbols: async () => { throw new Error('不该走到这里'); },
  };
}

describe('GET /settings', () => {
  test('没有设置存储 → 503(不是 404)', async () => {
    const res = await invoke(handlerWith(undefined), { url: '/settings' });
    expect(res.statusCode).toBe(503);
    expect(json(res)).toMatchObject({ code: 'not-implemented' });
  });

  test('有存储 → 200 + 出厂设置', async () => {
    const res = await invoke(handlerWith(stubStore()), { url: '/settings' });
    expect(res.statusCode).toBe(200);
    expect(json(res)['settings']).toEqual(DEFAULT_SETTINGS);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  test('真实存储:第一次 GET 不建文件,读到出厂值', async () => {
    const store = createSettingsStore({ file: settingsFile() });
    const res = await invoke(handlerWith(store), { url: '/settings' });
    expect(json(res)['settings']).toEqual(DEFAULT_SETTINGS);
    await expect(readFile(settingsFile(), 'utf8')).rejects.toThrow();
  });

  test('工作区线索来自会话头', async () => {
    let hints: WorkspaceHints | undefined;
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, {
      settings: (received) => { hints = received; return stubStore(); },
    }) as unknown as Handler;
    await invoke(handler, { url: '/settings', headers: { 'x-dsh-invest-session': 's-1' } });
    expect(hints).toEqual({ sessionId: 's-1' });
  });

  test('存储解析抛错 → 500,响应里带原因', async () => {
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, {
      settings: () => { throw new Error('注册表坏了'); },
    }) as unknown as Handler;
    const res = await invoke(handler, { url: '/settings' });
    expect(res.statusCode).toBe(500);
    expect(String(json(res)['message'])).toContain('注册表坏了');
  });

  test('读取违约(存储抛错)→ 500 + 日志', async () => {
    const res = await invoke(
      handlerWith(stubStore({ read: async () => { throw new Error('磁盘不可读'); } })),
      { url: '/settings' },
    );
    expect(res.statusCode).toBe(500);
    expect(String(json(res)['message'])).toContain('磁盘不可读');
  });

  test('非 loopback → 403,用扁平错误体', async () => {
    const res = await invoke(handlerWith(stubStore()), { url: '/settings', address: '10.0.0.5' });
    expect(res.statusCode).toBe(403);
    expect(json(res)).toMatchObject({ code: 'forbidden' });
  });

  test('POST /settings → 405', async () => {
    const res = await invoke(handlerWith(stubStore()), { url: '/settings', method: 'POST' });
    expect(res.statusCode).toBe(405);
    expect(json(res)).toMatchObject({ code: 'method-not-allowed' });
  });

  test('HEAD 放行(与只读接口一致)', async () => {
    const res = await invoke(handlerWith(stubStore()), { url: '/settings', method: 'HEAD' });
    expect(res.statusCode).toBe(200);
  });
});

describe('PUT /settings', () => {
  test('成功:200 + 规整后的设置,并落盘', async () => {
    const store = createSettingsStore({ file: settingsFile() });
    const handler = handlerWith(store);
    const res = await invoke(handler, {
      url: '/settings',
      method: 'PUT',
      chunks: [JSON.stringify({
        proxy: { enabled: true, url: 'http://127.0.0.1:7890' },
        custom: [{ id: 'myapi', urlTemplate: 'https://example.test/bars' }],
      })],
    });
    expect(res.statusCode).toBe(200);
    const saved = json(res)['settings'] as Record<string, unknown>;
    expect(saved['proxy']).toEqual({ enabled: true, url: 'http://127.0.0.1:7890' });
    expect(saved['custom']).toEqual([
      { id: 'myapi', label: 'myapi', urlTemplate: 'https://example.test/bars', enabled: true, proxy: { mode: 'global', url: '' } },
    ]);
    // 再 GET 一次走内存,拿到的就是刚存的那份。
    const again = await invoke(handler, { url: '/settings' });
    expect(json(again)['settings']).toEqual(saved);
    expect(JSON.parse(await readFile(settingsFile(), 'utf8'))).toEqual(saved);
  });

  test('没有存储 → 503', async () => {
    const res = await invoke(handlerWith(undefined), {
      url: '/settings',
      method: 'PUT',
      chunks: ['{}'],
    });
    expect(res.statusCode).toBe(503);
  });

  test('存储解析抛错 → 500', async () => {
    const handler = createInvestHandler(DEFAULT_PREFS, undefined, {
      settings: () => { throw new Error('坏了'); },
    }) as unknown as Handler;
    const res = await invoke(handler, { url: '/settings', method: 'PUT', chunks: ['{}'] });
    expect(res.statusCode).toBe(500);
  });

  test('没有 body(没有事件流)→ 400', async () => {
    const res = await invoke(handlerWith(stubStore()), { url: '/settings', method: 'PUT' });
    expect(res.statusCode).toBe(400);
    expect(String(json(res)['message'])).toContain('请求体读不出来');
  });

  test('连接中断 → 400', async () => {
    const res = await invoke(handlerWith(stubStore()), {
      url: '/settings',
      method: 'PUT',
      chunks: [],
      ending: 'aborted',
    });
    expect(res.statusCode).toBe(400);
  });

  test('非法 JSON → 400', async () => {
    const res = await invoke(handlerWith(stubStore()), {
      url: '/settings',
      method: 'PUT',
      chunks: ['{ nope'],
    });
    expect(res.statusCode).toBe(400);
    expect(String(json(res)['message'])).toContain('JSON');
  });

  test('数组 / 原始值 → 400(设置必须是对象)', async () => {
    for (const body of ['[]', '42', 'null', '"x"']) {
      const res = await invoke(handlerWith(stubStore()), {
        url: '/settings',
        method: 'PUT',
        chunks: [body],
      });
      expect(res.statusCode, body).toBe(400);
      expect(String(json(res)['message'])).toContain('JSON 对象');
    }
  });

  test('超过 1 MB → 413,并断开连接', async () => {
    const res = await invoke(handlerWith(stubStore()), {
      url: '/settings',
      method: 'PUT',
      chunks: ['x'.repeat(1024 * 1024 + 1)],
    });
    expect(res.statusCode).toBe(413);
    expect(json(res)).toMatchObject({ code: 'payload-too-large' });
  });

  test('写入失败 → 500,带原因', async () => {
    const res = await invoke(
      handlerWith(stubStore({ write: async () => { throw new Error('磁盘满'); } })),
      { url: '/settings', method: 'PUT', chunks: ['{}'] },
    );
    expect(res.statusCode).toBe(500);
    expect(String(json(res)['message'])).toContain('磁盘满');
  });

  test('非 loopback → 403', async () => {
    const res = await invoke(handlerWith(stubStore()), {
      url: '/settings',
      method: 'PUT',
      address: '192.168.1.9',
      chunks: ['{}'],
    });
    expect(res.statusCode).toBe(403);
  });
});

describe('GET /update-check', () => {
  const result: InvestUpdateSnapshot = {
    check: {
      state: 'available',
      bundle: { name: 'dsh-invest-workbench', installed: '0.2.0' },
      latest: '0.2.1',
    },
    channel: 'latest',
    checkedAt: 1,
    cached: false,
  };

  test('200 + 检查结论', async () => {
    const res = await invoke(handlerWith(stubStore(), { updateCheck: async () => result }), {
      url: '/update-check',
    });
    expect(res.statusCode).toBe(200);
    expect(json(res)).toEqual(result);
  });

  test('?force=1 传到检查实现(手动检查绕过 24h 缓存)', async () => {
    const seen: boolean[] = [];
    const res = await invoke(handlerWith(stubStore(), {
      updateCheck: async (_hints, force) => {
        seen.push(force);
        return result;
      },
    }), { url: '/update-check?force=1' });
    expect(res.statusCode).toBe(200);
    expect(seen).toEqual([true]);
  });

  test('没有接线 → 503', async () => {
    const res = await invoke(handlerWith(stubStore()), { url: '/update-check' });
    expect(res.statusCode).toBe(503);
  });

  test('POST → 405(它只读)', async () => {
    const res = await invoke(handlerWith(stubStore(), { updateCheck: async () => result }), {
      url: '/update-check',
      method: 'POST',
    });
    expect(res.statusCode).toBe(405);
  });

  test('非 loopback → 403', async () => {
    const res = await invoke(handlerWith(stubStore(), { updateCheck: async () => result }), {
      url: '/update-check',
      address: '10.1.2.3',
    });
    expect(res.statusCode).toBe(403);
  });
});

describe('行情分派:feed 可以是按请求解析的函数', () => {
  test('函数形态拿到会话线索', async () => {
    const hints: WorkspaceHints[] = [];
    const handler = handlerWith(stubStore(), {
      feed: (received) => {
        hints.push(received);
        return brokenFeed();
      },
    });
    // 路径命中 data 才解析;替身 feed 一被调用就抛,所以这里回 502 —— 断言的是
    // 「解析函数被调用了、且拿到了会话线索」,不是行情本身。
    const res = await invoke(handler, {
      url: '/data/binance/bars?ticker=BTCUSDT&timeframe=60',
      headers: { 'x-dsh-invest-session': 's-2' },
    });
    expect(res.statusCode).toBe(502);
    expect(hints).toEqual([{ sessionId: 's-2' }]);
  });

  test('解析失败 → 502(可读),不落到 404', async () => {
    const handler = handlerWith(stubStore(), {
      feed: () => { throw new Error('工作区解析坏了'); },
    });
    const res = await invoke(handler, {
      url: '/data/binance/bars?ticker=BTCUSDT&timeframe=60',
    });
    expect(res.statusCode).toBe(502);
    // 行情路径的错误信封仍是既有的嵌套形态(`/data/...` 不参与扁平化)。
    const error = json(res)['error'] as { message: string };
    expect(error.message).toContain('工作区解析坏了');
  });
});

describe('路由清单', () => {
  test('404 里列出三条新路由', async () => {
    const res = await invoke(handlerWith(stubStore()), { url: '/nope' });
    const routes = (json(res)['error'] as { routes: string[] }).routes;
    expect(routes).toContain(`GET ${ROUTE_PREFIX}/settings`);
    expect(routes).toContain(`PUT ${ROUTE_PREFIX}/settings`);
    expect(routes).toContain(`GET ${ROUTE_PREFIX}/update-check`);
  });
});
