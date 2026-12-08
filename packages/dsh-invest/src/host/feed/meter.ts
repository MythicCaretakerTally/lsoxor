// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 出站流量计量:按 host / route 记「请求数 + 响应字节」,窗口默认一分钟。
 *
 * 为什么要有它:一次「每 5 秒重下一份 1.17 MB 的目录」在界面上什么都看不出来 ——
 * 界面只显示数据到了没有。把字节数摊在 `/health` 上,「谁在烧流量」才变成一句
 * 可断言的话,而不是等运营商短信来告诉你。
 *
 * 三条边界:
 *  1. **只记事实,不做判定**:这里不判断「太多了」,阈值与告警属于调用方。
 *  2. **`route` 不带 query**:query 是基数炸弹(`?symbol=` 每个标的一份),按它分
 *     组会把一分钟切成几百行;要看「哪个端点贵」,pathname 足够。
 *  3. **窗口是滑动丢弃,不是分桶**:调用方只问「最近这一分钟」,分桶只会多一份要
 *     维护的时间轴。
 *
 * @module dsh-invest/host/feed/meter
 */

/** 一条出站请求的计量事实。 */
export interface TrafficEvent {
  readonly at: number;
  /** 目标主机(不含协议与端口以外的部分,用作分组键)。 */
  readonly host: string;
  /** `METHOD + ' ' + pathname`。 */
  readonly route: string;
  /** 请求体字节(没有 body 时是 0)。 */
  readonly requestBytes: number;
  /** 响应体字节(解压**之后**的长度 —— 计的是我们读进内存的量)。 */
  readonly responseBytes: number;
  readonly ok: boolean;
}

/** 一组聚合结果。 */
export interface TrafficGroup {
  readonly requests: number;
  readonly responseBytes: number;
}

/** 一次快照。 */
export interface TrafficSnapshot {
  readonly windowMs: number;
  readonly requests: number;
  readonly responseBytes: number;
  /** 折算成「每分钟」的速率;窗口不是一分钟时按比例换算。 */
  readonly perMinute: TrafficGroup;
  readonly byHost: readonly (TrafficGroup & { readonly host: string })[];
  readonly byRoute: readonly (TrafficGroup & { readonly host: string; readonly route: string })[];
}

/** 计量面。 */
export interface TrafficMeter {
  record(event: Omit<TrafficEvent, 'at'>): void;
  snapshot(): TrafficSnapshot;
  reset(): void;
}

/** 构造参数。 */
export interface TrafficMeterOptions {
  readonly now?: () => number;
  /** 统计窗口;缺省 60 秒。 */
  readonly windowMs?: number;
}

const DEFAULT_WINDOW_MS = 60_000;

/** 按根共享的计量表;见 {@link trafficMeterFor}。 */
const meters = new Map<string, TrafficMeter>();

/**
 * 造一个计量器。
 * @param options - 时钟与窗口。
 * @returns 计量面。
 */
