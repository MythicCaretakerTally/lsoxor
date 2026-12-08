// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { InvestActionInfo } from 'dsh-invest';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { main, type IO } from '../src/main.ts';

/**
 * `list` / `help` / `doctor` 的行为。
 *
 * 假宿主只到 fetch 这一层：这三条命令要证明的是**投影与诊断文案**，
 * 而 HTTP 本身已经由 `discovery.integration.spec.ts` 用真连接钉住了。
 */

const ACTIONS: readonly InvestActionInfo[] = [
  {
    name: 'account.list',
    side: 'host',
    title: '列出账户',
    args: { type: 'object', properties: {} },
    idempotency: 'pure',
  },
  {
    name: 'session.start',
    side: 'host',
    title: '启动 Executor Session',
    args: {
      type: 'object',
      required: ['strategyId'],
      properties: {
        strategyId: { type: 'string' },
        mode: { type: 'string', enum: ['paper', 'live'] },
        // 与全局开关同名：help 里只能印成「请用 --args 传」。
        json: { type: 'boolean' },
      },
    },
    idempotency: 'mutable',
    timeoutMs: 30000,
  },
  {
    name: 'session.unknown.resolve',
    side: 'host',
    title: '解析未知订单',
    args: { type: 'object' },
    idempotency: 'mutable',
  },
  {
    name: 'trade.place',
    side: 'host',
    title: '下单',
    args: { type: 'object', required: ['symbol'], properties: { symbol: { type: 'string' } } },
    idempotency: 'mutable',
  },
  {
    name: 'canvas.get',
    side: 'host',
    class: 'display',
    title: '读一份画布文档',
    args: { type: 'object', required: ['canvas'], properties: { canvas: { type: 'string' } } },
    displayAt: 'canvas',
    idempotency: 'pure',
    returns: {
      type: 'object',
      description: '画布文档',
      properties: {
        revision: { type: 'integer', description: '写入后的 revision' },
        cards: { type: 'array', items: { type: 'object' } },
      },
    },
    examples: [{ canvas: 'main' }],
    errors: ['bad-args', 'unknown-path'],
    links: ['canvas.list'],
  },
];

let home = '';
let workspace = '';
let health: Record<string, unknown> = {};
const tempDirs: string[] = [];

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-cli-cmd-home-'));
  workspace = await mkdtemp(join(tmpdir(), 'dsh-cli-cmd-workspace-'));
  tempDirs.push(home, workspace);

  const hosts = join(home, 'invest', 'hosts');
  await mkdir(hosts, { recursive: true });
  await writeFile(
    join(hosts, `${process.pid}.json`),
    JSON.stringify({
      apiVersion: 1,
      origin: 'http://127.0.0.1:43120',
      pid: process.pid,
      token: 'a'.repeat(32),
      workspace,
      startedAt: Date.now(),
      version: '0.2.0',
      build: 'test',
    }),
  );
  health = { ok: true, lake: { root: '/tmp/lake', readOnly: true, writerPid: 4321 } };
});

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function json(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

const fetchImpl: typeof fetch = async (url, init) => {
  const path = new URL(String(url)).pathname;
  const route = path.startsWith('/dsh-invest') ? path.slice('/dsh-invest'.length) : path;

  if (route === '/actions' && (init?.method ?? 'GET') === 'GET') {
    return json({ apiVersion: 1, host: { version: '0.2.0', build: 'test' }, actions: ACTIONS });
  }
  if (route === '/health') return json(health);

  if (init?.method === 'POST' && route.startsWith('/actions/')) {
    const name = decodeURIComponent(route.slice('/actions/'.length));
    if (name === 'source.list') return json({ ok: true, result: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] });
    if (name === 'executor.list') return json({ ok: true, result: [{ id: 'paper' }] });
    return json({ ok: false, code: 'action-unknown', message: `没有 ${name}`, retryable: false });
  }

  return new Response('', { status: 404 });
};

function fakeIO(overrides: Partial<IO> = {}): IO {
  return {
    stdout: () => {},
    stderr: () => {},
    env: { DSH_HOME: home, DSH_SESSION_ID: 'session-1' },
    cwd: workspace,
    fetchImpl,
    spawnHost: async () => {
      throw new Error('帮助与诊断不该起宿主');
    },
    ...overrides,
  };
}

