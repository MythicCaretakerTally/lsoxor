// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { resolve } from 'node:path';

import { connect, HostError, type HostClient, type HostConnection } from './client.ts';
import { discover, type DiscoveryOptions, type SpawnHost } from './discover.ts';
import { EXIT } from './exit.ts';
import type { GlobalFlags } from './flags.ts';
import { renderJson } from './render.ts';
import { spawnHost as spawnRealHost } from './spawn.ts';

/**
 * 命令共用的连接层：找到宿主、连上它、结束这次连接。
 *
 * 单独一个模块是为了让 `commands.ts` 与 `main.ts` 都只朝这一个方向 import
 * （main → commands → attach），没有运行期的循环依赖。
 *
 * @module dsh-invest-cli/attach
 */

/**
 * CLI 与进程世界的接缝。全部从外部注入:用例因此不需要真终端、真环境变量、
 * 真工作目录,也不需要真宿主。
 */
export interface IO {
  stdout(s: string): void;
  stderr(s: string): void;
  env: NodeJS.ProcessEnv;
  cwd: string;
  /** 替换网络层。只为测试注入；生产路径用全局 fetch。 */
  fetchImpl?: typeof fetch;
  /** 替换 spawn。缺省用 `spawn.ts` 的真实现。 */
  spawnHost?: SpawnHost;
}

/** 一次连上的宿主，以及结束这次连接的唯一方式。 */
export interface Attached {
  client: HostClient;
  connection: HostConnection;
  /** 自起的宿主的 pid；连上的宿主只有端点记录里那个（没有记录就没有）。 */
  pid?: number;
  /**
   * 关客户端；自起的宿主（且没有 `--keep`）在这里停掉。
   *
   * 必须放进 `finally`：命令失败时更要收掉 —— 半死的自起宿主会握着湖写锁。
   */
  finish(): Promise<void>;
}

export type AttachResult = ({ ok: true } & Attached) | { ok: false; code: number; message: string };

/**
 * 发现并连上。
 *
 * `allowSpawn=false` 用于两处：令牌换代时的重新发现（一个 403 不该顺手再起一个
 * 宿主进程），以及 `help`（打印帮助不该起进程）。
 */
export async function attach(
  globals: GlobalFlags,
  io: IO,
  workspace: string,
  options: { allowSpawn?: boolean } = {},
): Promise<AttachResult> {
  const allowSpawn = options.allowSpawn ?? true;
  const found = await discover(discoveryOptions(globals, io, workspace, allowSpawn));
  if (!found.ok) return found;

  const client = connect(found.connection, {
    ...(io.fetchImpl === undefined ? {} : { fetchImpl: io.fetchImpl }),
    ...(globals.timeoutMs === undefined ? {} : { timeoutMs: globals.timeoutMs }),
    rediscover: async () => {
      const again = await discover(discoveryOptions(globals, io, workspace, false));
      return again.ok ? again.connection : undefined;
    },
  });

  /*
   * 自起的宿主在命令期间是**这个进程的责任**。只靠 `finally` 不够：Ctrl-C / SIGTERM
   * 不会等 finally 跑完，进程一死宿主就成了孤儿，握着湖写锁 —— 下一条命令会看到 7
   * 并得到「升级 dsh-invest」这条误导的建议。所以命令期间挂上信号监听，
   * 正常结束（或失败）时由 `finish` 摘掉。
   *
   * `--keep` 的宿主不归这次命令收，没有可摘的东西，也就不装监听。
   */
  const releaseSignals =
    found.stop === undefined || globals.keep ? (): void => {} : guardSignals(found.stop);

  return {
    ok: true,
    client,
    connection: found.connection,
    ...(found.pid === undefined ? {} : { pid: found.pid }),
    async finish(): Promise<void> {
      releaseSignals();
      await client.close();
      if (found.stop === undefined) return;
      if (globals.keep) {
        // `--keep` 的宿主是**短命的采样器**：它随自己存活，不随 CLI。用户要知道
        // 它还在跑、pid，以及日志在哪（它的 stdout/stderr 已经不在管道上了）。
        const log = found.logPath === undefined ? '' : `日志：${found.logPath}`;
        io.stderr(
          `本次启动的宿主（pid ${found.pid ?? '未知'}）继续运行中：--keep 让它不随 CLI 退出。${log}\n`,
        );
        return;
      }
      await found.stop();
    },
  };
}

