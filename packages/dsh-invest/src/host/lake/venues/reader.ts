// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `investLake` 的读面：把湖运行时的 `LakeRouteDeps` 折成一组读取方法。
 *
 * 依赖是**晚绑定**的：`deps()` 在 webServer 注入回调里才有值，插件在 `apply` 时
 * 拿不到它。所以这里不缓存 deps，每次调用现取；取不到就抛 `lake-unavailable`，
 * 与「返回空数组」严格区分 —— 空数组是在说「湖里没有数据」，而这时湖根本还没起来。
 *
 * `ensureFunding` 要写盘、要碰 registry，只有服务面有那些依赖；读面留一个会抛错的
 * 占位实现，由 `createLakeService` 覆盖。
 *
 * @module dsh-invest/host/lake/venues/reader
 */

import type { RangeSpec } from '../../../shared/market/series.ts';
import { coverageOf } from '../coverage.ts';
import { impossibleForMarket } from '../health.ts';
import { fundingCoverage, readFunding } from '../funding.ts';
import { readInstrument } from '../instrument.ts';
import { seriesIdOf } from '../paths.ts';
import { readSeries } from '../read.ts';
import { recordBars } from '../record.ts';
import { removeSettlement } from '../settlements.ts';
import { lakeTimeframeMs, type SeriesKey } from '../types.ts';
import type { LakeRouteDeps } from '../routes.ts';
import type { LakeReader, LakeReadResult, MissingSegment } from './service.ts';

/** bar 覆盖的容差：允许缺一根（边界对齐/收盘延迟），缺两根才算缺口。 */
const BAR_GAP_FACTOR = 1.5;
/** 读面回填 Intent 的 requestId 前缀（一条序列一条，见 `ensure`）。 */
const READER_INTENT_PREFIX = 'lake-reader:';

/**
 * 删一条读面自己的回填 Intent：与 `DELETE /lake/intents/:id` 同一套清理。
 *
 * 只删命令会留下指向不存在 Intent 的暂停/完成/结算事实（界面里表现为「暂停了一条已经
 * 不在的任务」），所以三样一起清。尝试日志是历史，保留。
 *
 * 结算孤儿不会在界面上现形（投影只遍历现存 Intent），只会在结算表里长期
 * 累积已删任务 —— 正因如此它没法靠症状发现，必须与删除路由同口径在删除点清掉。
 *
 * 但结算清理是尽力而为：让一个坏文件挡住读面回填，比留下一条界面上看不见的孤儿结算
 * 严重得多。Intent 已经删掉，这里只告警；坏文件原样留在盘上，等修好后再清。
 */
async function removeReaderIntent(current: LakeRouteDeps, intentId: string): Promise<void> {
  await current.intents.remove(intentId);
  await current.suppressions.removeIntent(intentId);
  await current.completions.remove(intentId);
  await removeSettlement(current.root, intentId).catch((error: unknown) => {
    current.warn(`[lake] 清理回填 Intent ${intentId} 的结算失败：${error instanceof Error ? error.message : String(error)}`);
  });
}

/**
 * 在 `[range.from, range.to]` 内找覆盖缺口。
 *
 * `times` 是已覆盖的记录时刻（bar 传空数组，只看首尾）。容差用于吸收边界抖动：
 * 恰好缺一根 bar / 资金费间隔略大于上一个间隔都不该被当成「数据不全」。
 *
 * @param range - 请求区间（两端闭）。
 * @param covered - 已有覆盖的首尾；`undefined` 表示完全没有数据。
 * @param times - 覆盖内的记录时刻，升序。
 * @param toleranceMs - 允许的最大空洞。
 * @returns 缺失段；空数组表示完整。
 */
export function missingSegments(
  range: { readonly from: number; readonly to: number },
  covered: { readonly first: number; readonly last: number } | undefined,
  times: readonly number[],
  toleranceMs: number,
): MissingSegment[] {
  if (range.to < range.from) return [];
  if (covered === undefined) return [{ from: range.from, to: range.to }];

  const missing: MissingSegment[] = [];
  if (range.from < covered.first && covered.first - range.from > toleranceMs) {
    missing.push({ from: range.from, to: covered.first });
  }

  const start = Math.max(range.from, covered.first);
  const end = Math.min(range.to, covered.last);
  let previous = start;
  for (const time of times) {
    if (time < start || time > end) continue;
    if (time - previous > toleranceMs) missing.push({ from: previous, to: time });
    if (time > previous) previous = time;
  }

  if (range.to > covered.last && range.to - covered.last > toleranceMs) {
    missing.push({ from: covered.last, to: range.to });
  }
  return missing;
}