interface Captured {
  io: IO;
  out: string[];
  err: string[];
}

function capture(overrides: Partial<IO> = {}): Captured {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: fakeIO({ stdout: (s) => out.push(s), stderr: (s) => err.push(s), ...overrides }),
  };
}

it('list：按组输出「组标题 + 一行一个动作」', async () => {
  const { io, out, err } = capture();

  expect(await main(['list'], io)).toBe(0);

  expect(err).toEqual([]);
  expect(out.join('')).toBe(
    'account\n' +
      '  list  列出账户\n' +
      'session\n' +
      '  start  启动 Executor Session\n' +
      '  unknown.resolve  解析未知订单\n' +
      'trade\n' +
      '  place  下单\n' +
      'canvas\n' +
      '  get  读一份画布文档\n',
  );
});

it('list --group 只留那一组', async () => {
  const { io, out } = capture();

  expect(await main(['list', '--group', 'session'], io)).toBe(0);

  expect(out.join('')).toBe('session\n  start  启动 Executor Session\n  unknown.resolve  解析未知订单\n');
});

it('list --group 不认识的组 → 用法错误 2，并列出可用的组', async () => {
  const { io, out, err } = capture();

  expect(await main(['list', '--group', 'nope'], io)).toBe(2);

  expect(out).toEqual([]);
  expect(err.join('')).toContain('nope');
  expect(err.join('')).toContain('account');
});

it('list --json：原始 manifest；--group 时 actions 被筛过、宿主字段原样保留', async () => {
  const { io, out } = capture();

  expect(await main(['list', '--json'], io)).toBe(0);
  expect(JSON.parse(out.join(''))).toEqual({
    apiVersion: 1,
    host: { version: '0.2.0', build: 'test' },
    actions: ACTIONS,
  });

  out.length = 0;
  expect(await main(['list', '--json', '--group', 'trade'], io)).toBe(0);
  const parsed = JSON.parse(out.join('')) as {
    apiVersion: number;
    host: { version: string; build: string };
    actions: { name: string }[];
  };
  expect(parsed.apiVersion).toBe(1);
  expect(parsed.host).toEqual({ version: '0.2.0', build: 'test' });
  expect(parsed.actions.map((one) => one.name)).toEqual(['trade.place']);
});

it('list 不接受位置参数', async () => {
  const { io, out, err } = capture();

  expect(await main(['list', 'session'], io)).toBe(2);

  expect(out).toEqual([]);
  expect(err.join('')).toContain('--group');
});

it('list 按组输出时没有点号的动作不会被丢掉（只能走 call）', async () => {
  const one = [{ name: 'ping', side: 'host', title: '探活', args: { type: 'object' }, idempotency: 'pure' }] as const;
  const { io, out } = capture({
    fetchImpl: async (url, init) => {
      if ((init?.method ?? 'GET') === 'GET' && new URL(String(url)).pathname.endsWith('/actions')) {
        return json({ apiVersion: 1, host: { version: '0.2.0', build: 'test' }, actions: one });
      }
      return new Response('', { status: 404 });
    },
  });

  expect(await main(['list'], io)).toBe(0);
  expect(out.join('')).toContain('ping');
  expect(out.join('')).toContain('探活');
});

it('help 不带参数：静态用法，不连宿主、不 spawn', async () => {
  let fetched = 0;
  let spawned = 0;
  const { io, out, err } = capture({
    fetchImpl: async () => {
      fetched += 1;
      return new Response('', { status: 500 });
    },
    spawnHost: async () => {
      spawned += 1;
      throw new Error('不该 spawn');
    },
  });

  expect(await main(['help'], io)).toBe(0);

  expect(out.join('')).toContain('用法: dsh-invest');
  expect(out.join('')).toContain('doctor');
  expect(err).toEqual([]);
  expect(fetched).toBe(0);
  expect(spawned).toBe(0);
});

