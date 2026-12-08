// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { expect, it } from 'vitest';

import { CLI_API_MAJOR, connect, effectiveActionTimeout, HostError } from '../src/client.ts';

const ORIGIN = 'http://127.0.0.1:43120';
const TOKEN = 'a'.repeat(32);

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function manifest(apiVersion: number = CLI_API_MAJOR): Record<string, unknown> {
  return {
    apiVersion,
    host: { version: '0.2.0', build: '2026-11-06T00:00:00Z' },
    actions: [
      {
        name: 'account.list',
        side: 'host',
        title: '列出账户',
        args: { type: 'object', properties: {} },
        idempotency: 'pure',
      },
    ],
  };
}

function headerOf(init: RequestInit | undefined, name: string): string | undefined {
  const headers = init?.headers;
  if (headers === undefined || headers instanceof Headers || Array.isArray(headers)) return undefined;
  return (headers as Record<string, string>)[name];
}

/** 断言一次调用以 `HostError` 的某个 kind 收场，返回那个错误。 */
async function failureOf(executorSession: () => Promise<unknown>): Promise<HostError> {
  const error: unknown = await executorSession().then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(HostError);
  return error as HostError;
}

it('每个请求都带令牌与 JSON 头', async () => {
  const requests: { url: string; init: RequestInit | undefined }[] = [];
  const client = connect(
    { origin: ORIGIN, token: TOKEN, mode: 'url' },
    {
      fetchImpl: async (_url, init) => {
        requests.push({ url: String(_url), init });
        if (init?.method === 'POST') return json({ ok: true, result: { fine: true } });
        return json(manifest());
      },
    },
  );

  await client.listActions();
  await client.dispatch('account.list', { a: 1 }, { cwd: '/tmp/ws' });

  expect(requests).toHaveLength(2);
  expect(requests[0]?.url).toBe(`${ORIGIN}/dsh-invest/actions`);
  expect(headerOf(requests[0]?.init, 'x-dsh-invest-token')).toBe(TOKEN);
  expect(headerOf(requests[0]?.init, 'content-type')).toBe('application/json');
  expect(headerOf(requests[1]?.init, 'x-dsh-invest-token')).toBe(TOKEN);
  expect(headerOf(requests[1]?.init, 'content-type')).toBe('application/json');
});

it('403 时重新发现一次并重试，新令牌生效后成功', async () => {
  const tokens: (string | undefined)[] = [];
  let calls = 0;
  const client = connect(
    { origin: ORIGIN, token: 'old', mode: 'url' },
    {
      fetchImpl: async (_url, init) => {
        calls += 1;
        tokens.push(headerOf(init, 'x-dsh-invest-token'));
        if (calls === 1) return new Response('{"code":"forbidden"}', { status: 403 });
        return json({ ok: true, result: { fine: true } });
      },
      rediscover: async () => ({ origin: ORIGIN, token: 'new', mode: 'file' }),
    },
  );

  await expect(client.dispatch('x.y', {}, { cwd: '/tmp' })).resolves.toEqual({
    ok: true,
    result: { fine: true },
  });
  expect(tokens).toEqual(['old', 'new']);
});

it('401 同样触发一次重新发现；仍然 401 才 auth 失败', async () => {
  let calls = 0;
  const client = connect(
    { origin: ORIGIN, token: 'old', mode: 'url' },
    {
      fetchImpl: async () => {
        calls += 1;
        return new Response('', { status: 401 });
      },
      rediscover: async () => ({ origin: ORIGIN, token: 'new', mode: 'file' }),
    },
  );

  const error = await failureOf(() => client.listActions());
  expect(error.kind).toBe('auth');
  expect(error.status).toBe(401);
  // 一次原请求 + 一次重试，没有第三次。
  expect(calls).toBe(2);
});

it('403 但没有可重新发现的目标 → auth，不重试', async () => {
  let calls = 0;
  const client = connect(
    { origin: ORIGIN, token: 'old', mode: 'url' },
    {
      fetchImpl: async () => {
        calls += 1;
        return new Response('', { status: 403 });
      },
    },
  );

  const error = await failureOf(() => client.listActions());
  expect(error.kind).toBe('auth');
  expect(calls).toBe(1);
});

it('GET /actions 404 → incompatible（宿主太旧）', async () => {
  const client = connect(
    { origin: ORIGIN, token: TOKEN, mode: 'url' },
    { fetchImpl: async () => new Response('', { status: 404 }) },
  );

  const error = await failureOf(() => client.listActions());
  expect(error.kind).toBe('incompatible');
  expect(error.status).toBe(404);
});

