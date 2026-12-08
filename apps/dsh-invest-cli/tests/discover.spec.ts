// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { EndpointRecord } from 'dsh-invest';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { discover, type DiscoveryOptions } from '../src/discover.ts';
import { SpawnError } from '../src/spawn.ts';

/** 比任何内核允许的 pid 都大：`kill(pid, 0)` 必然失败，用例不依赖机器状态。 */
const DEAD_PID = 2_147_483_646;

const tempDirs: string[] = [];
let home = '';
let workspace = '';

/*
 * 每个用例一个空 home 与一个空工作区。发现路径第 6 步会去这两处读湖写锁，
 * 而开发机上通常真有宿主在跑（桌面 App 就握着写锁）—— 不隔离的话，
 * "什么都没有 → code 5" 会随开发机状态时红时绿。
 */
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-cli-home-'));
  workspace = await mkdtemp(join(tmpdir(), 'dsh-cli-workspace-'));
  tempDirs.push(home, workspace);
});

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function record(overrides: Partial<EndpointRecord> = {}): EndpointRecord {
  return {
    apiVersion: 1,
    origin: 'http://127.0.0.1:43120',
    // 文件名不参与读取，所以多条记录可以共用「本进程」这个活 pid。
    pid: process.pid,
    token: 'a'.repeat(32),
    workspace,
    startedAt: 1,
    version: '0.2.0',
    build: 'test',
    ...overrides,
  };
}