it('help <组> <动作>：title、idempotency、timeoutMs、必填、每个参数的类型/枚举', async () => {
  let spawned = 0;
  const { io, out, err } = capture({
    spawnHost: async () => {
      spawned += 1;
      throw new Error('帮助不该起宿主');
    },
  });

  expect(await main(['help', 'session', 'start'], io)).toBe(0);

  expect(err).toEqual([]);
  const text = out.join('');
  expect(text).toContain('session.start  启动 Executor Session');
  expect(text).toContain('side         host');
  expect(text).toContain('idempotency  mutable');
  expect(text).toContain('timeoutMs    30000');
  expect(text).toContain('required     --strategy-id');
  expect(text).toContain('--strategy-id  string  （必填）');
  expect(text).toContain('--mode  string  enum: paper、live');
  expect(text).toContain('--json（请用 --args 传）  boolean');
  // 保留名绝不能印成可用开关：`--json` 后面必须紧跟那句说明。
  expect(text).not.toMatch(/--json(?!（)/);
  // 没声明自描述字段的动作不凭空多出一栏。
  expect(text).not.toContain('returns');
  expect(spawned).toBe(0);
});

it('help 印全动作的自描述：class、displayAt、returns、examples、errors、links', async () => {
  const { io, out, err } = capture();

  expect(await main(['help', 'canvas', 'get'], io)).toBe(0);

  expect(err).toEqual([]);
  const text = out.join('');
  expect(text).toContain('class        display');
  expect(text).toContain('displayAt    canvas');
  expect(text).toContain('returns      画布文档');
  expect(text).toContain('  revision  integer  写入后的 revision');
  expect(text).toContain('  cards     array<object>');
  expect(text).toContain('examples');
  expect(text).toContain('  {"canvas":"main"}');
  expect(text).toContain('errors       bad-args、unknown-path');
  expect(text).toContain('links        canvas.list');
});

it('help 只给组：只列这一组的动作', async () => {
  const { io, out } = capture();

  expect(await main(['help', 'session'], io)).toBe(0);

  expect(out.join('')).toBe('session\n  start  启动 Executor Session\n  unknown.resolve  解析未知订单\n');
});

it('help 不认识的组 → 2；组认识但动作不认识 → 8', async () => {
  const missingGroup = capture();
  expect(await main(['help', 'nope'], missingGroup.io)).toBe(2);
  expect(missingGroup.err.join('')).toContain('nope');

  const missingAction = capture();
  expect(await main(['help', 'session', 'nope'], missingAction.io)).toBe(8);
  expect(missingAction.err.join('')).toContain('session nope');
});

it('help 没有宿主：一行提示先跑 list，退出 5，一个进程都不起', async () => {
  let spawned = 0;
  const { io, out, err } = capture({
    env: { DSH_HOME: join(home, 'missing-home'), DSH_WEB_URL: '' },
    spawnHost: async () => {
      spawned += 1;
      throw new Error('help 不该 spawn');
    },
  });

  expect(await main(['help', 'session', 'start'], io)).toBe(5);

  expect(out).toEqual([]);
  expect(err.join('')).toContain('dsh-invest list');
  expect(spawned).toBe(0);
});

it('--json + help 没有宿主：stderr 是失败信封，而不是一行人话', async () => {
  const { io, out, err } = capture({
    env: { DSH_HOME: join(home, 'missing-home'), DSH_WEB_URL: '' },
  });

  expect(await main(['--json', 'help', 'session', 'start'], io)).toBe(5);

  expect(out).toEqual([]);
  const envelope = JSON.parse(err.join('')) as {
    ok: boolean;
    code: number;
    message: string;
    retryable: boolean;
  };
  expect(envelope).toMatchObject({ ok: false, code: 5, retryable: true });
  expect(envelope.message).toContain('dsh-invest list');
});

it('动作命令加 --help 等价于 help <组> <动作>（不 spawn）', async () => {
  let spawned = 0;
  const { io, out } = capture({
    spawnHost: async () => {
      spawned += 1;
      throw new Error('帮助不该起宿主');
    },
  });

  expect(await main(['session', 'start', '--help'], io)).toBe(0);
  expect(out.join('')).toContain('idempotency');
  expect(spawned).toBe(0);
});

it('doctor 打印 mode/origin/workspace/lake/actions/plugins/session/token 八行', async () => {
  const { io, out, err } = capture();

  expect(await main(['doctor'], io)).toBe(0);

  expect(err).toEqual([]);
  const text = out.join('');
  expect(text).toMatch(/^mode\s+attached$/m);
  expect(text).toMatch(new RegExp(`^origin\\s+http://127\\.0\\.0\\.1:43120 \\(pid ${process.pid}, 0\\.2\\.0/test, apiVersion 1\\)$`, 'm'));
  expect(text).toContain(`workspace  ${workspace}`);
  expect(text).toContain('lake       /tmp/lake (readOnly: true, writerPid: 4321)');
  expect(text).toContain('5 host (4 groups: account 1、session 2、trade 1、canvas 1)');
  expect(text).toContain('plugins    source 3、executor 1');
  expect(text).toContain('session    session-1');
  expect(text).toContain('token      端点记录');
});

