// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 东财出站的按主机配额与封禁退避。
 *
 * 核心的 `OutboundGuard` 按 host+pathname 退避 2s→60s，治的是「同一个慢端点被
 * 5 秒一轮的图表反复重试」。东财的风控按**主机 + IP**记：
 * 越线后对端直接掐 socket（`Empty reply`），而且一台先红、另一台后红 —— 2026-11-27
 * 本机实测 21:32 起 `push2his` 全红、`push2` 到 22:xx 才跟着红，而 `datacenter-web`
 * 与 `push2ex` 一直是绿的。K 线、分时、目录是三个 pathname，却共用 push2his/push2
 * 这两份配额，按 pathname 分开退避在这里等于没有退避。
 *
 * 社区实测的四条红线（2026-05，与一次 2026-06-30 的 IP 级封禁互相印证：10 线程全
 * 市场轮询、1 小时 45000 次请求，`push2` / `push2his` 全系 `RemoteDisconnected`
 * 持续 20 小时）：**> 5 次/秒、并发连接 ≥ 10、1 分钟 ≥ 200、5 分钟 ≥ 300**。
 * 所以这里按最坏情况配，宁可排队、宁可把旧数据端出去：
 *
 * | 项 | 取值 | 对齐哪条红线 |
 * |---|---|---|
 * | 突发 | 3 发 | > 5 次/秒 |
 * | 稳态 | 0.8 发/秒（≈50 发/分钟、≈240 发/5 分钟） | 1 分钟 ≥ 200、5 分钟 ≥ 300 |
 * | 滑动窗口硬顶 | 90 / 分钟、260 / 5 分钟 | 同上，兜住有人把稳态调高 |
 * | 并发 | 同一台主机同时只有一个 acquire 在推进 | 并发连接 ≥ 10 |
 *
 * 四条纪律：
 *  1. **配额按主机算，且串行排队。** 同一台主机的 acquire 按到达顺序（FIFO）一个个
 *     推进；令牌桶原来那种「大家一起 sleep、到点一起发」会把串行打成并发。
 *  2. **排队有上限。** 等满 {@link PacingLimits.maxWaitMs}（与宿主 dataset 读超时
 *     同值 8s）还轮不到就抛 `rate-limited`：宿主的 dataset reader 会给上一份成功
 *     载荷并标 `stale`，bars 缓存同理。慢一点好过白屏，也好过把配额花在一个已经
 *     没人等的请求上。
 *  3. **退避按主机算，且要长到覆盖一次封禁。** 10s 起翻倍、封顶 10 分钟；冷却期内
 *     请求**不发出**。同一回合里已经解封又失败只翻一倍 —— 「探一次、失败一次」才
 *     继续翻倍，不是每个在飞请求各翻一次。
 *  4. **403 / 429 / 5xx 都算对端在拒我们**（403 是封禁的典型表现，不是「参数错」）；
 *     冷却结束后的第一枪先清空突发额度，避免刚解封就三连发。
 *
 * @module dsh-invest-provider-eastmoney/host/pacing
 */

import type { EgressPort } from 'dsh-invest';
import { FeedError } from './errors.ts';

/** 出站读取面里本模块只用到的那一部分。 */
export type OutboundPort = Pick<EgressPort, 'fetchJson'>;

/** `fetchJson` 的初始化参数（头字段只读）。 */
export type OutboundInit = Parameters<EgressPort['fetchJson']>[1];

/** `fetchJson` 的返回。 */
export type OutboundResponse = Awaited<ReturnType<EgressPort['fetchJson']>>;