async function endpointDirWith(records: readonly EndpointRecord[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-cli-endpoints-'));
  tempDirs.push(dir);
  for (const [index, item] of records.entries()) {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${index}.json`), JSON.stringify(item));
  }
  return dir;
}

function options(overrides: Partial<DiscoveryOptions> = {}): DiscoveryOptions {
  return {
    workspace,
    env: { DSH_HOME: home },
    noSpawn: true,
    profile: 'web',
    startTimeoutMs: 10,
    ...overrides,
  };
}

function manifestResponse(): Response {
  return new Response(
    JSON.stringify({ apiVersion: 1, host: { version: '0.2.0', build: 'test' }, actions: [] }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

const unreachableFetch: typeof fetch = async () => {
  throw new TypeError('fetch failed');
};

it('pid 已死的端点记录被跳过，且根本不为它发请求', async () => {
  const dir = await endpointDirWith([record({ pid: DEAD_PID, origin: 'http://127.0.0.1:1' })]);
  let calls = 0;
  const found = await discover(
    options({
      endpointDir: dir,
      fetchImpl: async () => {
        calls += 1;
        return manifestResponse();
      },
    }),
  );

  expect(calls).toBe(0);
  expect(found).toMatchObject({ ok: false, code: 5 });
});

it('workspace 匹配的记录优先于更新的其它工作区记录', async () => {
  const matching = record({ origin: 'http://127.0.0.1:1111', workspace, startedAt: 10 });
  const other = record({ origin: 'http://127.0.0.1:2222', workspace: '/somewhere/else', startedAt: 999 });
  const dir = await endpointDirWith([other, matching]);
  const probed: string[] = [];

  const found = await discover(
    options({
      endpointDir: dir,
      fetchImpl: async (url) => {
        probed.push(String(url));
        return manifestResponse();
      },
    }),
  );

  expect(found).toMatchObject({
    ok: true,
    connection: { origin: 'http://127.0.0.1:1111', mode: 'file' },
  });
  if (found.ok) expect(found.connection.record?.startedAt).toBe(10);
  expect(probed[0]).toContain('127.0.0.1:1111');
});

it('同一个 workspace 里取 startedAt 最新的', async () => {
  const older = record({ origin: 'http://127.0.0.1:1111', startedAt: 10 });
  const newer = record({ origin: 'http://127.0.0.1:2222', startedAt: 20 });
  const dir = await endpointDirWith([older, newer]);

  const found = await discover(
    options({ endpointDir: dir, fetchImpl: async () => manifestResponse() }),
  );

  expect(found).toMatchObject({
    ok: true,
    connection: { origin: 'http://127.0.0.1:2222', mode: 'file' },
  });
});

it('desktop profile 不能 spawn：用法错误 2，不是「起不来」5', async () => {
  const dir = await endpointDirWith([]);
  const found = await discover(
    options({
      endpointDir: dir,
      fetchImpl: unreachableFetch,
      noSpawn: false,
      spawnHost: async () => {
        throw new SpawnError('unsupported-profile', 'desktop profile 由 Electron 应用独占管理');
      },
    }),
  );

  expect(found).toMatchObject({ ok: false, code: 2 });
  if (!found.ok) expect(found.message).toContain('desktop');
});

it('连上的宿主没有 stop：只有自己起的才允许停（绝不杀用户的 GUI）', async () => {
  const dir = await endpointDirWith([record({ origin: 'http://127.0.0.1:1111' })]);
  const found = await discover(
    options({ endpointDir: dir, fetchImpl: async () => manifestResponse() }),
  );

  expect(found).toMatchObject({ ok: true, connection: { mode: 'file' } });
  if (found.ok) {
    expect(found.stop).toBeUndefined();
    expect(found.pid).toBeUndefined();
  }
});

it('探测失败的记录换下一条，第一条成功的赢', async () => {
  const first = record({ origin: 'http://127.0.0.1:1111', startedAt: 20 });
  const second = record({ origin: 'http://127.0.0.1:2222', startedAt: 10 });
  const dir = await endpointDirWith([first, second]);
  const tried: string[] = [];

  const found = await discover(
    options({
      endpointDir: dir,
      fetchImpl: async (url) => {
        tried.push(String(url));
        if (String(url).includes(':1111')) throw new TypeError('fetch failed');
        return manifestResponse();
      },
    }),
  );

  expect(found).toMatchObject({ ok: true, connection: { origin: 'http://127.0.0.1:2222' } });
  expect(tried).toHaveLength(2);
});

it('fetch 永不 resolve 的探测在 500ms 硬超时后放弃 → code 5', async () => {
  const dir = await endpointDirWith([record({ origin: 'http://127.0.0.1:1111' })]);
  const started = Date.now();

  const found = await discover(
    // 完全无视 signal 的 fetch：只靠 AbortSignal 会永远挂住，必须靠竞速计时器。
    options({ endpointDir: dir, fetchImpl: () => new Promise<Response>(() => {}) }),
  );

  expect(found).toEqual({ ok: false, code: 5, message: '没有找到宿主' });
  // 500ms 上限 + 余量；上限没生效时这里会是超时/挂死，而不是 2s 内返回。
  expect(Date.now() - started).toBeLessThan(2000);
});

it('永不 resolve 的那条记录不挡下一条：超时后继续探测', async () => {
  const hanging = record({ origin: 'http://127.0.0.1:1111', startedAt: 20 });
  const good = record({ origin: 'http://127.0.0.1:2222', startedAt: 10 });
  const dir = await endpointDirWith([hanging, good]);
  const started = Date.now();

  const found = await discover(
    options({
      endpointDir: dir,
      fetchImpl: (url) =>
        String(url).includes(':1111')
          ? new Promise<Response>(() => {})
          : Promise.resolve(manifestResponse()),
    }),
  );

  expect(found).toMatchObject({ ok: true, connection: { origin: 'http://127.0.0.1:2222' } });
  expect(Date.now() - started).toBeLessThan(2000);
});

it('DSH_WEB_URL 通 → 有宿主在跑但没有端点记录，退出 7 并提示升级', async () => {
  const dir = await endpointDirWith([]);
  const probed: string[] = [];

  const found = await discover(
    options({
      endpointDir: dir,
      env: { DSH_HOME: home, DSH_WEB_URL: 'http://127.0.0.1:52382' },
      fetchImpl: async (url) => {
        probed.push(String(url));
        return new Response('{}', { status: 200 });
      },
    }),
  );

  expect(found).toMatchObject({ ok: false, code: 7 });
  if (!found.ok) expect(found.message).toContain('升级');
  expect(probed).toEqual(['http://127.0.0.1:52382/dsh-invest/health']);
});

it('DSH_WEB_URL 不通就继续往下走，最后 code 5「没有找到宿主」', async () => {
  const dir = await endpointDirWith([]);

  const found = await discover(
    options({ endpointDir: dir, env: { DSH_HOME: home, DSH_WEB_URL: 'http://127.0.0.1:52382' }, fetchImpl: unreachableFetch }),
  );

  expect(found).toEqual({ ok: false, code: 5, message: '没有找到宿主' });
});

it('什么都没有 → code 5「没有找到宿主」', async () => {
  const dir = await endpointDirWith([]);

  const found = await discover(options({ endpointDir: dir, fetchImpl: unreachableFetch }));

  expect(found).toEqual({ ok: false, code: 5, message: '没有找到宿主' });
});

it('--url 排在最前，不探活也不读端点目录', async () => {
  let calls = 0;
  const found = await discover(
    options({
      url: 'http://127.0.0.1:7777',
      token: 'tok',
      endpointDir: '/nonexistent/should/not/be/read',
      fetchImpl: async () => {
        calls += 1;
        return manifestResponse();
      },
    }),
  );

  expect(found).toEqual({
    ok: true,
    connection: { origin: 'http://127.0.0.1:7777', token: 'tok', mode: 'url' },
  });
  expect(calls).toBe(0);
});

it('DSH_INVEST_URL / DSH_INVEST_TOKEN 在 --url 之后、--endpoint 之前', async () => {
  const found = await discover(
    options({
      env: { DSH_HOME: home, DSH_INVEST_URL: 'http://127.0.0.1:8888', DSH_INVEST_TOKEN: 'env-token' },
      endpointDir: '/nonexistent',
      fetchImpl: unreachableFetch,
    }),
  );

  expect(found).toEqual({
    ok: true,
    connection: { origin: 'http://127.0.0.1:8888', token: 'env-token', mode: 'env' },
  });
});

it('--endpoint 文件直接读，不探活', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-cli-endpoint-file-'));
  tempDirs.push(dir);
  const file = join(dir, 'host.json');
  const saved = record({ origin: 'http://127.0.0.1:9999', token: 'file-token' });
  await writeFile(file, JSON.stringify(saved));

  const found = await discover(options({ endpoint: file, fetchImpl: unreachableFetch }));

  expect(found).toMatchObject({
    ok: true,
    connection: { origin: 'http://127.0.0.1:9999', token: 'file-token', mode: 'file' },
  });
  if (found.ok) expect(found.connection.record?.pid).toBe(process.pid);
});

it('坏掉的 --endpoint 文件报 code 5 并说清是哪一份', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-cli-endpoint-file-'));
  tempDirs.push(dir);
  const file = join(dir, 'broken.json');
  await writeFile(file, 'not json');

  const found = await discover(options({ endpoint: file, fetchImpl: unreachableFetch }));

  expect(found).toMatchObject({ ok: false, code: 5 });
  if (!found.ok) expect(found.message).toContain('broken.json');
});
