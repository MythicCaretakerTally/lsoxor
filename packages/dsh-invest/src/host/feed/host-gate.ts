// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 按**主机**的本地出站闸门:令牌桶 + 失败退避 + 有界排队。
 *
 * 为什么需要第二层(除了 `guard.ts` 的按端点退避):
 *
 * 东财的教训是**配额按主机 + IP 记**,不按端点记。K 线、分时、目录、各种榜单是
 * 不同的 pathname、不同的数据集、甚至不同的插件,但它们共用同一份出口配额。
 * 端点级退避在这里等于没有:一个榜单被限流,另一个榜单照样打,直到整台主机被
 * 掐线。用户侧看到的则是「所有卡片一起空」。
 *
 * 三条纪律:
 *
 * 1. **键是主机**(含端口),不是完整 URL,也不是 pathname。同一台主机的所有
 *    请求共用一份令牌与一份冷却。
 * 2. **默认就生效,调用方不需要注解。** 任何 provider、任何数据集、交互与后台
 *    都走同一份账本;要保护某个上游,不需要在业务代码里记得加限流。
 * 3. **排队有上限,超了就报 `rate-limited`。** 交互请求不该在后台目录的 50 页
 *    后面等一分钟;宁可让上层拿到「约 N 秒后重试」并按自己的节奏退避。
 *
 * 失败退避的判据与端点级一致:连接层失败 / 超时 / 429 / 5xx 才算这台主机不可用;
 * 4xx 是调用方的错,不冷却整台主机。冷却逐次翻倍并带抖动,避免多页面/多进程
 * 在同一毫秒一起回来。
 *
 * @module dsh-invest/host/feed/host-gate
 */

/** 一台主机的配额与退避参数。 */
export interface HostGateLimits {
  /** 一次可突发几枪。 */
  readonly burst: number;
  /** 稳态每秒几枪;非正/非有限数 = 闸门关闭(测试与诊断用)。 */
  readonly perSecond: number;
  /** 第一次失败后的冷却;再失败翻倍。 */
  readonly baseCooldownMs: number;
  /** 冷却上限。 */
  readonly maxCooldownMs: number;
  /** 排队最长等多久;超过就报 `rate-limited`。 */
  readonly queueWaitMs: number;
  /** 每台主机最多排几条。 */
  readonly queueDepth: number;
  /** 冷却抖动比例(0.2 = ±20%);0 = 确定性冷却。 */
  readonly jitterRatio: number;
}

/**
 * 出厂限额。
 *
 * 稳态 5 发/秒对多数行情接口是保守值(东财自己把它记为 120 次/分钟这一档),
 * 而真正有更严限制的 provider(如东财自己的 `pacing.ts`)仍会再压一层 ——
 * 这一层保的是「所有 provider 加起来别把一台主机打红」。
 */
export const HOST_GATE_LIMITS: HostGateLimits = {
  burst: 10,
  perSecond: 5,
  baseCooldownMs: 10_000,
  maxCooldownMs: 600_000,
  queueWaitMs: 2_000,
  queueDepth: 24,
  jitterRatio: 0.2,
};

/** 闸门拒绝一次请求的原因(给上层折成 `FeedError('rate-limited')`)。 */
export class HostGateError extends Error {
  readonly host: string;
  /** 建议多久后重试(毫秒)。 */
  readonly retryAfterMs: number;
  /** `cooling` = 主机在退避;`queue` = 排队已满或等太久。 */
  readonly reason: 'cooling' | 'queue';

  constructor(host: string, retryAfterMs: number, reason: 'cooling' | 'queue') {
    const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
    super(reason === 'cooling'
      ? `${host} 正在退避（本地出站限流），约 ${seconds} 秒后自动重试。`
      : `${host} 的出站队列已满（本地出站限流），约 ${seconds} 秒后自动重试。`);
    this.name = 'HostGateError';
    this.host = host;
    this.retryAfterMs = retryAfterMs;
    this.reason = reason;
  }
}

/** 一台主机的诊断读数。 */
export interface HostGateHostStats {
  readonly host: string;
  /** 还要冷却多久(毫秒);0 = 不在冷却。 */
  readonly cooldownMs: number;
  /** 连续失败次数(成功一次清零)。 */
  readonly failures: number;
  /** 此刻排在队里的请求数。 */
  readonly waiting: number;
  /** 累计放行 / 其中等过令牌 / 被拒 / 失败。 */
  readonly admitted: number;
  readonly delayed: number;
  readonly rejected: number;
  readonly failed: number;
}