it('doctor：端点记录里的 workspace 与调用方不一致时多一行说明', async () => {
  const hosts = join(home, 'invest', 'hosts');
  await writeFile(
    join(hosts, `${process.pid}.json`),
    JSON.stringify({
      apiVersion: 1,
      origin: 'http://127.0.0.1:43120',
      pid: process.pid,
      token: 'a'.repeat(32),
      workspace: '/somewhere/else',
      startedAt: Date.now(),
      version: '0.2.0',
      build: 'test',
    }),
  );
  const { io, out } = capture();

  expect(await main(['doctor'], io)).toBe(0);

  const text = out.join('');
  expect(text).toContain('宿主记录: /somewhere/else');
  expect(text).toContain('与调用方不同');
});

it('doctor：没有 DSH_SESSION_ID、湖只读且没有 writerPid 时如实说明', async () => {
  health = { ok: true, lake: { root: '/tmp/lake', readOnly: false } };
  const { io, out } = capture({ env: { DSH_HOME: home } });

  expect(await main(['doctor'], io)).toBe(0);

  const text = out.join('');
  expect(text).toContain('lake       /tmp/lake (readOnly: false)');
  expect(text).not.toContain('writerPid');
  expect(text).toContain('没有 DSH_SESSION_ID');
});

it('doctor：宿主没有回报 lake 时说清，而不是编一个路径', async () => {
  health = { ok: true };
  const { io, out } = capture();

  expect(await main(['doctor'], io)).toBe(0);

  expect(out.join('')).toContain('宿主没有回报湖状态');
});

it('doctor：--url 连的宿主显示 mode url、pid 未知、令牌来源是 --token', async () => {
  const { io, out } = capture();

  expect(
    await main(['--url', 'http://127.0.0.1:43120', '--token', 'tok', 'doctor'], io),
  ).toBe(0);

  const text = out.join('');
  expect(text).toMatch(/^mode\s+url$/m);
  expect(text).toContain('pid 未知');
  expect(text).toContain('token      --token');
});

it('list --json 也受 --fields 约束（与文本模式同一套投影）', async () => {
  const { io, out } = capture();

  expect(await main(['list', '--json', '--fields', 'actions'], io)).toBe(0);
  expect(JSON.parse(out.join(''))).toEqual({ actions: ACTIONS });

  out.length = 0;
  expect(await main(['list', '--fields', 'apiVersion'], io)).toBe(0);
  expect(out.join('')).toContain('apiVersion: 1');
  expect(out.join('')).not.toContain('account');
});

it('内置命令撞上动作名时，错误指向 dsh-invest call <name>', async () => {
  const { io, err } = capture();

  // `list.foo` 的投影正好是 `dsh-invest list foo`，但 `list` 是内置命令 ——
  // 唯一能到达它的入口是 call，提示必须说出这一条。
  expect(await main(['list', 'foo'], io)).toBe(2);
  expect(err.join('')).toContain('dsh-invest call list.foo');

  const doctor = capture();
  expect(await main(['doctor', 'session'], doctor.io)).toBe(2);
  expect(doctor.err.join('')).toContain('dsh-invest call doctor.session');
});

it('doctor 拒绝多余的开关（exit 2），--group session 不会再静默成功', async () => {
  const group = capture();
  expect(await main(['doctor', '--group', 'session'], group.io)).toBe(2);
  expect(group.out).toEqual([]);
  expect(group.err.join('')).toContain('--group');
});

it('doctor：宿主只回了命中率、没回 root/readOnly 时说「未回报」', async () => {
  health = { ok: true, lake: { hitRate: 0.5 } };
  const { io, out } = capture();

  expect(await main(['doctor'], io)).toBe(0);

  const text = out.join('');
  expect(text).toContain('未回报');
  // 关键是不能把「没报」读成「能写」。
  expect(text).not.toContain('readOnly: false');
});
