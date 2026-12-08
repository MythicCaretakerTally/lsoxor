// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { resolve } from 'node:path';

import type { EndpointRecord } from 'dsh-invest';

import { hostUrl, type HostConnection } from './client.ts';
import { endpointsDir, isAlive, readEndpoint, readEndpoints } from './endpoint.ts';
import { EXIT } from './exit.ts';
import { liveWriter } from './sentinel.ts';
import { SpawnError } from './spawn.ts';

/**
 * 发现宿主：按固定顺序试，第一个成功的赢（spec §4）。
 *
 * 1. `--url`（配 `--token`）—— "我知道它在哪"；
 * 2. `DSH_INVEST_URL` / `DSH_INVEST_TOKEN` —— 人与 CI，模型 shell 里这两个会被剥掉；
 * 3. `--endpoint <file>` —— 一份指定的记录；
 * 4. `$DSH_HOME/invest/hosts/*.json` —— 桌面 App 与 `dsh web` 可能同时在跑；
 * 5. `DSH_WEB_URL` —— 有宿主在跑却没有端点记录（旧版本），**不 spawn**；
 * 6. 湖写锁哨兵 —— 上一代宿主不写端点记录，但它握着湖写锁；**不 spawn**；
 * 7. spawn —— 没有宿主就起一个（`--no-spawn` 时跳过）。
 *
 * 第 4 步的排序只是**偏好**：桌面 App 记录的 workspace 常常是 App 自己的 cwd，
 * 匹配不上是常态，所以匹配不上的记录仍然要试。
 */

/** 探测一条记录的超时。它在发现路径上，慢一条就把整个命令拖慢。 */
const PROBE_TIMEOUT_MS = 500;

/**
 * 起宿主的接缝。生产实现是 `spawn.ts` 的 `spawnHost`；用例注入替身，
 * 于是发现顺序的测试不需要真的起一个 `dsh`。
 */
export type SpawnHost = (options: {
  profile: string;
  workspace: string;
  startTimeoutMs: number;
  env: NodeJS.ProcessEnv;
  keep: boolean;
}) => Promise<{
  origin: string;
  token: string;
  pid: number;
  logPath?: string;
  stop(): Promise<void>;
}>;

export interface DiscoveryOptions {
  /** 本次调用要写进哪个工作区；只用于排序与 spawn。 */
  workspace: string;
  env: NodeJS.ProcessEnv;
  url?: string;
  token?: string;
  endpoint?: string;
  /** 覆盖 `$DSH_HOME/invest/hosts`；测试用。 */
  endpointDir?: string;
  noSpawn: boolean;
  profile: string;
  startTimeoutMs: number;
  /** `--keep`：自起的宿主不随 CLI 退出，stdio 会改成日志文件。 */
  keep?: boolean;
  fetchImpl?: typeof fetch;
  spawnHost?: SpawnHost;
}

export type DiscoveryResult =
  /**
   * `stop` / `pid` / `logPath` **只在自己起的宿主上出现**。连上的宿主一律不碰 ——
   * 那可能是用户正开着的 GUI，而"用完就杀"会把他的界面带走。
   */
  | {
      ok: true;
      connection: HostConnection;
      pid?: number;
      logPath?: string;
      stop?: () => Promise<void>;
    }
  | { ok: false; code: number; message: string };

