import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { discover, type DiscoveryOptions, type DiscoveryResult } from '../src/discover.ts';
import { lakeLockPaths, liveWriter } from '../src/sentinel.ts';

/**
 * 湖写锁哨兵。
 *
 * 它挡的是"没有端点记录的旧宿主"：认不出它的时候宁可退出 7，也不能 spawn 第二个
 * 宿主去抢湖写锁。判据有两条，缺一不可：
 * - 只有 ESRCH 才算死（与湖自己的锁一致），所以注入的 `alive` 只在**语义**上替代 kill；
 * - 两条候选路径（`$DSH_HOME` 与 workspace）都要看，湖根本来就可能落在任一边。
 */

/** 比任何内核允许的 pid 都大：默认 kill 判据必然 ESRCH，用例不依赖机器状态。 */
const DEAD_PID = 2_147_483_646;

const tempDirs: string[] = [];
let home = '';
let workspace = '';

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'dsh-cli-sentinel-home-'));
  workspace = await mkdtemp(join(tmpdir(), 'dsh-cli-sentinel-ws-'));
  tempDirs.push(home, workspace);
});

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function lockOf(pid: number): string {
  return JSON.stringify({ pid, at: Date.now() });
}

async function writeLock(dir: string, content: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  const path = join(dir, '.writer.lock');
  await writeFile(path, content);
  return path;
}

/** 全局 home 下的湖写锁（`$DSH_HOME/invest/lake/.writer.lock`）。 */
function homeLock(content: string): Promise<string> {
  return writeLock(join(home, 'invest', 'lake'), content);
}

/** 工作区里的湖写锁（`<workspace>/.dsh/invest/lake/.writer.lock`）。 */
function workspaceLock(content: string): Promise<string> {
  return writeLock(join(workspace, '.dsh', 'invest', 'lake'), content);
}

const failingFetch: typeof fetch = async () => {
  throw new TypeError('fetch failed');
};

function options(overrides: Partial<DiscoveryOptions> = {}): DiscoveryOptions {
  return {
    workspace,
    env: { DSH_HOME: home },
    noSpawn: false,
    profile: 'web',
    startTimeoutMs: 10,
    fetchImpl: failingFetch,
    ...overrides,
  };
}

/** 失败断言要能直接读 message；写成 ok 时给一条比 TypeError 更清楚的失败。 */
function failureOf(result: DiscoveryResult): { code: number; message: string } {
  if (result.ok) throw new Error('预期发现失败，却连上了宿主');
  return result;
}

/** 起宿主的接缝：哨兵命中时它一次都不该被调用。 */
function spawnCounter(): { count: () => number; spawnHost: NonNullable<DiscoveryOptions['spawnHost']> } {
  let calls = 0;
  return {
    count: () => calls,
    spawnHost: async () => {
      calls += 1;
      throw new Error('不该 spawn');
    },
  };
}

it('lakeLockPaths：home 与 workspace 两条候选，home 在前', () => {
  expect(lakeLockPaths({ DSH_HOME: home }, workspace)).toEqual([
    join(home, 'invest', 'lake', '.writer.lock'),
    join(workspace, '.dsh', 'invest', 'lake', '.writer.lock'),
  ]);
});

it('lakeLockPaths：workspace 为空串时只剩 home（核心 lakeRoot 也跳过工作区分支）', () => {
  expect(lakeLockPaths({ DSH_HOME: home }, '')).toEqual([
    join(home, 'invest', 'lake', '.writer.lock'),
  ]);
});

it('默认判据用 kill(pid, 0)：本进程持有的锁就是活写者', async () => {
  const path = await homeLock(lockOf(process.pid));

  expect(await liveWriter({ DSH_HOME: home }, workspace)).toEqual({ pid: process.pid, path });
});

it('活着的写锁阻止 spawn：code 7、消息点名 pid，一个进程都不起', async () => {
  const pid = process.pid;
  await homeLock(lockOf(pid));
  const spawn = spawnCounter();

  const found = failureOf(await discover(options({ spawnHost: spawn.spawnHost })));

  expect(spawn.count()).toBe(0);
  expect(found.code).toBe(7);
  expect(found.message).toBe(
    `有一个宿主正在写这个湖（pid ${pid}），但它没有端点记录：升级 dsh-invest，或先退出它。`,
  );
});

it('home 没有活锁时看 workspace 的锁：湖根可能落在工作区', async () => {
  await homeLock(lockOf(DEAD_PID));
  const path = await workspaceLock(lockOf(process.pid));
  const spawn = spawnCounter();

  const found = failureOf(await discover(options({ spawnHost: spawn.spawnHost })));

  expect(spawn.count()).toBe(0);
  expect(found.code).toBe(7);
  expect(found.message).toContain(String(process.pid));
  expect(await liveWriter({ DSH_HOME: home }, workspace)).toEqual({ pid: process.pid, path });
});

it('已死 pid 的写锁不算数：注入判据与默认 kill 判据都判死', async () => {
  await homeLock(lockOf(DEAD_PID));

  expect(await liveWriter({ DSH_HOME: home }, workspace, () => false)).toBeUndefined();
  // 不注入判据：默认 process.kill 必须把死 pid 判成死，否则用户永远起不来第二个宿主。
  expect(await liveWriter({ DSH_HOME: home }, workspace)).toBeUndefined();
});

it('已死 pid 的写锁不阻止 spawn', async () => {
  await homeLock(lockOf(DEAD_PID));
  let spawned = 0;

  const found = await discover(
    options({
      spawnHost: async () => {
        spawned += 1;
        return {
          origin: 'http://127.0.0.1:9',
          token: 't',
          pid: process.pid,
          stop: async () => {},
        };
      },
    }),
  );

  expect(spawned).toBe(1);
  expect(found).toMatchObject({ ok: true, connection: { mode: 'spawned' } });
});

it('读不成 JSON 的写锁当没有写者：不崩，也不问存活', async () => {
  await homeLock('{"pid":');

  const alive = (pid: number): boolean => {
    throw new Error(`没有解析出 pid，不该探活 ${pid}`);
  };
  expect(await liveWriter({ DSH_HOME: home }, workspace, alive)).toBeUndefined();
});

it('pid 不是数字的写锁当没有写者', async () => {
  await homeLock(JSON.stringify({ pid: String(process.pid), at: 1 }));

  const alive = (pid: number): boolean => {
    throw new Error(`pid 不是数字，不该探活 ${pid}`);
  };
  expect(await liveWriter({ DSH_HOME: home }, workspace, alive)).toBeUndefined();
});

it('非正整数 pid 当没有写者：0 会被 kill 解释成进程组', async () => {
  await homeLock(lockOf(0));

  const alive = (pid: number): boolean => {
    throw new Error(`不该探活 ${pid}`);
  };
  expect(await liveWriter({ DSH_HOME: home }, workspace, alive)).toBeUndefined();
});

it('两条路径都没有写锁 → undefined', async () => {
  expect(await liveWriter({ DSH_HOME: home }, workspace)).toBeUndefined();
});