/** 整份快照。 */
export interface HostGateSnapshot {
  readonly limits: Pick<HostGateLimits, 'burst' | 'perSecond' | 'baseCooldownMs' | 'maxCooldownMs' | 'queueWaitMs' | 'queueDepth'>;
  readonly hosts: readonly HostGateHostStats[];
}

/** 出站闸门面。 */
export interface HostGate {
  /** 排队拿到一发配额;主机在冷却/队列满时抛 {@link HostGateError}。 */
  acquire(url: string): Promise<void>;
  /** 这一枪通了:清掉失败计数与冷却。 */
  succeed(url: string): void;
  /** 这一枪是暂时性失败:累加并进入(更长的)冷却,同时把排队中的拒掉。 */
  fail(url: string): void;
  /** 诊断:这台主机还要冷却多久(毫秒)。 */
  cooling(url: string): number;
  /** 诊断:整份快照。 */
  snapshot(): HostGateSnapshot;
}

/** 构造参数。 */
export interface HostGateOptions {
  readonly limits?: Partial<HostGateLimits>;
  /** 时钟(测试)。 */
  readonly now?: () => number;
  /** 抖动用的随机源(测试固定成 0.5 可关掉抖动)。 */
  readonly random?: () => number;
}

/** 排队中的一条请求。 */
interface Waiter {
  readonly enqueuedAt: number;
  readonly resolve: () => void;
  readonly reject: (error: HostGateError) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

interface HostState {
  tokens: number;
  refilledAt: number;
  failures: number;
  retryAt: number;
  lastAt: number;
  readonly waiting: Waiter[];
  pump?: ReturnType<typeof setTimeout>;
  admitted: number;
  delayed: number;
  rejected: number;
  failed: number;
}

/** 快照时丢掉多久没动静的主机(冷却与排队都不在,留着只占内存)。 */
const IDLE_PRUNE_MS = 10 * 60_000;

/** 退避键就是主机:协议与会话一律不参与。 */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * 造一个按主机配额的闸门。
 * @param options - 限额、时钟与随机源。
 * @returns 闸门面。
 */
export function createHostGate(options: HostGateOptions = {}): HostGate {
  const limits: HostGateLimits = { ...HOST_GATE_LIMITS, ...options.limits };
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  // 速率非正/非有限 = 不成闸(测试与诊断用),不是「每秒 0 发」的死锁。
  const unfettered = !Number.isFinite(limits.perSecond) || limits.perSecond <= 0;
  const states = new Map<string, HostState>();

  const stateOf = (host: string): HostState => {
    const existing = states.get(host);
    if (existing !== undefined) return existing;
    const created: HostState = {
      tokens: limits.burst,
      refilledAt: now(),
      failures: 0,
      retryAt: 0,
      lastAt: now(),
      waiting: [],
      admitted: 0,
      delayed: 0,
      rejected: 0,
      failed: 0,
    };
    states.set(host, created);
    return created;
  };

  /** 按经过的时间补令牌。 */
  const refill = (state: HostState, at: number): void => {
    state.tokens = Math.min(limits.burst, state.tokens + ((at - state.refilledAt) * limits.perSecond) / 1000);
    state.refilledAt = at;
  };

  /** 拿满一发要等多久(毫秒)。 */
  const waitForToken = (state: HostState): number =>
    Math.max(1, Math.ceil(((1 - state.tokens) / limits.perSecond) * 1000));

  /** 清掉一台主机的排队定时器。 */
  const unschedule = (state: HostState): void => {
    if (state.pump !== undefined) {
      clearTimeout(state.pump);
      state.pump = undefined;
    }
  };

  /** 把排队中的请求全部拒掉(主机进入冷却时)。 */
  const rejectAll = (host: string, state: HostState, retryAfterMs: number): void => {
    unschedule(state);
    for (const waiter of state.waiting.splice(0)) {
      clearTimeout(waiter.timer);
      state.rejected += 1;
      waiter.reject(new HostGateError(host, retryAfterMs, 'cooling'));
    }
  };

  /** 发牌:令牌够几条就放几条,不够就按补充速度再挂一拍。 */
  const pump = (host: string, state: HostState): void => {
    state.pump = undefined;
    for (;;) {
      const at = now();
      const left = state.retryAt - at;
      if (left > 0) {
        rejectAll(host, state, left);
        return;
      }
      if (state.waiting.length === 0) return;
      refill(state, at);
      if (state.tokens < 1) {
        if (state.pump === undefined) {
          state.pump = setTimeout(() => { pump(host, state); }, waitForToken(state));
        }
        return;
      }
      const waiter = state.waiting.shift();
      if (waiter === undefined) return;
      clearTimeout(waiter.timer);
      state.tokens -= 1;
      state.admitted += 1;
      state.delayed += Math.max(0, at - waiter.enqueuedAt);
      waiter.resolve();
    }
  };

  return {
    async acquire(url) {
      if (unfettered) return;
      const host = hostOf(url);
      const state = stateOf(host);
      state.lastAt = now();
      const left = state.retryAt - state.lastAt;
      if (left > 0) {
        state.rejected += 1;
        throw new HostGateError(host, left, 'cooling');
      }
      refill(state, state.lastAt);
      if (state.tokens >= 1) {
        state.tokens -= 1;
        state.admitted += 1;
        return;
      }
      const wait = waitForToken(state);
      if (wait > limits.queueWaitMs || state.waiting.length >= limits.queueDepth) {
        state.rejected += 1;
        throw new HostGateError(host, Math.min(wait, limits.queueWaitMs), 'queue');
      }
      /*
       * 排队本身也有上限:即使令牌在 `queueWaitMs` 内到不了,这一条也必须变成
       * 一次可重试的失败,而不是把调用方挂住。到点自己从队里摘掉,`pump` 之后
       * 发牌时会跳过它。
       */
      await new Promise<void>((resolve, reject) => {
        const waiter: Waiter = {
          enqueuedAt: now(),
          resolve,
          reject,
          timer: setTimeout(() => {
            const index = state.waiting.indexOf(waiter);
            if (index >= 0) state.waiting.splice(index, 1);
            state.rejected += 1;
            reject(new HostGateError(host, limits.queueWaitMs, 'queue'));
          }, limits.queueWaitMs),
        };
        state.waiting.push(waiter);
        // 已经有一拍在等令牌时不必重排:它到点会把这批一起发。
        if (state.pump === undefined) pump(host, state);
      });
    },

    succeed(url) {
      if (unfettered) return;
      const state = states.get(hostOf(url));
      if (state === undefined) return;
      state.failures = 0;
      state.retryAt = 0;
      state.lastAt = now();
    },

    fail(url) {
      if (unfettered) return;
      const host = hostOf(url);
      const state = stateOf(host);
      const at = now();
      state.lastAt = at;
      state.failed += 1;
      state.failures += 1;
      const base = Math.min(limits.maxCooldownMs, limits.baseCooldownMs * 2 ** (state.failures - 1));
      // 抖动把冷却打散:同一毫秒回来的多个页面/多重启实例不该在同一拍重试。
      const jitter = limits.jitterRatio > 0
        ? 1 + (random() * 2 - 1) * limits.jitterRatio
        : 1;
      state.retryAt = at + Math.round(base * jitter);
      rejectAll(host, state, state.retryAt - at);
    },

    cooling(url) {
      if (unfettered) return 0;
      const state = states.get(hostOf(url));
      return Math.max(0, (state?.retryAt ?? 0) - now());
    },

    snapshot() {
      const at = now();
      const hosts: HostGateHostStats[] = [];
      for (const [host, state] of states) {
        const cooldownMs = Math.max(0, state.retryAt - at);
        if (cooldownMs === 0 && state.waiting.length === 0 && at - state.lastAt > IDLE_PRUNE_MS) {
          states.delete(host);
          continue;
        }
        hosts.push({
          host,
          cooldownMs,
          failures: state.failures,
          waiting: state.waiting.length,
          admitted: state.admitted,
          delayed: state.delayed,
          rejected: state.rejected,
          failed: state.failed,
        });
      }
      hosts.sort((left, right) => right.admitted - left.admitted || left.host.localeCompare(right.host));
      return {
        limits: {
          burst: limits.burst,
          perSecond: limits.perSecond,
          baseCooldownMs: limits.baseCooldownMs,
          maxCooldownMs: limits.maxCooldownMs,
          queueWaitMs: limits.queueWaitMs,
          queueDepth: limits.queueDepth,
        },
        hosts,
      };
    },
  };
}

/**
 * 进程里那一份。
 *
 * 配额是**本机出口 IP** 的,不是某个工作区、某个 provider 的;所以它必须比
 * `createInvestRuntime` / `apply` 活得久 —— 同一个进程里跑到第二份运行时时
 * 各记一份等于把配额翻倍。
 */
let singleton = createHostGate();

/** 当前那一份闸门。 */
export function hostGate(): HostGate {
  return singleton;
}

/** 换一套限额并清空状态(测试与诊断用)。 */
export function configureHostGate(limits: Partial<HostGateLimits>): void {
  singleton = createHostGate({ limits });
}

/** 回到出厂限额并清空状态(测试用)。 */
export function resetHostGate(): void {
  singleton = createHostGate();
}