/** 一台主机的配额与退避参数。 */
export interface PacingLimits {
  /** 一次可突发几枪。 */
  readonly burst: number;
  /**
   * 稳态每秒几枪。
   *
   * `0` 或非有限值 = 完全不成闸（测试与诊断用）——那是「不要闸」，不是「每秒 0 发」。
   */
  readonly perSecond: number;
  /** 60 秒滑动窗口里最多几枪；`0` = 不设硬顶。 */
  readonly minuteLimit: number;
  /** 300 秒滑动窗口里最多几枪；`0` = 不设硬顶。 */
  readonly fiveMinuteLimit: number;
  /** 排队上限：等这么久还轮不到就拒绝，交给调用方去用旧数据。 */
  readonly maxWaitMs: number;
  /** 每枪之后的随机抖动上限，让多个实例不在同一相位上一起打。 */
  readonly jitterMs: number;
  /** 第一次失败后的冷却；再失败翻倍。 */
  readonly baseCooldownMs: number;
  /** 冷却上限。 */
  readonly maxCooldownMs: number;
}

/** 出厂限额：突发 3、稳态 0.8/s、窗口 90/分钟与 260/5 分钟、退避 10s→10min。 */
export const PACING_LIMITS: PacingLimits = {
  burst: 3,
  perSecond: 0.8,
  minuteLimit: 90,
  fiveMinuteLimit: 260,
  maxWaitMs: 8_000,
  jitterMs: 400,
  baseCooldownMs: 10_000,
  maxCooldownMs: 600_000,
};

/** 滑动窗口的长度。 */
const MINUTE_MS = 60_000;
const FIVE_MINUTE_MS = 300_000;

/** 注入的时钟、睡眠与随机（测试用，不真等、不真随机）。 */
export interface PacingDeps {
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly random?: () => number;
}

/** 按主机的配额面。 */
export interface Pacer {
  /** 排队拿到一发配额；退避期内或排队过久直接抛 `rate-limited`。 */
  acquire(url: string): Promise<void>;
  /** 这一枪通了：清掉失败计数与冷却。 */
  succeed(url: string): void;
  /** 这一枪是暂时性失败：累加并进入（更长的）冷却。 */
  fail(url: string): void;
  /** 诊断：这台主机还要冷却多久（毫秒）。 */
  cooling(url: string): number;
}

interface HostState {
  /** 当前可用的突发额度。 */
  tokens: number;
  /** 额度的起算时刻；抖动会把它推到未来。 */
  at: number;
  failures: number;
  retryAt: number;
  /** 这一回合是否已经有请求失败过（同一回合只翻一倍）。 */
  episode: boolean;
  /** 最近 5 分钟里每枪的时刻（升序），滑动窗口用。 */
  starts: number[];
  /** 排队链的尾巴：每个 acquire 都排在它后面。 */
  serial: Promise<void> | undefined;
}

/** 退避键就是主机：协议与会话一律不参与。 */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** 丢掉滑出 5 分钟窗口的枪。 */
function trim(starts: number[], at: number): void {
  let drop = 0;
  while (drop < starts.length && starts[drop]! <= at - FIVE_MINUTE_MS) drop += 1;
  if (drop > 0) starts.splice(0, drop);
}

/**
 * 滑动窗口还要等多久才腾出一格；`0` = 现在就能发。
 * @param starts - 已发出的枪（升序，都在 5 分钟窗口内）。
 * @param at - 当前时刻。
 * @param windowMs - 窗口长度。
 * @param limit - 窗口内最多几枪；非正 = 不设硬顶。
 * @returns 毫秒；`0` 表示不受这条窗口约束。
 */
function windowWait(starts: number[], at: number, windowMs: number, limit: number): number {
  if (!Number.isFinite(limit) || limit <= 0) return 0;
  let used = 0;
  for (let i = starts.length - 1; i >= 0 && starts[i]! > at - windowMs; i -= 1) used += 1;
  if (used < limit) return 0;
  // 第 limit 新的那一枪滑出窗口时，正好腾出一格。
  const edge = starts[starts.length - limit];
  return edge === undefined ? 0 : Math.max(0, edge + windowMs - at);
}

