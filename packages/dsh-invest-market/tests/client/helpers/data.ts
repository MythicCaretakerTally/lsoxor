// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 分类页测试用的数据面替身：按 id 同步推一帧、可注入全局失败。
 *
 * @module dsh-invest-market/tests/client/helpers/data
 */

import type { InvestDataApi } from 'dsh-invest/client/service';
import { vi } from 'vitest';

/** 一个按 id 同步推一帧的数据面 + 订阅计数。 */
export interface FakeData {
  readonly api: InvestDataApi;
  /** 到目前为止 `subscribe` 被调用了几次。 */
  calls(): number;
  /** 每个 dataset 各被订阅了几次。 */
  callsOf(id: string): number;
  /** 现在还有多少条订阅活着（退订后减少）。 */
  live(): number;
  /** 某个 dataset 现在还有多少条订阅活着。 */
  liveOf(id: string): number;
}

/**
 * 造一个数据面。
 * @param frames - 每个 dataset 推的载荷（缺省推 null，即空态）。
 * @param options - `failAll` 让每次订阅都报错。
 * @returns 数据面与计数。
 */
export function framesData(
  frames: Record<string, unknown> = {},
  options: {
    readonly failAll?: boolean;
    readonly silent?: boolean;
    /** 按 dataset id 注入失败（优先于帧）。 */
    readonly errors?: Readonly<Record<string, unknown>>;
  } = {},
): FakeData {
  let calls = 0;
  const perId = new Map<string, number>();
  const liveById = new Map<string, number>();
  const open = (id: string): (() => void) => {
    liveById.set(id, (liveById.get(id) ?? 0) + 1);
    let closed = false;
    return () => {
      if (closed) return;
      closed = true;
      liveById.set(id, Math.max(0, (liveById.get(id) ?? 0) - 1));
    };
  };
  const subscribe = (
    id: string,
    _params: unknown,
    onData: (frame: unknown) => void,
    onError?: (error: unknown) => void,
    onStatus?: (status: string) => void,
  ) => {
    calls += 1;
    perId.set(id, (perId.get(id) ?? 0) + 1);
    const close = open(id);
    onStatus?.('live');
    if (options.silent === true) return close;
    if (options.errors?.[id] !== undefined) {
      onError?.(options.errors[id]);
      return close;
    }
    if (options.failAll === true) {
      onError?.({ code: 'upstream-error', message: 'boom' });
      return close;
    }
    onData({ data: frames[id] ?? null, asOf: Date.now() });
    return close;
  };
  const api = {
    subscribe,
    refresh: vi.fn(),
    peek: () => undefined,
    status: () => 'live',
    scene: { subscribe, refresh: vi.fn(), peek: () => undefined },
  } as unknown as InvestDataApi;
  const liveOf = (id: string): number => liveById.get(id) ?? 0;
  return {
    api,
    calls: () => calls,
    callsOf: (id) => perId.get(id) ?? 0,
    live: () => [...liveById.values()].reduce((sum, one) => sum + one, 0),
    liveOf,
  };
}

/** 一个永不推帧的数据面（加载态）。 */
export function silentData(): InvestDataApi {
  return {
    subscribe: () => () => {},
    refresh: vi.fn(),
    peek: () => undefined,
    status: () => 'live',
    scene: { subscribe: () => () => {}, refresh: vi.fn(), peek: () => undefined },
  } as unknown as InvestDataApi;
}
