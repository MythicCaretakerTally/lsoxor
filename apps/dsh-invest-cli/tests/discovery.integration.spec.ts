// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { InvestActionInfo } from 'dsh-invest';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { main, type IO } from '../src/main.ts';

/**
 * argv → 发现 → HTTP → stdout 的端到端证据。
 *
 * 假宿主是真的 `node:http` 服务（不是 fetch 替身）：只有真连接才能钉住令牌头、
 * 请求体、URL 前缀与 JSON 解析这一整段，而 CLI 与宿主之间只有这条线。
 */
const SECRET = 'f'.repeat(32);
const SESSION = 'session-42';

const ACTIONS: readonly InvestActionInfo[] = [
  {
    name: 'account.list',
    side: 'host',
    title: '列出账户',
    args: { type: 'object', properties: {} },
    idempotency: 'pure',
  },
  {
    name: 'trade.place',
    side: 'host',
    title: '下单',
    args: { type: 'object', properties: { symbol: { type: 'string' } } },
    idempotency: 'mutable',
  },
];

interface SeenRequest {
  readonly path: string;
  readonly token: string | undefined;
  readonly body?: unknown;
}

const seen: SeenRequest[] = [];
let server: Server;
let origin = '';
let home = '';
let workspace = '';

function headerOf(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // 宿主的真实路由带 `/dsh-invest` 前缀；不带前缀也收，路由表只认相对部分。
  const path = (req.url ?? '/').split('?')[0] ?? '/';
  const route = path.startsWith('/dsh-invest') ? path.slice('/dsh-invest'.length) : path;
  const token = headerOf(req, 'x-dsh-invest-token');

  if (route === '/actions' && req.method === 'GET') {
    seen.push({ path: route, token });
    if (token !== SECRET) return sendJson(res, 403, { code: 'forbidden', message: 'CLI 令牌不对。' });
    return sendJson(res, 200, { apiVersion: 1, host: { version: '0.2.0', build: 'test' }, actions: ACTIONS });
  }

  if (route.startsWith('/actions/') && req.method === 'POST') {
    const envelope = JSON.parse(await readBody(req)) as {
      args?: unknown;
      cwd?: string;
      sessionId?: string;
    };
    seen.push({ path: route, token, body: envelope });
    if (token !== SECRET) return sendJson(res, 403, { code: 'forbidden', message: 'CLI 令牌不对。' });
    const name = route.slice('/actions/'.length);
    if (name === 'account.list') {
      return sendJson(res, 200, { ok: true, result: [{ id: 'a1', name: '主账户' }] });
    }
    return sendJson(res, 200, {
      ok: false,
      code: 'action-unknown',
      message: `没有这个宿主动作：${name}。`,
      retryable: false,
    });
  }

  return sendJson(res, 404, { code: 'not-found', message: `没有 ${path} 这条路由。` });
}

beforeAll(async () => {
  server = createServer((req, res) => {
    void handle(req, res).catch((error: unknown) => {
      sendJson(res, 500, { code: 'script-error', message: String(error) });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  home = await mkdtemp(join(tmpdir(), 'dsh-cli-home-'));
  workspace = await mkdtemp(join(tmpdir(), 'dsh-cli-workspace-'));
  const hosts = join(home, 'invest', 'hosts');
  await mkdir(hosts, { recursive: true });
  await writeFile(
    join(hosts, `${process.pid}.json`),
    JSON.stringify({
      apiVersion: 1,
      origin,
      pid: process.pid,
      token: SECRET,
      workspace,
      startedAt: Date.now(),
      version: '0.2.0',
      build: 'test',
    }),
  );
});

afterAll(async () => {
  // fetch 的连接池会保持 keep-alive；不主动断开，server.close() 的回调可能一直
  // 等到池自己过期。测试里没有正在飞行的请求，断掉是安全的。
  server.closeAllConnections();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  await rm(home, { recursive: true, force: true });
  await rm(workspace, { recursive: true, force: true });
});

function fakeIO(overrides: Partial<IO> = {}): IO {
  return {
    stdout: () => {},
    stderr: () => {},
    env: { DSH_HOME: home, DSH_SESSION_ID: SESSION },
    cwd: workspace,
    ...overrides,
  };
}

function capture(): { io: IO; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: fakeIO({ stdout: (s) => out.push(s), stderr: (s) => err.push(s) }),
  };
}

it('list：argv → 发现端点记录 → GET /actions → 按组，一行一个动作', async () => {
  const { io, out, err } = capture();

  const code = await main(['list'], io);

  expect(code).toBe(0);
  expect(err).toEqual([]);
  expect(out.join('')).toBe(
    'account\n' + '  list  列出账户\n' + 'trade\n' + '  place  下单\n',
  );
  const listing = seen.filter((one) => one.path === '/actions').at(-1);
  expect(listing?.token).toBe(SECRET);
});

it('list --json：输出原始 manifest（不套信封、不裁剪）', async () => {
  const { io, out } = capture();

  const code = await main(['list', '--json'], io);

  expect(code).toBe(0);
  const parsed = JSON.parse(out.join('')) as {
    apiVersion: number;
    host: { version: string; build: string };
    actions: { name: string }[];
  };
  expect(parsed.apiVersion).toBe(1);
  expect(parsed.host).toEqual({ version: '0.2.0', build: 'test' });
  expect(parsed.actions.map((one) => one.name)).toEqual(['account.list', 'trade.place']);
});

it('call account.list --args：派发并把 cwd/sessionId 送到宿主', async () => {
  const { io, out, err } = capture();

  const code = await main(['call', 'account.list', '--args', '{}'], io);

  expect(code).toBe(0);
  expect(err).toEqual([]);
  expect(out.join('')).toContain('主账户');
  const post = seen.filter((one) => one.path === '/actions/account.list').at(-1);
  expect(post?.token).toBe(SECRET);
  expect(post?.body).toEqual({ args: {}, cwd: workspace, sessionId: SESSION });
});

it('投影命令 account list 走同一条 HTTP 路（token 不带点）', async () => {
  const { io, out } = capture();

  const code = await main(['account', 'list'], io);

  expect(code).toBe(0);
  expect(out.join('')).toContain('主账户');
});

it('未知动作回 8，stdout 为空', async () => {
  const { io, out, err } = capture();

  const code = await main(['call', 'nope.nope', '--args', '{}'], io);

  expect(code).toBe(8);
  expect(out).toEqual([]);
  expect(err.join('')).toContain('nope.nope');
});

it('宿主动作返回 wire 失败：按码退出，stdout 为空', async () => {
  const { io, out, err } = capture();

  // trade.place 在假宿主里被刻意做成 action-unknown 信封 → 8。
  const code = await main(['trade', 'place', '--symbol', 'BTCUSDT'], io);

  expect(code).toBe(8);
  expect(out).toEqual([]);
  expect(err.join('')).toContain('没有这个宿主动作');
});
