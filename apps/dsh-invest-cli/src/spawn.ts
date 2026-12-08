// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { spawn, type ChildProcess, type StdioOptions } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { closeSync, mkdirSync, openSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { dshHome, readEndpoint } from './endpoint.ts';

/**
 * 没有宿主时自己起一个。
 *
 * 只做三件事：按宿主的约定拉起进程、等它写出端点记录、用完收掉。**只杀自己起的**
 * —— 连上的宿主可能是用户正开着的 GUI，那一条属于 `main` 的生命周期，不属于这里。
 *
 * @module dsh-invest-cli/spawn
 */

/** 轮询端点记录的间隔。宿主 listen 之后才写记录，50ms 的粒度足够。 */
const POLL_INTERVAL_MS = 50;
/** SIGTERM 之后等这么久再 SIGKILL。 */
const STOP_GRACE_MS = 5000;
/**
 * SIGKILL 之后仍等不到 exit 的兜底。
 *
 * 一个收不掉的子进程不能把 CLI 挂在这里：它的退出码对用户已经不重要了，
 * 而一个永远不退的命令会让人以为整个工具坏了。
 */
const KILL_GRACE_MS = 2000;
/** 失败时交代的 stderr 行数。多写会盖住实际错误。 */
const STDERR_TAIL_LINES = 20;

export type SpawnFailure = 'unsupported-profile' | 'spawn-failed' | 'exited' | 'timeout';

/** spawn 说得出原因的四种失败。`discover` 靠它区分「用法错」与「起不来」。 */
export class SpawnError extends Error {
  readonly kind: SpawnFailure;

  constructor(kind: SpawnFailure, message: string) {
    super(message);
    this.name = 'SpawnError';
    this.kind = kind;
  }
}

export interface SpawnHostOptions {
  /** DSH 的 profile 名。`web` 是默认值；`desktop` 由 Electron 应用独占。 */
  profile: string;
  /** 写进子进程的 `DSH_INVEST_WORKSPACE`；湖跟着它走。 */
  workspace: string;
  startTimeoutMs: number;
  env?: NodeJS.ProcessEnv;
  /** 覆盖 `dsh` 可执行文件。测试用假脚本；生产从 PATH 找。 */
  bin?: string;
  /**
   * `--keep`：宿主不随 CLI 退出，所以它的 stdout/stderr 必须离开管道。
   *
   * 管道读端在 CLI 退出时关闭，留下的宿主下一次写日志会拿到 EPIPE（Node 的
   * 未处理 'error' 事件会直接杀进程）。改写成追加文件，它就能活过父进程。
   */
  keep?: boolean;
}

export interface SpawnedHost {
  pid: number;
  origin: string;
  token: string;
  /** `keep` 时宿主日志的绝对路径；管道模式没有这一项。 */
  logPath?: string;
  /** SIGTERM → 等 5s → SIGKILL。已退出时立即返回。 */
  stop(): Promise<void>;
}

/**
 * 起一个宿主并等它写出 `hosts/<pid>.json`。
 *
 * 子进程的 pid 就是宿主 pid，所以不需要去猜哪个记录是新的 —— 路径直接算得出来。
 * 失败时尽量把宿主的 stderr 带出来：`dsh` 找不到、profile 里没装插件这两种最常见
 * 的失败，用户只能靠那几行自己判断。
 */