/** 进程信号 → 退出码（128 + 信号编号的惯例）。 */
const STOP_SIGNALS: readonly { signal: NodeJS.Signals; code: number }[] = [
  { signal: 'SIGHUP', code: 129 },
  { signal: 'SIGINT', code: 130 },
  { signal: 'SIGTERM', code: 143 },
];

/**
 * 命令期间收到终止信号：先把自起的宿主收掉，再按惯例退出。
 *
 * 返回的清理函数必须在正常结束时调用 —— 否则监听器会跨命令累积。
 */
function guardSignals(stop: () => Promise<void>): () => void {
  const handlers = STOP_SIGNALS.map(({ signal, code }) => {
    const handler = (): void => {
      // 信号处理函数必须是同步的；收进程与退出放进异步链，先等 stop 再退。
      void stop()
        .catch(() => undefined)
        .finally(() => {
          process.exit(code);
        });
    };
    process.once(signal, handler);
    return { signal, handler };
  });

  return () => {
    for (const { signal, handler } of handlers) process.removeListener(signal, handler);
  };
}

function discoveryOptions(
  globals: GlobalFlags,
  io: IO,
  workspace: string,
  allowSpawn: boolean,
): DiscoveryOptions {
  return {
    workspace,
    env: io.env,
    noSpawn: globals.noSpawn || !allowSpawn,
    profile: globals.profile,
    startTimeoutMs: globals.startTimeoutMs,
    keep: globals.keep,
    // 生产路径必须能自己起宿主；`io.spawnHost` 只是用例的替身。
    spawnHost: io.spawnHost ?? spawnRealHost,
    ...(globals.url === undefined ? {} : { url: globals.url }),
    ...(globals.token === undefined ? {} : { token: globals.token }),
    ...(globals.endpoint === undefined ? {} : { endpoint: globals.endpoint }),
    ...(io.fetchImpl === undefined ? {} : { fetchImpl: io.fetchImpl }),
  };
}

/** 本次要写进哪个工作区：`--workspace` 相对 `cwd` 解析；否则就是 cwd 本身。 */
export function workspaceOf(globals: GlobalFlags, io: IO): string {
  return globals.workspace === undefined
    ? resolve(io.cwd)
    : resolve(io.cwd, globals.workspace);
}

/**
 * 所有失败的唯一出口。
 *
 * 文本模式一行人话；`--json` 一个机器可读信封。连接层的失败（没有宿主、连不上、
 * 令牌不对）正是脚本最常遇到的一类，把信封只留给 wire 失败会让 `--json` 在最
 * 需要它的时候不可解析。
 *
 * 信封里的 `code`：wire 失败保留宿主给的字符串码（`options.code`），其余用退出码
 * —— 这类失败没有宿主码，退出码就是最稳的分类。`retryable` 缺省时按"重试一次
 * 有没有可能成功"推：只有 unreachable（5）是。
 */
export function fail(
  io: IO,
  globals: Pick<GlobalFlags, 'json'>,
  exitCode: number,
  message: string,
  options: { code?: string; retryable?: boolean } = {},
): number {
  const retryable = options.retryable ?? exitCode === EXIT.unreachable;
  io.stderr(
    globals.json
      ? `${renderJson({ ok: false, code: options.code ?? exitCode, message, retryable })}\n`
      : `${message}\n`,
  );
  return exitCode;
}

/** `HostError` 的四类失败各自对应一个退出码；其它异常是 CLI 自己的 bug → 1。 */
export function reportError(error: unknown, io: IO, globals: GlobalFlags): number {
  if (error instanceof HostError) {
    return fail(io, globals, hostErrorExitCode(error.kind), error.message);
  }
  return fail(io, globals, EXIT.internal, error instanceof Error ? error.message : String(error));
}

function hostErrorExitCode(kind: HostError['kind']): number {
  switch (kind) {
    case 'unreachable':
      return EXIT.unreachable;
    case 'auth':
      return EXIT.auth;
    case 'incompatible':
      return EXIT.incompatible;
    case 'http':
      return EXIT.internal;
    default:
      return EXIT.internal;
  }
}
