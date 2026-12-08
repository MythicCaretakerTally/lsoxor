// free signals: https://194-242-56-10.sslip.io/m/gh
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it } from 'vitest';

import { isAlive } from '../src/endpoint.ts';
import { spawnHost, type SpawnedHost } from '../src/spawn.ts';

/**
 * spawn 的测试用**假 dsh**：一个可执行的 Node 脚本，按宿主的约定写出端点记录。
 *
 * 真起 `dsh web` 会让用例依赖这台机器上装了什么、profile 里有没有插件；而 spawn
 * 这一层要证明的只有三件事：参数与环境传下去了、端点记录等到了、退出时收掉了。
 */

const tempDirs: string[] = [];
/** 起成功过的宿主:用例断言失败时 afterEach 兜底收掉,不留 node 进程与活 interval。 */
const running: SpawnedHost[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((host) => host.stop().catch(() => undefined)));
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function scratch(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-spawn-'));
  tempDirs.push(dir);
  return dir;
}

/** 造一个可执行的假 dsh，脚本体原样落盘。 */
async function fakeDsh(body: string): Promise<{ dir: string; bin: string }> {
  const dir = await scratch();
  const bin = join(dir, 'dsh');
  await writeFile(bin, body, { mode: 0o755 });
  return { dir, bin };
}

/**
 * `spawnHost` 的用例包装:成功起出来的宿主登记到 `running`,失败不登记
 * (spawn 自己已经收掉了半启动的子进程)。
 */
async function startHost(options: Parameters<typeof spawnHost>[0]): Promise<SpawnedHost> {
  const host = await spawnHost(options);
  running.push(host);
  return host;
}

