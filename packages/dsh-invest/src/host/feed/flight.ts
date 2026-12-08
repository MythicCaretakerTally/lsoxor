// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 单飞账本：同一把键只允许一次在飞，后来者共享同一个 Promise。
 *
 * 为什么只有一本账：核心过去有四份互不相干的 flights（symbols、tickers、
 * bars 内层、shared-feed 窗口）。同一窗口的两次读可能一份在 Router、一份在
 * 盯盘，各自去重就等于没去重；更糟的是「现在打了几次上游」没有唯一答案。
 *
 * 账本放在 HostFeed（所有读路径的公共底座），Router 通过 `feed.fly()` 复用；
 * 键带命名空间（`symbols:` / `tickers:` / `bars:` / `window:` / `router:`），
 * 所以一本账里不同读面不会撞键。
 *
 * @module dsh-invest/host/feed/flight
 */

/** 一次 `fly` 的结果：`joined` 表示这次是搭了别人的车。 */
export interface Flight<T> {
  readonly promise: Promise<T>;
  readonly joined: boolean;
}

/** 账本快照。 */
export interface FlightStats {
  /** 当前在飞的数量。 */
  readonly inflight: number;
  /** 累计搭车次数。 */
  readonly joined: number;
  /** 累计完成的航班数（成功或失败都算）。 */
  readonly completed: number;
}

/** 单飞账本。 */
export interface FlightLedger {
  run<T>(key: string, work: () => Promise<T>): Flight<T>;
  stats(): FlightStats;
}

/**
 * 造一本账。
 * @returns 账本；没有定时器、没有外部依赖。
 */
export function createFlightLedger(): FlightLedger {
  const flights = new Map<string, Promise<unknown>>();
  let joined = 0;
  let completed = 0;
  return {
    run<T>(key: string, work: () => Promise<T>): Flight<T> {
      const existing = flights.get(key) as Promise<T> | undefined;
      if (existing !== undefined) {
        joined += 1;
        return { promise: existing, joined: true };
      }
      let promise: Promise<T>;
      try {
        promise = work();
      } catch (error) {
        // 同步抛错不建航班：下一次调用应该重试，而不是共享一个已失败的 Promise。
        return { promise: Promise.reject(error), joined: false };
      }
      flights.set(key, promise);
      void promise.then(
        () => { completed += 1; },
        () => { completed += 1; },
      ).finally(() => {
        if (flights.get(key) === promise) flights.delete(key);
      });
      return { promise, joined: false };
    },
    stats() {
      return { inflight: flights.size, joined, completed };
    },
  };
}