export function createTrafficMeter(options: TrafficMeterOptions = {}): TrafficMeter {
  const now = options.now ?? Date.now;
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  let events: TrafficEvent[] = [];

  /** 丢掉窗外的;每次 record/snapshot 都跑,所以窗口不会无限长。 */
  const prune = (at: number): void => {
    const cutoff = at - windowMs;
    if (events.length === 0) return;
    if (events[0]!.at >= cutoff) return;
    events = events.filter((event) => event.at >= cutoff);
  };

  return {
    record(event) {
      const at = now();
      prune(at);
      events.push({ at, ...event });
    },
    snapshot() {
      const at = now();
      prune(at);
      const total = { requests: 0, responseBytes: 0 };
      const hosts = new Map<string, { requests: number; responseBytes: number }>();
      const routes = new Map<string, { host: string; route: string; requests: number; responseBytes: number }>();
      for (const event of events) {
        total.requests += 1;
        total.responseBytes += event.responseBytes;
        const host = hosts.get(event.host) ?? { requests: 0, responseBytes: 0 };
        host.requests += 1;
        host.responseBytes += event.responseBytes;
        hosts.set(event.host, host);
        const key = `${event.host}\u0000${event.route}`;
        const route = routes.get(key) ?? { host: event.host, route: event.route, requests: 0, responseBytes: 0 };
        route.requests += 1;
        route.responseBytes += event.responseBytes;
        routes.set(key, route);
      }
      const ratio = windowMs === 60_000 ? 1 : 60_000 / windowMs;
      return {
        windowMs,
        requests: total.requests,
        responseBytes: total.responseBytes,
        perMinute: {
          requests: Math.round(total.requests * ratio),
          responseBytes: Math.round(total.responseBytes * ratio),
        },
        byHost: [...hosts.entries()]
          .map(([host, group]) => ({ host, ...group }))
          .sort((left, right) => right.responseBytes - left.responseBytes),
        byRoute: [...routes.values()]
          .map((row) => ({ ...row }))
          .sort((left, right) => right.responseBytes - left.responseBytes),
      };
    },
    reset() {
      events = [];
    },
  };
}

/**
 * 进程级合计:把每个工作区的计量加在一起。
 *
 * `/health` 是**同步**路由(`scripts/verify.mjs` 与既有用例都同步读响应),而工作区
 * 根是异步解析出来的 —— 所以它拿不到「这次请求属于哪个根」。合计是诚实的答案:
 * 它回答「这个进程刚拉了多少、打到哪条 route」,而那正是诊断要看的东西。
 * @returns 合并后的快照。
 */
export function trafficTotal(): TrafficSnapshot {
  const merged: TrafficSnapshot = {
    windowMs: DEFAULT_WINDOW_MS,
    requests: 0,
    responseBytes: 0,
    perMinute: { requests: 0, responseBytes: 0 },
    byHost: [],
    byRoute: [],
  };
  const hosts = new Map<string, { host: string; requests: number; responseBytes: number }>();
  const routes = new Map<string, { host: string; route: string; requests: number; responseBytes: number }>();
  let requests = 0;
  let responseBytes = 0;
  for (const meter of meters.values()) {
    const snapshot = meter.snapshot();
    requests += snapshot.requests;
    responseBytes += snapshot.responseBytes;
    for (const row of snapshot.byHost) {
      const group = hosts.get(row.host) ?? { host: row.host, requests: 0, responseBytes: 0 };
      group.requests += row.requests;
      group.responseBytes += row.responseBytes;
      hosts.set(row.host, group);
    }
    for (const row of snapshot.byRoute) {
      const key = `${row.host}\u0000${row.route}`;
      const group = routes.get(key) ?? { host: row.host, route: row.route, requests: 0, responseBytes: 0 };
      group.requests += row.requests;
      group.responseBytes += row.responseBytes;
      routes.set(key, group);
    }
  }
  return {
    ...merged,
    requests,
    responseBytes,
    perMinute: { requests, responseBytes },
    byHost: [...hosts.values()].sort((left, right) => right.responseBytes - left.responseBytes),
    byRoute: [...routes.values()].sort((left, right) => right.responseBytes - left.responseBytes),
  };
}

/**
 * 一个工作区一份计量。
 *
 * 传空串表示「不知道是哪个工作区」(解析失败时的回退),它也拿一份,所以 `/health`
 * 永远答得出「最近这一分钟这个进程拉了多少」,而不是回一个空对象。
 * @param root - 工作区根。
 * @returns 该根的计量面。
 */
export function trafficMeterFor(root: string): TrafficMeter {
  let meter = meters.get(root);
  if (meter === undefined) {
    meter = createTrafficMeter();
    meters.set(root, meter);
  }
  return meter;
}

/** 丢掉全部计量(测试用;生产不需要)。 */
export function resetTrafficMeters(): void {
  meters.clear();
}