export async function discover(options: DiscoveryOptions): Promise<DiscoveryResult> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  // 1. --url：给了就连，不探活。用户说得很清楚，替他再猜一次没有收益。
  if (options.url !== undefined && options.url !== '') {
    return {
      ok: true,
      connection: { origin: options.url, token: options.token ?? '', mode: 'url' },
    };
  }

  // 2. 环境变量。只有 URL 存在才算数：一个孤立的 token 不知道该发给谁。
  const envUrl = options.env.DSH_INVEST_URL;
  if (envUrl !== undefined && envUrl !== '') {
    return {
      ok: true,
      connection: { origin: envUrl, token: options.env.DSH_INVEST_TOKEN ?? '', mode: 'env' },
    };
  }

  // 3. 指定文件：读不出就不是"没有宿主"，要说清是哪一份读不出来。
  if (options.endpoint !== undefined && options.endpoint !== '') {
    const record = await readEndpoint(options.endpoint);
    if (record === undefined) {
      return {
        ok: false,
        code: EXIT.unreachable,
        message: `端点记录读不出来：${options.endpoint}`,
      };
    }
    return { ok: true, connection: { origin: record.origin, token: record.token, mode: 'file', record } };
  }

  // 4. 端点目录。
  const dir = options.endpointDir ?? endpointsDir(options.env);
  const records = (await readEndpoints(dir)).filter((record) => isAlive(record.pid));
  for (const record of rank(records, options.workspace)) {
    if (await probe(fetchImpl, record.origin, record.token)) {
      return {
        ok: true,
        connection: { origin: record.origin, token: record.token, mode: 'file', record },
      };
    }
  }

  // 5. DSH_WEB_URL：有东西在响应，却没有一条能用的端点记录 —— 宿主太旧了。
  // 这里**不 spawn**：那会是"第二个宿主"，正是 spec §1.3 的反目标。
  const webUrl = options.env.DSH_WEB_URL;
  if (webUrl !== undefined && webUrl.trim() !== '') {
    if (await reachable(fetchImpl, hostUrl(webUrl.trim(), '/health'))) {
      return {
        ok: false,
        code: EXIT.incompatible,
        message: '有宿主在跑但没有端点记录（版本太旧），升级 dsh-invest',
      };
    }
  }

  // 6. 湖写锁哨兵：有个宿主正握着写锁，却没有端点记录 —— 旧版本。**绝不 spawn**：
  // 第二个宿主会抢走写锁、再跑一遍账户采样，正是 spec §1.3 的头号反目标。
  //
  // 它排在 `--no-spawn` 判断之前：这次会不会起进程不影响"有东西在写这个湖"这个
  // 事实，而它比"没有找到宿主"更接近用户该看到的答案。
  const writer = await liveWriter(options.env, options.workspace);
  if (writer !== undefined) {
    return {
      ok: false,
      code: EXIT.incompatible,
      message: `有一个宿主正在写这个湖（pid ${writer.pid}），但它没有端点记录：升级 dsh-invest，或先退出它。`,
    };
  }

  // 7. spawn。`--no-spawn`（或没有实现可注入）时落到「没有找到宿主」。
  if (!options.noSpawn && options.spawnHost !== undefined) {
    try {
      const spawned = await options.spawnHost({
        profile: options.profile,
        workspace: options.workspace,
        startTimeoutMs: options.startTimeoutMs,
        env: options.env,
        keep: options.keep ?? false,
      });
      return {
        ok: true,
        connection: { origin: spawned.origin, token: spawned.token, mode: 'spawned' },
        pid: spawned.pid,
        ...(spawned.logPath === undefined ? {} : { logPath: spawned.logPath }),
        stop: spawned.stop,
      };
    } catch (error) {
      // `desktop` 是参数选择错了，不是"起不来"：用法错误 2 比"连不上"更接近事实。
      if (error instanceof SpawnError && error.kind === 'unsupported-profile') {
        return { ok: false, code: EXIT.usage, message: error.message };
      }
      return {
        ok: false,
        code: EXIT.unreachable,
        message: `没有找到宿主，也起不来：${describeError(error)}`,
      };
    }
  }

  return { ok: false, code: EXIT.unreachable, message: '没有找到宿主' };
}

/**
 * 先按 workspace 匹配、再按 `startedAt` 倒序。
 *
 * 匹配是**偏好不是过滤**：桌面 App 的 workspace 常常是 App 自己的 cwd，匹配不上
 * 的记录仍然可能是唯一能用的那个。所以它排到后面，而不是被丢掉。
 */
function rank(records: readonly EndpointRecord[], workspace: string): EndpointRecord[] {
  const wanted = resolve(workspace);
  const matches = (record: EndpointRecord): boolean =>
    record.workspace !== '' && resolve(record.workspace) === wanted;
  return [...records].sort((a, b) => {
    const byWorkspace = Number(matches(b)) - Number(matches(a));
    if (byWorkspace !== 0) return byWorkspace;
    return b.startedAt - a.startedAt;
  });
}

/** 探测一条记录：`GET /actions` 有 2xx 响应就算活。令牌不对（403）也算不活。 */
async function probe(fetchImpl: typeof fetch, origin: string, token: string): Promise<boolean> {
  return withDeadline(false, async (signal) => {
    const response = await fetchImpl(hostUrl(origin, '/actions'), {
      method: 'GET',
      headers: { 'x-dsh-invest-token': token, 'content-type': 'application/json' },
      signal,
    });
    return response.ok;
  });
}

/**
 * 某个 URL 上有没有东西在听。任何 HTTP 响应都算"通" —— `/health` 本身回 404
 * 也说明 webServer 在，那已经足够证明"有一个认不出来的宿主"。
 */
async function reachable(fetchImpl: typeof fetch, url: string): Promise<boolean> {
  return withDeadline(false, async (signal) => {
    await fetchImpl(url, { method: 'GET', signal });
    return true;
  });
}

/**
 * 给一次探测加**硬上限**。
 *
 * 只挂 `AbortSignal` 不够：一个自定义的/行为不对的 fetch 可以完全无视 signal，
 * 于是探测永远不落地，整个发现过程跟着挂住。所以计时器那条腿必须自己 resolve，
 * 让 `Promise.race` 先结束；abort 只是尽力释放真连接的第二道保险。
 */
async function withDeadline<T>(fallback: T, attempt: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(fallback);
    }, PROBE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([attempt(controller.signal), expired]);
  } catch {
    return fallback;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    // 成功路径上 abort 一个已完成的请求没有副作用；超时路径上它让真 fetch 尽早退出。
    controller.abort();
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