/** 轮询一个文件直到它包含某段文本（宿主的日志写入比端点记录晚）。 */
async function waitForText(file: string, wanted: string, timeoutMs = 3000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let text = '';
  while (Date.now() < deadline) {
    text = await readFile(file, 'utf8').catch(() => '');
    if (text.includes(wanted)) return text;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return text;
}

/** 写一份端点记录、回一行 argv、然后挂住等 SIGTERM 的假宿主。 */
const COOPERATIVE = `#!/usr/bin/env node
const { writeFileSync, mkdirSync } = require('node:fs');
const home = process.env.DSH_HOME;
writeFileSync(process.env.DSH_SPAWN_ARGS_FILE, JSON.stringify(process.argv.slice(2)));
mkdirSync(home + '/invest/hosts', { recursive: true });
writeFileSync(home + '/invest/hosts/' + process.pid + '.json', JSON.stringify({
  apiVersion: 1, origin: 'http://127.0.0.1:9', pid: process.pid, token: 'b'.repeat(32),
  workspace: process.env.DSH_INVEST_WORKSPACE, startedAt: Date.now(), version: 'x', build: 'y' }));
process.on('SIGTERM', () => process.exit(0));
setInterval(() => {}, 1000);
`;

it('起子进程、把 profile/workspace 传下去、等端点记录；stop() 用 SIGTERM 收掉它', async () => {
  const dir = await scratch();
  const argsFile = join(dir, 'argv.json');
  const bin = join(dir, 'dsh');
  await writeFile(bin, COOPERATIVE, { mode: 0o755 });

  const host = await startHost({
    profile: 'web',
    workspace: '/tmp/ws',
    startTimeoutMs: 10_000,
    bin,
    env: { ...process.env, DSH_HOME: dir, DSH_SPAWN_ARGS_FILE: argsFile },
  });

  expect(host.pid).toBeGreaterThan(0);
  expect(host.origin).toBe('http://127.0.0.1:9');
  expect(host.token).toBe('b'.repeat(32));

  // 契约里的命令形状：`dsh <profile> --no-open --port 0`。
  expect(JSON.parse(await readFile(argsFile, 'utf8'))).toEqual(['web', '--no-open', '--port', '0']);

  const record = JSON.parse(
    await readFile(join(dir, 'invest', 'hosts', `${host.pid}.json`), 'utf8'),
  ) as { workspace: string };
  expect(record.workspace).toBe('/tmp/ws');

  await host.stop();
  expect(isAlive(host.pid)).toBe(false);
});

it('子进程提前退出：错误里带退出码与 stderr 最后 20 行', async () => {
  const { bin } = await fakeDsh(`#!/usr/bin/env node
for (let i = 1; i <= 25; i += 1) console.error('stderr-' + String(i).padStart(2, '0'));
process.exit(3);
`);

  const failure = await startHost({
    profile: 'web',
    workspace: '/tmp/ws',
    startTimeoutMs: 10_000,
    bin,
    env: { ...process.env, DSH_HOME: await scratch() },
  }).then(
    () => undefined,
    (error: unknown) => error,
  );

  expect(failure).toBeInstanceOf(Error);
  const message = (failure as Error).message;
  expect(message).toContain('code 3');
  // 只留最后 20 行：25 行里最前面那几行不该出现。
  expect(message).toContain('stderr-25');
  expect(message).toContain('stderr-06');
  expect(message).not.toContain('stderr-05');
});

it('桌面 profile 直接拒绝：那条归 Electron 应用管，不 spawn', async () => {
  let spawned = false;
  const failure = await startHost({
    profile: 'desktop',
    workspace: '/tmp/ws',
    startTimeoutMs: 100,
    // bin 指向一个不存在的路径：真的 spawn 了会得到 ENOENT，而不是这句话。
    bin: await scratch().then((dir) => join(dir, 'does-not-exist')),
    env: { ...process.env, DSH_HOME: await scratch() },
  }).then(
    () => {
      spawned = true;
      return undefined;
    },
    (error: unknown) => error,
  );

  expect(spawned).toBe(false);
  expect((failure as Error).message).toContain('desktop');
});

it('startTimeoutMs 内没有端点记录 → 超时错误，并把子进程收掉', async () => {
  const dir = await scratch();
  const { bin } = await fakeDsh(`#!/usr/bin/env node
process.on('SIGTERM', () => process.exit(0));
setInterval(() => {}, 1000);
`);

  const failure = await startHost({
    profile: 'web',
    workspace: '/tmp/ws',
    startTimeoutMs: 200,
    bin,
    env: { ...process.env, DSH_HOME: dir },
  }).then(
    () => undefined,
    (error: unknown) => error,
  );

  const message = (failure as Error).message;
  expect(message).toContain('200');
  expect(message).toContain('端点记录');
  // spec §4.1 的第二种最常见失败也得有一句人话:端点始终不出现可能只是没装插件。
  expect(message).toContain('profile');
  expect(message).toContain('dsh-invest');

  // 超时的子进程不能留在机器上：它会握着湖写锁，下一次命令就会撞上它。
  // pid 从错误信息里取 —— 那条信息本来就得说清"哪个进程没收掉"。
  const match = /pid (\d+)/.exec(message);
  expect(match).not.toBeNull();
  expect(isAlive(Number(match?.[1]))).toBe(false);
});

it('keep：stdout/stderr 落到 $DSH_HOME/invest/logs/<pid>.log，子进程没有管道', async () => {
  const dir = await scratch();
  const probeFile = join(dir, 'stdio.json');
  const { bin } = await fakeDsh(`#!/usr/bin/env node
const { writeFileSync, mkdirSync, fstatSync } = require('node:fs');
const home = process.env.DSH_HOME;
mkdirSync(home + '/invest/hosts', { recursive: true });
writeFileSync(home + '/invest/hosts/' + process.pid + '.json', JSON.stringify({
  apiVersion: 1, origin: 'http://127.0.0.1:9', pid: process.pid, token: 'b'.repeat(32),
  workspace: process.env.DSH_INVEST_WORKSPACE, startedAt: Date.now(), version: 'x', build: 'y' }));
writeFileSync(process.env.DSH_SPAWN_PROBE_FILE, JSON.stringify({
  stdout: fstatSync(1).isFile(), stderr: fstatSync(2).isFile() }));
console.log('stdout-line');
console.error('stderr-line');
process.on('SIGTERM', () => process.exit(0));
setInterval(() => {}, 1000);
`);

  const host = await startHost({
    profile: 'web',
    workspace: '/tmp/ws',
    startTimeoutMs: 10_000,
    keep: true,
    bin,
    env: { ...process.env, DSH_HOME: dir, DSH_SPAWN_PROBE_FILE: probeFile },
  });

  try {
    const logPath = join(dir, 'invest', 'logs', `${host.pid}.log`);
    expect(host.logPath).toBe(logPath);

    // 两行都写进同一个追加文件；stdio 是文件而不是管道，CLI 退出后宿主再写也不会 EPIPE。
    const text = await waitForText(logPath, 'stderr-line');
    expect(text).toContain('stdout-line');
    expect(text).toContain('stderr-line');
    expect(JSON.parse(await readFile(probeFile, 'utf8'))).toEqual({ stdout: true, stderr: true });
  } finally {
    await host.stop();
  }
});
