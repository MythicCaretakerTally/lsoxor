// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 行情湖的命中率:一次读到底是从哪一层拿到的。
 *
 * 为什么要有它:湖的存储、同步、压实、自动订阅都实现了,但「它有没有被用上」一直
 * 没有答案 —— 实测时它其实一次都没命中(读路径只在整窗已收盘且完全覆盖时才查湖),
 * 而这件事只有抓包才看得出来。四个计数 + 一个占比,让这类空转在下一次立刻可见。
 *
 * 两条边界:
 *  1. **只记事实**:不判断「命中率太低」,阈值与告警属于调用方。
 *  2. **进程级单例**:`/health` 是同步路由(拿不到异步解析出来的工作区根),与
 *     `traffic` 同一条口径 —— 报的是这个进程的合计。
 *
 * @module dsh-invest/host/feed/lake-stats
 */

/** 一次读的来源。 */
export type FeedSource = 'memory' | 'live' | 'lake' | 'upstream';

/** 快照。 */
export interface LakeStatsSnapshot {
  readonly hits: Record<FeedSource, number>;
  /** 为了补缺口而额外发出的上游请求数。 */
  readonly gapFetches: number;
  /** 补缺口补回来的 bar 根数。 */
  readonly gapBars: number;
  /** 湖命中占全部读的比例;一次都没读过时是 0(不是 NaN)。 */
  readonly hitRate: number;
}

/** 计数面。 */
export interface LakeStats {
  record(source: FeedSource): void;
  recordGap(bars: number): void;
  snapshot(): LakeStatsSnapshot;
  reset(): void;
}

const zeroHits = (): Record<FeedSource, number> => ({ memory: 0, live: 0, lake: 0, upstream: 0 });

/**
 * 取进程级的计数器。
 * @returns 计数面。
 */
export function lakeStats(): LakeStats {
  return singleton;
}

const singleton: LakeStats = (() => {
  let hits = zeroHits();
  let gapFetches = 0;
  let gapBars = 0;
  return {
    record(source) {
      hits = { ...hits, [source]: hits[source] + 1 };
    },
    recordGap(bars) {
      gapFetches += 1;
      gapBars += Math.max(0, bars);
    },
    snapshot() {
      const total = hits.memory + hits.live + hits.lake + hits.upstream;
      return {
        hits: { ...hits },
        gapFetches,
        gapBars,
        hitRate: total === 0 ? 0 : hits.lake / total,
      };
    },
    reset() {
      hits = zeroHits();
      gapFetches = 0;
      gapBars = 0;
    },
  };
})();
