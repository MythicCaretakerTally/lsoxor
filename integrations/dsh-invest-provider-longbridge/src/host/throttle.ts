// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 交易接口的调用节流。
 *
 * 长桥交易接口的预算是 30 次 / 30 秒、相邻两次 ≥20ms,而官方 SDK **不做**限速
 * (`dsh-longbridge` 0.1.0 的注释逐字说明了这一点)。本包直接走 HTTP,所以这笔账
 * 必须自己记 —— 风控/同步/撤单会在同一秒里
 * 打好几次交易端点,超过预算就是 429,而 429 在交易路径上的语义最坏:
 * 请求可能已经到了交易所。
 *
 * @module dsh-invest-provider-longbridge/host/throttle
 */

import { TRADE_MIN_INTERVAL_MS, TRADE_WINDOW_CAP, TRADE_WINDOW_MS } from '../shared/descriptor.ts';

/** 节流面(测试注入 no-op)。 */
export interface TradeThrottle {
  /** 等到可以发下一条交易请求为止。 */
  acquire(): Promise<void>;
}

/** 构造参数。 */
export interface TradeThrottleOptions {
  readonly windowMs?: number;
  readonly cap?: number;
  readonly minIntervalMs?: number;
  readonly now?: () => number;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => { setTimeout(resolve, Math.ceil(ms)); });
}

/**
 * 造一个串行节流器。
 *
 * 所有调用排在一条链上:并发调用不会一起看到「窗口里还有余量」然后同时放行。
 * 等待期间用 `setTimeout`,不忙等。
 * @param options - 预算与时钟(测试注入)。
 * @returns 节流面。
 */
export function createTradeThrottle(options: TradeThrottleOptions = {}): TradeThrottle {
  const windowMs = options.windowMs ?? TRADE_WINDOW_MS;
  const cap = options.cap ?? TRADE_WINDOW_CAP;
  const minIntervalMs = options.minIntervalMs ?? TRADE_MIN_INTERVAL_MS;
  const now = options.now ?? (() => Date.now());
  const times: number[] = [];
  let tail: Promise<void> = Promise.resolve();

  async function slot(): Promise<void> {
    for (;;) {
      const at = now();
      while (times.length > 0 && at - times[0]! >= windowMs) times.shift();
      const last = times[times.length - 1];
      const intervalOk = last === undefined || at - last >= minIntervalMs;
      if (times.length < cap && intervalOk) {
        times.push(at);
        return;
      }
      const next = times.length >= cap ? times[0]! + windowMs : last! + minIntervalMs;
      await sleep(next - at);
    }
  }

  return {
    acquire() {
      const next = tail.then(slot);
      // 一条失败不该毒化整条链;调用方各自 await 自己的那一段。
      tail = next.catch(() => undefined);
      return next;
    },
  };
}

/** 测试/无预算场景的 no-op。 */
export const NOOP_THROTTLE: TradeThrottle = { acquire: async () => undefined };
