// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 插件更新的浏览器半状态机。
 *
 * ## 为什么状态不在按钮组件里
 *
 * 更新会停掉并重装**整个 workbench**(首页、核心、全部 provider),客户端 HMR 随后
 * 替换掉这个插件 —— 发起更新的那个 React 组件会连同它的 state 一起消失。所以:
 *
 *  · pending 先落 localStorage,再发 `updateBundle`;
 *  · 结果落 sessionStorage,并在 `window` 上发一个事件(同页里新旧两份模块实例
 *    共享 window,新的那份能立刻收到);
 *  · 重挂后的新实例先读本地,再对照已装版本核对(页面真重载时 promise 已丢)。
 *
 * ## 为什么检查是惰性的
 *
 * host 那边有 24h 缓存;这里只在**第一次有人订阅**时问一次(首页挂载/设置页打开)。
 * 没有常驻轮询:每天最多一次真实检查,失败也等明天。
 *
 * @module dsh-invest/client/update/store
 */

import { describeError } from '../../shared/errors.ts';
import { DEFAULT_UPDATE_CHANNEL, type InvestUpdateSnapshot, type UpdateChannel } from '../../shared/update.ts';
import { createUpdateStorage, type UpdateStoragePort } from './storage.ts';
import type {
  InvestUpdateChannelPort,
  InvestUpdateFace,
  InvestUpdateOutcome,
  InvestUpdatePending,
  InvestUpdateReceipt,
  InvestUpdateState,
  InvestUpdateStep,
} from './types.ts';

/** 结果广播的事件名(同页两份模块实例之间的唯一通道)。 */
export const UPDATE_EVENT = 'dsh-invest:update-result';

/** pending 超过这个时长还没结果,就当「无法确认」收场(页面重载把 promise 冲掉了)。 */
export const PENDING_TIMEOUT_MS = 10 * 60 * 1000;

/** 构造参数。 */
export interface InvestUpdateStoreOptions {
  /** 问 host 要一份检查结论。 */
  readonly request: (force: boolean) => Promise<InvestUpdateSnapshot>;
  /** 调 DSH 插件管理器装目标版本;没有这个能力时由装配侧给一个总是失败的实现。 */
  readonly install: (input: {
    readonly name: string;
    readonly version: string;
    readonly onStep: (step: InvestUpdateStep) => void;
  }) => Promise<InvestUpdateOutcome>;
  /** 通道偏好端口;缺席时只看 `latest` 且不能切换。 */
  readonly channel?: InvestUpdateChannelPort;
  /** 本地持有(测试);缺省取浏览器存储。 */
  readonly storage?: UpdateStoragePort;
  /** 时钟(测试)。 */
  readonly now?: () => number;
  /** 广播目标(测试);缺省 `window`。 */
  readonly events?: UpdateEventTarget | undefined;
  /** 诊断出口。 */
  readonly warn?: (message: string) => void;
  /**
   * 第一次订阅后延迟多久才自动检查（毫秒）；0 = 订阅时立即查。
   *
   * 检查要问 registry（宿主那边可能 `pnpm view`，秒级）。首页挂载就查会把首屏
   * 自己的数据请求排在它后面，所以生产装配把它挪到首屏之后。
   */
  readonly autoCheckDelayMs?: number;
  /** 延迟调度器（测试注入）。 */
  readonly schedule?: (fn: () => void, ms: number) => () => void;
}

/** 事件目标的最小切面:浏览器 `window` 与测试替身都满足。 */
export interface UpdateEventTarget {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
  dispatchEvent(event: Event): boolean;
}

/** 结果事件携带的 detail。 */
interface UpdateEventDetail {
  readonly receipt: InvestUpdateReceipt;
}

/** 把检查结论折成界面阶段。 */
function phaseOf(check: InvestUpdateSnapshot['check']): InvestUpdateState['phase'] {
  switch (check.state) {
    case 'available': return 'available';
    case 'up-to-date': return 'up-to-date';
    case 'blocked': return 'blocked';
    case 'unavailable': return 'unavailable';
    case 'error': return 'error';
  }
}