export async function spawnHost(options: SpawnHostOptions): Promise<SpawnedHost> {
  if (options.profile === 'desktop') {
    // 桌面的 profile 由 Electron 应用独占管理，CLI 起出来的那份没有窗口、也没有
    // 那套生命周期；让用户以为它等价于桌面应用，比直接拒绝更糟。
    throw new SpawnError(
      'unsupported-profile',
      'desktop profile 由 Electron 应用独占管理，CLI 不能启动它：用 --profile web，或打开桌面应用。',
    );
  }

  const env = { ...(options.env ?? process.env), DSH_INVEST_WORKSPACE: options.workspace };
  const bin = options.bin ?? 'dsh';
  const keep = options.keep === true;
  const log = keep ? openKeptLog(env) : undefined;

  const child = spawn(bin, [options.profile, '--no-open', '--port', '0'], {
    env,
    stdio: keptStdio(keep, log),
  });

  const tail = new StderrTail(STDERR_TAIL_LINES);
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk: string) => tail.push(chunk));
  // stdout 必须读掉：管道缓冲区满了之后，宿主的下一次 `console.log` 会卡在 write 上。
  child.stdout?.resume();

  let spawnError: Error | undefined;
  let closed: { code: number | null; signal: NodeJS.Signals | null } | undefined;
  child.once('error', (error) => {
    spawnError = error;
  });
  // 用 close 而不是 exit：exit 可能早于 stderr 读完，那会让错误信息少最后几行。
  child.once('close', (code, signal) => {
    closed = { code, signal };
  });

  let pid: number;
  /*
   * 起点必须在 `waitForPid` **之前**:那条等待自己也吃 `startTimeoutMs`,若起点
   * 取在它之后,总预算就变成两倍。
   */
  const startedAt = Date.now();
  /*
   * spawn 之后、端点记录出现之前,宿主还不归 `attach` 的信号守卫管。这个窗口里
   * 被杀,子进程必须当场 SIGKILL —— 它已经起来了,会握着湖写锁。成功交出宿主面
   * 之后摘下:此后由 `attach` 的守卫负责优雅收进程。
   */
  const releaseSignals = guardSignals(child);

  try {
    try {
      pid = await waitForPid(child, bin, options.startTimeoutMs);
    } catch (error) {
      // 没起成：父进程这份 fd 必须关掉，否则它会保活 CLI（`--keep` 时尤其致命）；
      // 空的临时日志也没有留下来的价值。
      closeLog(log);
      if (log !== undefined) rmSync(log.tempPath, { force: true });
      throw error;
    }
    // 子进程已经 dup 了 fd，父进程这份不再需要 —— 留着会让 `--keep` 的 CLI 退不出去。
    closeLog(log);
    // 日志名要带 pid，而 pid 是 spawn 之后才知道的，所以先写临时名再改名。
    const logPath = log === undefined ? undefined : finalizeLog(log, pid);
    const endpointFile = join(dshHome(env), 'invest', 'hosts', `${pid}.json`);

    for (;;) {
      const record = await readEndpoint(endpointFile);
      if (record !== undefined) {
        detach(child);
        return {
          pid,
          origin: record.origin,
          token: record.token,
          ...(logPath === undefined ? {} : { logPath }),
          stop: () => stop(child),
        };
      }

      if (spawnError !== undefined) {
        throw new SpawnError(
          'spawn-failed',
          `起不了宿主 ${bin}：${spawnError.message}（PATH 里有 dsh 吗？）${failureDetail(tail, logPath)}`,
        );
      }

      if (closed !== undefined) {
        throw new SpawnError(
          'exited',
          `宿主进程在写出端点记录之前退出了（${describeExit(closed)}）${failureDetail(tail, logPath)}`,
        );
      }

      if (Date.now() - startedAt >= options.startTimeoutMs) {
        // 起不来就收掉：一个半启动的宿主会握着湖写锁，下一条命令就会撞上它。
        await stop(child);
        throw new SpawnError(
          'timeout',
          `宿主（pid ${pid}）在 ${options.startTimeoutMs}ms 内没有写出端点记录：${endpointFile}`
            + `（首次加载插件可能较慢；若一直不出现，检查 profile 里是否装了 dsh-invest）`
            + `${failureDetail(tail, logPath)}`,
        );
      }

      await delay(POLL_INTERVAL_MS);
    }
  } finally {
    releaseSignals();
  }
}

interface KeptLog {
  /** 父进程持有的那一份 fd；spawn 之后立刻关掉。 */
  readonly fd: number;
  readonly dir: string;
  /** spawn 时还不知道 pid，先写临时名，pid 出来之后改名为 `<pid>.log`。 */
  readonly tempPath: string;
}

