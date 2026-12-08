// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 时间轴标记的 api。
 *
 * Vela 的 `chart.marks` 有一条 host 约定：**换市场后由 host 重新下发**（它自己不清空，
 * 见 `MarksControl` 的头注释）。所以核心在换标的/周期时把记住的那份**清空**并通知
 * 插件，插件自己决定新标的上要铺什么 —— 不清空的话，AAPL 的事件标记会画到 BTC 的
 * 时间轴上。
 *
 * @module dsh-invest/client/chart/contributions/marks
 */

import { describeError } from '../../../shared/errors.ts';
import type { MarksApi } from '../../../shared/chart-contributions/types.ts';

/** 核心侧的落地口：把一份标记铺到当前活动 cell。 */
export interface MarksStore {
  apply(marks: readonly unknown[]): void;
  defineGroup(group: unknown): void;
}

/** 带重铺能力的标记 api（`reset` 只给核心用）。 */
export interface MarksHandle extends MarksApi {
  /** 换市场：清掉记住的旧标记并铺空表。 */
  reset(): void;
}

/**
 * 造一个 `MarksApi`。
 * @param store - 落地口。
 * @param warn - 诊断出口。
 * @returns 标记 api。
 */
export function createMarksApi(store: MarksStore, warn: (message: string) => void): MarksHandle {
  let latest: readonly unknown[] = [];
  const apply = (next: readonly unknown[]): void => {
    latest = [...next];
    try {
      store.apply(latest);
    } catch (error) {
      warn(`标记: ${describeError(error)}`);
    }
  };
  return {
    add(mark) { apply([...latest, mark]); },
    set(marks) { apply(marks); },
    remove(id) {
      apply(latest.filter((mark) => {
        const candidate = typeof mark === 'object' && mark !== null ? mark as { id?: unknown } : {};
        return candidate.id !== id;
      }));
    },
    clear() { apply([]); },
    defineGroup(group) {
      try {
        store.defineGroup(group);
      } catch (error) {
        warn(`标记分组: ${describeError(error)}`);
      }
    },
    reset() {
      latest = [];
      try {
        store.apply([]);
      } catch (error) {
        warn(`标记清空: ${describeError(error)}`);
      }
    },
  };
}