/** 从结论里取「磁盘上已装的版本」;`unavailable`/`error` 没有这个信息。 */
function installedOf(check: InvestUpdateSnapshot['check']): string | undefined {
  switch (check.state) {
    case 'available':
    case 'up-to-date':
    case 'blocked':
      return check.bundle.installed;
    default:
      return undefined;
  }
}

/** 一个收场折成 receipt 字段。 */
function receiptOf(pending: InvestUpdatePending, outcome: InvestUpdateOutcome): InvestUpdateReceipt {
  switch (outcome.kind) {
    case 'failed':
      return {
        ...pending,
        outcome: 'failed',
        message: outcome.message,
        ...(outcome.restored ? { restored: true } : {}),
      };
    case 'cancelled':
      return { ...pending, outcome: 'cancelled' };
    default:
      return { ...pending, outcome: outcome.kind };
  }
}

/** 阶段是否属于「已经有一个待确认的结果」。 */
function receiptPhase(receipt: InvestUpdateReceipt): InvestUpdateState['phase'] {
  if (receipt.outcome === 'restart-required') return 'restart-required';
  if (receipt.outcome === 'failed' || receipt.outcome === 'cancelled') return 'failed';
  return 'idle';
}

/** 浏览器 window(拿不到时 undefined)。 */
function defaultEvents(): UpdateEventTarget | undefined {
  try {
    const candidate = (globalThis as { window?: Partial<UpdateEventTarget> }).window;
    return typeof candidate?.addEventListener === 'function' && typeof candidate.dispatchEvent === 'function'
      && typeof candidate.removeEventListener === 'function'
      ? candidate as UpdateEventTarget
      : undefined;
  } catch {
    return undefined;
  }
}