/**
 * 造一个按主机配额的闸门。
 * @param limits - 配额与退避参数。
 * @param deps - 时钟、睡眠与随机。
 * @returns 配额面。
 */
export function createPacer(limits: PacingLimits = PACING_LIMITS, deps: PacingDeps = {}): Pacer {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number): Promise<void> => new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  }));
  const random = deps.random ?? Math.random;
  // 速率非正/非有限 = 不成闸（测试与诊断用），不是「每秒 0 发」的死锁。
  const unfettered = !Number.isFinite(limits.perSecond) || limits.perSecond <= 0;
  const jitter = (): number => (limits.jitterMs > 0 ? Math.floor(random() * limits.jitterMs) : 0);
  const states = new Map<string, HostState>();
  const stateOf = (host: string): HostState => {
    const existing = states.get(host);
    if (existing !== undefined) return existing;
    const created: HostState = {
      tokens: limits.burst,
      at: now(),
      failures: 0,
      retryAt: 0,
      episode: false,
      starts: [],
      serial: undefined,
    };
    states.set(host, created);
    return created;
  };

  return {
    async acquire(url) {
      if (unfettered) return;
      const host = hostOf(url);
      const state = stateOf(host);
      const enqueuedAt = now();
      // 串行排队：排在前一枪后面，保证同一台主机同一时刻只有一枪在推进。
      const previous = state.serial ?? Promise.resolve();
      let release!: () => void;
      state.serial = new Promise<void>((resolve) => {
        release = resolve;
      });
      try {
        await previous;
        for (;;) {
          const at = now();
          trim(state.starts, at);
          const cooling = state.retryAt - at;
          if (cooling > 0) {
            const seconds = Math.max(1, Math.ceil(cooling / 1000));
            throw new FeedError(
              'rate-limited',
              `东方财富接口正在退避（${host} 疑似限流/风控），约 ${seconds} 秒后自动重试。`,
            );
          }
          // 抖动把起算时刻推到未来时，这一段没有额度可补。
          const elapsed = at - state.at;
          if (elapsed > 0) {
            state.tokens = Math.min(limits.burst, state.tokens + (elapsed * limits.perSecond) / 1000);
          }
          const tokenWait = state.tokens >= 1
            ? 0
            : Math.ceil(((1 - state.tokens) / limits.perSecond) * 1000);
          const window = Math.max(
            windowWait(state.starts, at, MINUTE_MS, limits.minuteLimit),
            windowWait(state.starts, at, FIVE_MINUTE_MS, limits.fiveMinuteLimit),
          );
          const wait = Math.max(tokenWait, window);
          if (wait <= 0) {
            state.tokens = Math.max(0, state.tokens - 1);
            state.at = at + jitter();
            state.starts.push(at);
            state.episode = false;
            return;
          }
          if (at - enqueuedAt + wait > limits.maxWaitMs) {
            const seconds = Math.max(1, Math.ceil((at - enqueuedAt) / 1000));
            throw new FeedError(
              'rate-limited',
              `东方财富接口排队过长（${host} 已等 ${seconds} 秒），这次不发出请求。`,
            );
          }
          await sleep(wait);
        }
      } finally {
        release();
      }
    },
    succeed(url) {
      const state = states.get(hostOf(url));
      if (state === undefined) return;
      state.failures = 0;
      state.retryAt = 0;
      state.episode = false;
      // 退避时把额度的起算点推到了冷却结束；另一条在飞的请求提前成功了，就得把
      // 它收回来 —— 否则额度会一直等到那个未来的时刻才肯发第一枪。
      state.at = Math.min(state.at, now());
    },
    fail(url) {
      const state = stateOf(hostOf(url));
      // 同一回合里已经有请求失败过了：冷却已经按这个回合算过，不重复翻倍。
      if (state.episode) return;
      state.episode = true;
      state.failures += 1;
      const ttl = Math.min(limits.maxCooldownMs, limits.baseCooldownMs * 2 ** (state.failures - 1));
      state.retryAt = now() + ttl;
      // 冷却结束后先只放一枪：额度清零，并且从现在起算（不是从冷却结束起算）。
      state.tokens = 0;
      state.at = state.retryAt;
    },
    cooling(url) {
      return Math.max(0, (states.get(hostOf(url))?.retryAt ?? 0) - now());
    },
  };
}