it('网络错误 → unreachable', async () => {
  const client = connect(
    { origin: ORIGIN, token: TOKEN, mode: 'url' },
    {
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      },
    },
  );

  const error = await failureOf(() => client.dispatch('x.y', {}, { cwd: '/tmp' }));
  expect(error.kind).toBe('unreachable');
});

it('apiVersion 主版本不同 → incompatible', async () => {
  const client = connect(
    { origin: ORIGIN, token: TOKEN, mode: 'url' },
    { fetchImpl: async () => json(manifest(CLI_API_MAJOR + 1)) },
  );

  const error = await failureOf(() => client.listActions());
  expect(error.kind).toBe('incompatible');
});

it('其它非 2xx → http，并带上状态码', async () => {
  const client = connect(
    { origin: ORIGIN, token: TOKEN, mode: 'url' },
    { fetchImpl: async () => new Response('boom', { status: 500 }) },
  );

  const error = await failureOf(() => client.listActions());
  expect(error.kind).toBe('http');
  expect(error.status).toBe(500);
});

it('health 解析 JSON；不是对象就算 incompatible', async () => {
  const ok = connect(
    { origin: ORIGIN, token: TOKEN, mode: 'url' },
    { fetchImpl: async () => json({ ok: true, lake: { root: '/lake' } }) },
  );
  await expect(ok.health()).resolves.toMatchObject({ ok: true });

  const bad = connect(
    { origin: ORIGIN, token: TOKEN, mode: 'url' },
    { fetchImpl: async () => json([1, 2, 3]) },
  );
  expect((await failureOf(() => bad.health())).kind).toBe('incompatible');
});

it('dispatch 把 args/cwd/sessionId 原样放进请求体，并回 ActionResult', async () => {
  let body: unknown;
  const client = connect(
    { origin: ORIGIN, token: TOKEN, mode: 'file' },
    {
      fetchImpl: async (_url, init) => {
        body = JSON.parse(String(init?.body));
        return json({ ok: true, result: 42 });
      },
    },
  );

  await expect(
    client.dispatch('session.start', { strategyId: 'm' }, { cwd: '/tmp/ws', sessionId: 's1' }),
  ).resolves.toEqual({ ok: true, result: 42 });
  expect(body).toEqual({ args: { strategyId: 'm' }, cwd: '/tmp/ws', sessionId: 's1' });
});

it('--timeout：fetch 永不落地时按 unreachable 收场，而不是把命令挂住', async () => {
  const client = connect(
    { origin: ORIGIN, token: TOKEN, mode: 'url' },
    {
      timeoutMs: 40,
      // 连 signal 都不理:上限必须由客户端自己的计时器落地。
      fetchImpl: () => new Promise<Response>(() => {}),
    },
  );
  const started = Date.now();
  const error = await failureOf(() => client.dispatch('account.list', {}, { cwd: '/tmp/ws' }));
  expect(error.kind).toBe('unreachable');
  expect(error.message).toContain('超时');
  // 预算 + 调度宽限,远小于默认的 30s。
  expect(Date.now() - started).toBeLessThan(2000);
});

it('动作声明的 timeoutMs 决定传输上限，默认的 30s 不该掐断 60s 的动作', () => {
  // download.compact 声明 60s：给它的上限必须比它大，否则会把"还在跑"报成"连不上"。
  expect(effectiveActionTimeout(undefined, 60_000)).toBe(65_000);
  // 没有动作可问（list/help/doctor）→ undefined，交给连接级默认值。
  expect(effectiveActionTimeout(undefined, undefined)).toBeUndefined();
  // 用户显式给了 --timeout 就听用户的。
  expect(effectiveActionTimeout(5_000, 60_000)).toBe(5_000);
});

it('单次调用的 timeoutMs 覆盖连接级默认值', async () => {
  const client = connect(
    { origin: ORIGIN, token: TOKEN, mode: 'url' },
    { timeoutMs: 30_000, fetchImpl: () => new Promise<Response>(() => {}) },
  );
  const started = Date.now();
  const error = await failureOf(() =>
    client.dispatch('download.compact', {}, { cwd: '/tmp/ws' }, { timeoutMs: 40 }),
  );
  expect(error.kind).toBe('unreachable');
  expect(error.message).toContain('40ms');
  expect(Date.now() - started).toBeLessThan(2000);
});
