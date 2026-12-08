/**
 * 行情历史给**子插件**的窄门面（`ctx.invest.history`）。
 *
 * 子插件只许 `import type` 核心，拿不到 `barsHistory()`；所以自选的分时 spark 与
 * 行情页的指数 trends 要经这里读写同一份存储。只暴露「线」——K 线仍由核心的
 * provider 读穿透处理，不需要第二套写路径。
 *
 * @module dsh-invest/client/history/api
 */

import { barsHistory, type BarsHistory } from './bars-store.ts';
import { historyKeyOf, type HistoryIdentity, type HistoryLinePoint } from './types.ts';

/** 一条线序列的身份；形状与内部的 {@link HistoryIdentity} 相同。 */
export type HistoryLineQuery = HistoryIdentity;

/** 子插件能看到的行情历史面。 */
export interface InvestHistoryApi {
  /** 读一条线序列；没有时 undefined。 */
  readLine(query: HistoryLineQuery): Promise<readonly HistoryLinePoint[] | undefined>;
  /** 覆盖写一条线序列（spark / trends 是「最近一窗」，不 merge）。 */
  writeLine(query: HistoryLineQuery, points: readonly HistoryLinePoint[]): Promise<void>;
}

/**
 * 造子插件门面。
 * @param store - 历史库；缺省页面单例。
 * @returns 读写面。
 */
export function createInvestHistoryApi(store: BarsHistory = barsHistory()): InvestHistoryApi {
  return {
    async readLine(query) {
      const key = historyKeyOf(query);
      if (key === undefined) return undefined;
      const record = store.recordLine(key) ?? await store.readLine(key);
      return record?.points;
    },
    async writeLine(query, points) {
      if (points.length === 0) return;
      await store.writeLine(query, points);
    },
  };
}