/**
 * `--keep` 的宿主日志：`$DSH_HOME/invest/logs/<pid>.log`，追加写、0600。
 *
 * 打不开就返回 undefined，调用方退化成 `ignore` —— 绝不能再退回管道：那正是
 * 「父进程退出后宿主下一次写日志就崩」的来源。
 */
function openKeptLog(env: NodeJS.ProcessEnv): KeptLog | undefined {
  const dir = join(dshHome(env), 'invest', 'logs');
  try {
    mkdirSync(dir, { recursive: true });
    const tempPath = join(dir, `.spawn-${process.pid}-${randomBytes(6).toString('hex')}.log`);
    return { fd: openSync(tempPath, 'a', 0o600), dir, tempPath };
  } catch {
    return undefined;
  }
}

function keptStdio(keep: boolean, log: KeptLog | undefined): StdioOptions {
  if (!keep) return ['ignore', 'pipe', 'pipe'];
  // 打不开日志时也**不用管道**：宁可不留输出，也不能留一个会 EPIPE 的宿主。
  const target = log?.fd ?? 'ignore';
  return ['ignore', target, target];
}

function closeLog(log: KeptLog | undefined): void {
  if (log === undefined) return;
  try {
    closeSync(log.fd);
  } catch {
    // 关不掉也没有补救动作：子进程的 dup 不受影响。
  }
}

/**
 * 把临时日志改成 `<pid>.log`。
 *
 * 改名发生在子进程已经把 fd dup 走之后；POSIX 上 fd 跟着 inode 走，所以宿主继续
 * 写的是同一份文件，只是名字对了。极端情况下改名失败就退回临时名 —— 日志还在，
 * 只是名字不漂亮。
 */
function finalizeLog(log: KeptLog, pid: number): string {
  const target = join(log.dir, `${pid}.log`);
  try {
    renameSync(log.tempPath, target);
    return target;
  } catch {
    return log.tempPath;
  }
}

/**
 * 失败的诊断信息：管道模式带 stderr 尾部；`--keep` 没有管道，改为指出日志文件
 * —— 那才是它唯一写过东西的地方。
 */
function failureDetail(tail: StderrTail, logPath: string | undefined): string {
  return logPath === undefined ? stderrBlock(tail) : `\n宿主日志：${logPath}`;
}

/**
 * 等 `spawn` 或 `error` 事件给出 pid。
 *
 * `spawn()` 同步返回时 pid 可能还是 undefined（ENOENT 的报错在下一个 tick），
 * 而生产路径恰好最常在这条路上失败 —— 没有 dsh 的机器。
 */
function waitForPid(child: ChildProcess, bin: string, timeoutMs: number): Promise<number> {
  if (child.pid !== undefined) return Promise.resolve(child.pid);

  return new Promise<number>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (error?: Error): void => {
      if (timer !== undefined) clearTimeout(timer);
      child.removeListener('spawn', onSpawn);
      child.removeListener('error', onError);
      if (error !== undefined) {
        reject(error);
        return;
      }
      if (child.pid === undefined) {
        reject(new SpawnError('spawn-failed', `起不了宿主 ${bin}：没有拿到 pid`));
        return;
      }
      resolve(child.pid);
    };
    const onSpawn = (): void => {
      done();
    };
    const onError = (error: Error): void => {
      done(new SpawnError('spawn-failed', `起不了宿主 ${bin}：${error.message}（PATH 里有 dsh 吗？）`));
    };

    child.once('spawn', onSpawn);
    child.once('error', onError);
    timer = setTimeout(() => {
      done(new SpawnError('spawn-failed', `起不了宿主 ${bin}：${timeoutMs}ms 内没有返回 pid`));
    }, timeoutMs);
  });
}

/**
 * 让子进程不再保活父进程。
 *
 * `stop()` 仍然有效（句柄还在，只是不再让事件循环等它）。stdin 已经是 `ignore`，
 * 所以把 child 与两条管道都 unref 掉之后，`--keep` 的 CLI 才能自己退出。
 */
