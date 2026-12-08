// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 把 DSH 插件管理器的浏览器远端面折成「装一个版本」这一个动作。
 *
 * 这里刻意只读**用到的**四个字段(`result.application`、`result.error`、
 * `restore`、进度事件的 `step`),并按仓库的纪律在运行时再证一次形状:宿主那边
 * 的插件管理器比我们新或比我们旧都不该让首页崩掉,认不出来就折成一次可读失败。
 *
 * @module dsh-invest/client/update/remote
 */

import { describeError } from '../../shared/errors.ts';
import type { InvestUpdateOutcome, InvestUpdateStep } from './types.ts';

/** 一个值的普通对象视图。 */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

/** 非空字符串。 */
function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/** 请求 id:浏览器有 `crypto.randomUUID` 就用它,否则退到时间戳+随机数。 */
export function requestIdOf(): string {
  try {
    const random = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto?.randomUUID;
    if (typeof random === 'function') return random.call((globalThis as { crypto?: unknown }).crypto);
  } catch {
    /* 退到下面。 */
  }
  return `invest-update-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 进度事件里认得的步骤。 */
function stepOf(value: unknown): InvestUpdateStep | undefined {
  if (value === 'checking' || value === 'removing' || value === 'installing' || value === 'restoring') return value;
  return undefined;
}

/**
 * 把 `updateBundle` 的应答折成收场。
 *
 * `remote.*` 调用的应答是 `{ok:true,value}` / `{ok:false,error}` 包络;直接给值
 * 的宿主(或测试替身)也接受 —— 这条判据只看形状。
 * @param answer - 远端应答。
 * @returns 收场;形状不认识时是一次可读失败。
 */
export function outcomeOf(answer: unknown): InvestUpdateOutcome {
  const envelope = asRecord(answer);
  if (envelope === undefined) return { kind: 'failed', message: '插件管理器没有给出更新结果。', restored: false };
  if (envelope['ok'] === false) {
    const error = asRecord(envelope['error']);
    return {
      kind: 'failed',
      message: textOf(error?.['message']) ?? '与 DSH 的连接中断,无法确认更新结果。',
      restored: false,
    };
  }
  const payload = envelope['ok'] === true ? envelope['value'] : envelope;
  const record = asRecord(payload);
  const result = asRecord(record?.['result']);
  const application = textOf(result?.['application']);
  const failure = asRecord(result?.['error']);
  const restored = asRecord(record?.['restore']) !== undefined;
  switch (application) {
    case 'applied':
    case 'overridden':
      return { kind: 'applied' };
    case 'restart-required':
      return { kind: 'restart-required' };
    case 'cancelled':
      return { kind: 'cancelled' };
    case 'failed':
      return {
        kind: 'failed',
        message: textOf(failure?.['diagnostic']) ?? textOf(failure?.['code']) ?? '更新失败。',
        restored,
      };
    default:
      return { kind: 'failed', message: '插件管理器没有给出更新结果。', restored };
  }
}

/** 远端面里本模块用到的部分。 */
export interface UpdateRemoteLike {
  $on?(event: string, listener: (payload: unknown) => void): (() => void) | void;
  pluginManager?: {
    updateBundle?(name: string, version: string, options?: { requestId?: string }): Promise<unknown>;
  };
}

/** 让 store 用的安装口。 */
export interface UpdateInstallPort {
  /** 宿主有没有暴露安装能力。 */
  canInstall(): boolean;
  install(input: {
    readonly name: string;
    readonly version: string;
    readonly onStep: (step: InvestUpdateStep) => void;
  }): Promise<InvestUpdateOutcome>;
}

/** 拿浏览器远端服务(测试可传替身)。 */
function remoteOf(get: (() => unknown) | undefined): UpdateRemoteLike | undefined {
  const value = get?.();
  const record = asRecord(value);
  if (record === undefined) return undefined;
  return record as UpdateRemoteLike;
}

/**
 * 造安装口。
 * @param get - 取 `ctx.remote` 的闭包(每次调用时取,容忍晚到与被替换)。
 * @returns 安装口;没有远端时 `canInstall()` 为 false。
 */
export function createUpdateInstallPort(get: (() => unknown) | undefined): UpdateInstallPort {
  const managerOf = (): UpdateRemoteLike['pluginManager'] => remoteOf(get)?.pluginManager;
  return {
    canInstall() {
      return typeof managerOf()?.updateBundle === 'function';
    },
    async install({ name, version, onStep }) {
      const remote = remoteOf(get);
      const manager = remote?.pluginManager;
      if (remote === undefined || typeof manager?.updateBundle !== 'function') {
        return { kind: 'failed', message: '这个宿主没有提供插件更新能力。', restored: false };
      }
      const requestId = requestIdOf();
      let off: (() => void) | void = undefined;
      try {
        off = remote.$on?.('plugin-manager/update-state', (payload) => {
          const record = asRecord(payload);
          if (record === undefined || textOf(record['requestId']) !== requestId) return;
          const step = stepOf(record['step']);
          if (step !== undefined) onStep(step);
        });
      } catch (error) {
        // 订阅不上只少进度文字,安装本身照跑。
        onStep('installing');
        void error;
      }
      try {
        return outcomeOf(await manager.updateBundle(name, version, { requestId }));
      } catch (error) {
        return { kind: 'failed', message: describeError(error), restored: false };
      } finally {
        if (typeof off === 'function') {
          try {
            off();
          } catch {
            /* 退订失败不影响结果。 */
          }
        }
      }
    },
  };
}