/**
 * 读面 + 「读即订阅」。
 *
 * `touch` 只加在这里、不加进 `LakeReader`（`venues/service.ts` 的服务面归别人）：
 * 共享行情面按结构类型认它（`LakeReaderLike.touch?`），不 import 这个类型。
 */
export type LakeReaderWithTouch = LakeReader & {
  /**
   * 把这次读的窗口交给湖（等价于 `ensure(range, { backfill: true })`）。
   * @param key - 序列。
   * @param sinceMs - 窗口起点的**绝对时间戳**（不是「多久以前」）。
   */
  touch(key: SeriesKey, sinceMs: number): Promise<void>;
};

/**
 * 造读面。
 * @param deps - 湖运行时依赖的读取器；运行时起来之前返回 `undefined`。
 * @returns 读面；任何调用在依赖未就绪时抛 `lake-unavailable`。
 */
export function createLakeReader(deps: () => LakeRouteDeps | undefined): LakeReaderWithTouch {
  const required = (): LakeRouteDeps => {
    const current = deps();
    if (current === undefined) throw new Error('lake-unavailable');
    return current;
  };

  /** `ensure` 的实现；`touch` 也走它（同一个回填语义，不另造一条）。 */
  const ensureOf = async (
    key: SeriesKey,
    range: { from: number; to: number },
    options?: { backfill?: boolean },
  ): Promise<LakeReadResult> => {
    const current = required();
    const covered = await coverageOf(current.root, key);
    const missing = missingSegments(
      range,
      covered === undefined ? undefined : { first: covered.firstTs, last: covered.lastTs },
      [],
      lakeTimeframeMs(key.tf) * BAR_GAP_FACTOR,
    );
    /*
     * 旧的持久回填队列已下线（Task 15）。排回填现在等价于建一条 range Intent：
     * 精确到一条序列、快照冻结，调度器按覆盖续拉。返回值从队列号变成 Intent id。
     *
     * 每条序列**只留一条** reader 自己的 Intent（requestId 固定为序列 id）：读面的
     * 窗口是滚动的，按 `from/to` 建单会让 Intent 表随每次读长一条、已完成的
     * 一次性 Intent 永远没人回收。
     *
     * 替换的判据是「旧的**已完成**」而不是「旧的没盖住当前窗口」：
     *  - 旧的还有缺口（滚动窗口只往后走、或这次只看其中一段）→ 合并窗口
     *    `[min(from), max(to)]`，否则旧窗口没做完的部分会被这次读悄悄丢掉；
     *  - 旧的已经覆盖完 → 换一条新的（删一条已完成的命令不丢任何工作）。
     * 暂停中的 reader Intent 不删也不建（尊重用户的暂停），这次读只是不排回填。
     */
    let jobId: string | undefined;
    if (options?.backfill === true && missing.length > 0) {
      /*
       * 市场不支持这条序列的 kind/tf 时不要建 Intent：调度器每一拍都会把它裁掉、
       * 永远不写完成，于是它既不会带来数据，又会在 `pendingJobs` 里挂成永久待办。
       * 读面照实回答缺段，让上层决定降级；别用一条注定 blocked 的任务冒充「已排期」。
       */
      const market = current.market(key.venue, key.marketType);
      if (market !== undefined && impossibleForMarket({ kinds: [key.kind], tfs: [key.tf] }, market)) {
        return { complete: false, missing };
      }
      const requestId = `${READER_INTENT_PREFIX}${seriesIdOf(key)}`;
      const at = current.now();
      const file = await current.intents.read();
      const existing = file.intents.find((intent) => intent.requestId === requestId);
      let wanted: { from: number; to: number } = { from: range.from, to: range.to };
      let reuse = false;
      if (existing !== undefined) {
        const paused = (await current.suppressions.read()).items.some(
          (item) => item.scope.kind === 'intent' && item.scope.intentId === existing.id,
        );
        if (paused) {
          return { complete: missing.length === 0, missing };
        }
        const target = existing.target;
        const oldMissing = target.kind === 'range'
          ? missingSegments(
            { from: target.from, to: target.to },
            covered === undefined ? undefined : { first: covered.firstTs, last: covered.lastTs },
            [],
            lakeTimeframeMs(key.tf) * BAR_GAP_FACTOR,
          )
          : undefined;
        const done = oldMissing !== undefined && oldMissing.length === 0;
        if (target.kind === 'range' && !done) {
          wanted = {
            from: Math.min(target.from, range.from),
            to: Math.max(target.to, range.to),
          };
          if (target.from === wanted.from && target.to === wanted.to) {
            jobId = existing.id;
            reuse = true;
          }
        } else if (target.kind === 'range' && done
          && target.from <= range.from && target.to >= range.to) {
          jobId = existing.id;
          reuse = true;
        }
        if (!reuse) await removeReaderIntent(current, existing.id);
      }
      if (!reuse && jobId === undefined) {
        jobId = (await current.intents.create({
          requestId,
          venue: key.venue,
          marketType: key.marketType,
          target: { kind: 'range', from: wanted.from, to: wanted.to },
          selector: { kind: 'list', symbols: [key.symbol], frozen: true, resolvedAt: at },
          kinds: [key.kind],
          tfs: [key.tf],
        }, at)).intent.id;
      }
    }
    return { complete: missing.length === 0, missing, ...(jobId === undefined ? {} : { jobId }) };
  };

  return {
    get root(): string {
      return required().root;
    },

    async listSeries(query) {
      return await required().listSeries(query);
    },

    async readSeries(key, range: RangeSpec) {
      const current = required();
      return await readSeries({ root: current.root, cache: current.cache }, key, range);
    },

    async readFunding(key, range) {
      return await readFunding({ root: required().root }, key, range);
    },

    async readInstrument(key) {
      // instrument.json 的路径只由 venue/marketType/symbol 决定；kind/tf 是 SeriesKey 的结构占位。
      const current = required();
      return await readInstrument(current.root, current.cache, { ...key, kind: 'trade', tf: '5m' });
    },

    async coverage(key) {
      return await coverageOf(required().root, key);
    },

    async fundingCoverage(key) {
      return await fundingCoverage(required().root, key);
    },

    async instruments(venue, marketType) {
      // 名录在 `_cache/lake.sqlite`：按市场定向查，不把二十万行读出来再 filter。
      return required().cache.instrumentsOf(venue, marketType);
    },

    async record(key, bars): Promise<void> {
      const current = required();
      await recordBars(
        { root: current.root, cache: current.cache, warn: () => { /* 写湖的诊断走调用方 */ }, now: () => Date.now() },
        key,
        bars,
      );
    },

    ensure: ensureOf,

    /**
     * 当前湖市场声明的 kind/tf 是否覆盖这条序列。
     *
     * 图表读（`shared-feed`）在进湖前先问它：history 能力可以比湖宽（腾讯能读 1m，
     * 但湖驱动只归档 1d），不该为这种周期白读湖、更不该排一条注定 blocked 的回填。
     * 湖还没起来时返回 true（fail open），让读取路径照旧给出 `lake-unavailable` 诊断。
     */
    supportsSeries(key) {
      const current = deps();
      if (current === undefined) return true;
      const market = current.market(key.venue, key.marketType);
      return market !== undefined && market.kinds.includes(key.kind) && market.timeframes.includes(key.tf);
    },

    /**
     * 读即订阅：把本次读的窗口交给湖的回填 Intent。
     *
     * 与 `ensure` 是同一条路径（不是另写一份排队逻辑）：湖没起来时同样抛
     * `lake-unavailable`，读面不假装订阅成功。
     */
    async touch(key, sinceMs) {
      await ensureOf(key, { from: sinceMs, to: required().now() }, { backfill: true });
    },

    async ensureFunding(): Promise<LakeReadResult> {
      throw new Error('lake: ensureFunding 由 investLake 服务提供，读面不实现');
    },
  };
}