/** 进程内那一份：所有切面共用，否则按切面各记一份等于没记。 */
let singleton = createPacer();

/** 当前那一份配额面。 */
export function pacing(): Pacer {
  return singleton;
}

/** 换一套限额并清空状态（测试与诊断用）。 */
export function configurePacing(limits: Partial<PacingLimits>): void {
  singleton = createPacer({ ...PACING_LIMITS, ...limits });
}

/** 回到出厂限额并清空状态。 */
export function resetPacing(): void {
  singleton = createPacer();
}

/**
 * 过一层配额与退避再发。
 * @param url - 完整 URL（只取主机）。
 * @param call - 实际出站调用。
 * @returns 与 `call` 相同。
 */
async function paced<T extends { readonly status: number }>(url: string, call: () => Promise<T>): Promise<T> {
  const pacer = singleton;
  await pacer.acquire(url);
  let response: T;
  try {
    response = await call();
  } catch (error) {
    if (isTransportFailure(error)) pacer.fail(url);
    throw error;
  }
  // 429 是上游明说「别来了」，403 是它干脆不让我们进，5xx 是它自己坏了：
  // 三者都进冷却。别的 4xx 说明主机还活着，只是这次请求不对。
  if (response.status === 403 || response.status === 429 || response.status >= 500) pacer.fail(url);
  else pacer.succeed(url);
  return response;
}

/**
 * 带配额地读一次 JSON。
 * @param port - 出站面。
 * @param url - 完整 URL。
 * @param init - 头字段/方法。
 * @returns 与 `port.fetchJson` 相同。
 */
export function pacedFetchJson(
  port: OutboundPort,
  url: string,
  init?: OutboundInit,
): Promise<OutboundResponse> {
  return paced(url, () => port.fetchJson(url, init));
}

/**
 * 给一个出站函数套上配额。
 *
 * 目录、湖驱动、轮询切面把 `fetchJson` 当参数往下传（形状还各不相同），在那里逐处
 * 调 {@link pacedFetchJson} 会漏一处就漏一条路；套一次更稳。
 * @param fetchJson - 未设防的出站函数。
 * @returns 同形的出站函数。
 */
export function pacedFetch<Init, Response extends { readonly status: number }>(
  fetchJson: (url: string, init?: Init) => Promise<Response>,
): (url: string, init?: Init) => Promise<Response> {
  return (url, init) => paced(url, () => fetchJson(url, init));
}

/**
 * 这个失败是不是「配额/退避」这条路上的。
 *
 * 调用方（`getJson` 之类）自己会包一层 `upstream-error`，退避期的拒绝不能被包掉：
 * 包掉之后界面就会把它当成网络错误一直重试，正好绕过退避。
 * @param error - 捕获的异常。
 * @returns 是退避拒绝时给 `rate-limited`。
 */
export function classifyPacing(error: unknown): 'rate-limited' | undefined {
  return error instanceof FeedError && error.code === 'rate-limited' ? 'rate-limited' : undefined;
}

/** 网络层失败的印记（核心的文案 + 各种 errno）。 */
const TRANSPORT_FAILURE = /上游连接失败|fetch failed|UND_ERR_|ECONNRESET|ECONNREFUSED|ECONNABORTED|EPIPE|socket hang up/i;

/** 超时与取消不算封禁：链路慢不等于对端在拒我们。 */
function isTransportFailure(error: unknown): boolean {
  if (error instanceof FeedError) return error.transport;
  return error instanceof Error && TRANSPORT_FAILURE.test(error.message);
}