function detach(child: ChildProcess): void {
  unref(child.stdout);
  unref(child.stderr);
  child.unref();
}

function unref(stream: unknown): void {
  const handle = stream as { unref?: () => void } | null;
  if (handle !== null && typeof handle.unref === 'function') handle.unref();
}

/** 进程信号 → 退出码（128 + 信号编号的惯例）。 */
const STOP_SIGNALS: readonly { signal: NodeJS.Signals; code: number }[] = [
  { signal: 'SIGHUP', code: 129 },
  { signal: 'SIGINT', code: 130 },
  { signal: 'SIGTERM', code: 143 },
];

/**
 * spawn 等待窗口里的终止守卫。
 *
 * 这个窗口里宿主还没有端点记录、也还没交给 `attach` —— 没有守卫时一次 Ctrl-C
 * 就会留下一个握着湖写锁的孤儿,下一条命令于是得到「升级 dsh-invest」的误导建议。
 * 所以收到信号立刻 SIGKILL(SIGTERM + 优雅等待在这里没有意义:CLI 马上就要退出),
 * 再按惯例退出。返回的清理函数在成功与失败两条路上都要调用。
 */
function guardSignals(child: ChildProcess): () => void {
  const handlers = STOP_SIGNALS.map(({ signal, code }) => {
    const handler = (): void => {
      try {
        child.kill('SIGKILL');
      } catch {
        // 已经退出:没有东西可收。
      }
      process.exit(code);
    };
    process.once(signal, handler);
    return { signal, handler };
  });

  return () => {
    for (const { signal, handler } of handlers) process.removeListener(signal, handler);
  };
}

/** SIGTERM → 等 5s → SIGKILL。只用于自己起的宿主。 */
function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();

  return new Promise<void>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (): void => {
      if (timer !== undefined) clearTimeout(timer);
      child.removeListener('exit', done);
      resolve();
    };

    child.once('exit', done);
    // 检查与挂监听之间可能已经退出了；这一眼把那个窗口缩到一次同步读取。
    if (child.exitCode !== null || child.signalCode !== null) {
      done();
      return;
    }

    timer = setTimeout(() => {
      const killed = child.kill('SIGKILL');
      if (!killed) {
        done();
        return;
      }
      timer = setTimeout(done, KILL_GRACE_MS);
    }, STOP_GRACE_MS);

    let signaled = false;
    try {
      signaled = child.kill('SIGTERM');
    } catch {
      signaled = false;
    }
    if (!signaled) done();
  });
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function describeExit(info: { code: number | null; signal: NodeJS.Signals | null }): string {
  if (info.signal !== null) return `signal ${info.signal}`;
  return info.code === null ? '退出状态未知' : `code ${info.code}`;
}

function stderrBlock(tail: StderrTail): string {
  const lines = tail.snapshot();
  if (lines.length === 0) return '\n（宿主没有输出 stderr）';
  return `\n宿主 stderr 最后 ${lines.length} 行：\n${lines.map((line) => `  ${line}`).join('\n')}`;
}

/**
 * 只保留最后 N 行 stderr。
 *
 * 按块追加、按行切分：CRLF 与最后一行没有换行的情况都要照顾到，否则错误信息
 * 会少掉最关键的那一行。
 */
class StderrTail {
  private buffer = '';
  private readonly lines: string[] = [];
  private readonly limit: number;

  constructor(limit: number) {
    this.limit = limit;
  }

  push(chunk: string): void {
    this.buffer += chunk;
    const parts = this.buffer.split('\n');
    this.buffer = parts.pop() ?? '';
    for (const part of parts) this.add(part);
  }

  snapshot(): readonly string[] {
    const lines = [...this.lines];
    const partial = this.buffer.replace(/\r$/, '');
    if (partial !== '') lines.push(partial);
    return lines.slice(-this.limit);
  }

  private add(line: string): void {
    const text = line.replace(/\r$/, '');
    if (text === '') return;
    this.lines.push(text);
    if (this.lines.length > this.limit) this.lines.shift();
  }
}