/** 造一个更新 store。 */
export function createInvestUpdateStore(options: InvestUpdateStoreOptions): InvestUpdateFace {
  const storage = options.storage ?? createUpdateStorage();
  const now = options.now ?? (() => Date.now());
  const warn = options.warn ?? (() => { /* 没有诊断出口时静默 */ });
  const events = options.events === undefined ? defaultEvents() : options.events;
  const autoCheckDelayMs = options.autoCheckDelayMs ?? 0;
  const schedule = options.schedule ?? ((fn: () => void, ms: number): (() => void) => {
    const timer = setTimeout(fn, ms);
    return () => { clearTimeout(timer); };
  });
  const listeners = new Set<() => void>();
  const channelPort = options.channel;
  const readChannel = (): UpdateChannel => (channelPort === undefined ? DEFAULT_UPDATE_CHANNEL : channelPort.read());
  const channelWritable = (): boolean => channelPort !== undefined && channelPort.writable();
  let state: InvestUpdateState = {
    phase: 'idle',
    allowed: true,
    channel: readChannel(),
    channelWritable: channelWritable(),
    channelSwitching: false,
  };
  let started = false;
  let disposed = false;
  /** 还没到点的自动检查；dispose 时取消。 */
  let cancelAutoCheck: (() => void) | undefined;
  let checking: Promise<void> | undefined;
  let updating = false;

  const notify = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        warn(`插件更新:订阅者抛错,已隔离(${describeError(error)})`);
      }
    }
  };

  const set = (patch: Partial<InvestUpdateState>): void => {
    if (disposed) return;
    const changed = Object.entries(patch).some(
      ([key, value]) => !Object.is((state as unknown as Record<string, unknown>)[key], value),
    );
    if (!changed) return;
    state = { ...state, ...patch };
    notify();
  };

  /** 把一条 receipt 落到状态与本地。 */
  const settle = (receipt: InvestUpdateReceipt): void => {
    storage.writeReceipt(receipt);
    storage.clearPending();
    set({
      receipt,
      pending: undefined,
      step: undefined,
      phase: receiptPhase(receipt),
      ...(receipt.outcome === 'failed' ? { failure: receipt.message } : {}),
    });
  };

  /** 广播给同页的其它模块实例(带 try:派生构造器可能不存在)。 */
  const broadcast = (receipt: InvestUpdateReceipt): void => {
    if (events === undefined) return;
    try {
      events.dispatchEvent(new CustomEvent(UPDATE_EVENT, { detail: { receipt } satisfies UpdateEventDetail }));
    } catch (error) {
      warn(`插件更新:结果广播失败(${describeError(error)})`);
    }
  };

  /**
   * 用一次检查结论核对 pending。
   * @param pending - 重挂前发起、还没收到结果的那次更新。
   * @param check - 刚拿到的检查结论。
   * @returns 是否已经收场。
   */
  const reconcile = (pending: InvestUpdatePending, check: InvestUpdateSnapshot['check']): boolean => {
    const installed = installedOf(check);
    if (installed === undefined) {
      if (now() - pending.at < PENDING_TIMEOUT_MS) return false;
      settle({ ...pending, outcome: 'failed', message: '无法确认更新是否完成。' });
      return true;
    }
    if (installed === pending.to) {
      settle({ ...pending, outcome: 'applied' });
      return true;
    }
    if (installed === pending.from) {
      settle({ ...pending, outcome: 'failed', message: `更新没有生效,仍是 ${pending.from}。` });
      return true;
    }
    // 别的版本:这既不是成功也不是失败,标记已经没有意义。
    storage.clearPending();
    set({ pending: undefined, step: undefined, phase: 'idle' });
    return true;
  };

  /** 真正去问一次。 */
  const runCheck = async (force: boolean): Promise<void> => {
    if (disposed) return;
    const pending = state.pending;
    // 有一条待看的 receipt 时,一次后台检查不该把它盖成「检查中」。
    if (pending === undefined && state.receipt === undefined) set({ phase: 'checking' });
    let check: InvestUpdateSnapshot['check'];
    let failure: string | undefined;
    try {
      const snapshot = await options.request(force);
      check = snapshot.check;
      if (pending !== undefined && reconcile(pending, check)) return;
      set({
        check: snapshot,
        // 宿主是通道的真值来源:偏好快照还没到时,以它给出的通道为准。
        ...(state.channelSwitching ? {} : { channel: snapshot.channel }),
        phase: pending !== undefined
          ? 'updating'
          : state.receipt === undefined ? phaseOf(check) : receiptPhase(state.receipt),
        ...(check.state === 'error' ? { failure: check.message } : {}),
      });
    } catch (error) {
      failure = describeError(error);
      set({
        phase: pending !== undefined
          ? 'updating'
          : state.receipt === undefined ? 'error' : receiptPhase(state.receipt),
        failure,
      });
    }
  };

  /** 把通道偏好同步进状态;别的界面(Plugins 表单)改了通道时也走这里。 */
  const syncChannel = (): void => {
    const channel = readChannel();
    const writable = channelWritable();
    if (channel === state.channel && writable === state.channelWritable) return;
    set({ channel, channelWritable: writable });
  };

  /** 惰性启动:第一次有人看时才问 host。 */
  const bootstrap = (): void => {
    const stored = storage.readPending();
    const receipt = storage.readReceipt();
    if (receipt !== undefined) {
      set({ receipt, phase: receiptPhase(receipt), ...(receipt.outcome === 'failed' ? { failure: receipt.message } : {}) });
      if (receipt.outcome !== 'restart-required') {
        // 读过一次就清掉:它是提示,不是事实来源(事实在 pending / 检查结论里)。
        storage.clearReceipt();
      }
    }
    if (stored !== undefined) {
      set({ pending: stored, phase: 'updating', step: 'checking' });
      // 先核对一次:页面重载过时,发起更新的 promise 已经不在了。
      void runCheck(true);
      return;
    }
    if (autoCheckDelayMs <= 0) {
      void runCheck(false);
      return;
    }
    /*
     * 首屏之后才问 registry。到点时若已经手动查过(check 有值),不再打第二次。
     */
    cancelAutoCheck = schedule(() => {
      cancelAutoCheck = undefined;
      if (disposed || state.check !== undefined) return;
      void runCheck(false);
    }, autoCheckDelayMs);
  };

  const detachChannel = channelPort?.subscribe?.(() => { syncChannel(); });

  const onResult = (event: Event): void => {
    const detail = (event as CustomEvent<UpdateEventDetail>).detail;
    if (detail === undefined || detail.receipt === undefined) return;
    const receipt = detail.receipt;
    set({ receipt, pending: undefined, step: undefined, phase: receiptPhase(receipt), ...(receipt.outcome === 'failed' ? { failure: receipt.message } : {}) });
  };
  if (events !== undefined) {
    try {
      events.addEventListener(UPDATE_EVENT, onResult);
    } catch {
      /* 加不上监听只少一次即时提示,刷新后仍会读到 sessionStorage。 */
    }
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      if (!started) {
        started = true;
        bootstrap();
      }
      return () => { listeners.delete(listener); };
    },

    getSnapshot: () => state,

    check({ force = false } = {}) {
      if (disposed || updating) return Promise.resolve();
      if (checking !== undefined) return checking;
      const promise = runCheck(force).finally(() => {
        if (checking === promise) checking = undefined;
      });
      checking = promise;
      return promise;
    },

    async start() {
      if (disposed || updating) return;
      const check = state.check?.check;
      if (check === undefined || check.state !== 'available') return;
      const pending: InvestUpdatePending = {
        bundle: check.bundle.name,
        from: check.bundle.installed,
        to: check.latest,
        at: now(),
      };
      updating = true;
      storage.writePending(pending);
      set({ pending, phase: 'updating', step: 'checking', failure: undefined, receipt: undefined });
      try {
        const outcome = await options.install({
          name: pending.bundle,
          version: pending.to,
          onStep: (step) => { set({ step }); },
        });
        const receipt = receiptOf(pending, outcome);
        settle(receipt);
        broadcast(receipt);
      } catch (error) {
        const receipt = receiptOf(pending, { kind: 'failed', message: describeError(error), restored: false });
        settle(receipt);
        broadcast(receipt);
      } finally {
        updating = false;
      }
    },

    async setChannel(channel) {
      if (disposed || channelPort === undefined) return;
      if (state.channelSwitching || channel === state.channel) return;
      if (!channelPort.writable()) {
        set({ channelFailure: '无法保存更新通道。' });
        return;
      }
      // 进行中的检查是按旧通道发的;等它收场,免得旧结论落到新通道上。
      if (checking !== undefined) await checking;
      if (disposed) return;
      set({ channel, channelSwitching: true, channelFailure: undefined, failure: undefined });
      try {
        await channelPort.write(channel);
      } catch (error) {
        // 偏好 store 已经回滚;这里只补一句可读的说明。
        set({ channelFailure: describeError(error) });
      }
      const applied = channelPort.read();
      if (applied !== channel) {
        set({ channel: applied, channelSwitching: false, ...(state.channelFailure === undefined ? { channelFailure: '无法保存更新通道。' } : {}) });
        return;
      }
      // 先把通道落进界面,再让那次重查自己画「正在检查」;网络慢不该把按钮卡在
      // 「正在切换…」—— 那会让用户以为切换本身没成功。
      set({ channel: applied, channelSwitching: false });
      await runCheck(true);
    },

    setAllowed(allowed) {
      set({ allowed });
    },

    dismiss() {
      if (state.receipt === undefined) return;
      storage.clearReceipt();
      set({ receipt: undefined, ...(state.phase === 'failed' ? { phase: 'idle', failure: undefined } : {}) });
    },

    dispose() {
      disposed = true;
      cancelAutoCheck?.();
      cancelAutoCheck = undefined;
      try {
        detachChannel?.();
      } catch {
        /* 退订失败只意味着下一次偏好变化多跑一次同步。 */
      }
      if (events !== undefined) {
        try {
          events.removeEventListener(UPDATE_EVENT, onResult);
        } catch {
          /* 同上。 */
        }
      }
      listeners.clear();
    },
  };
}
