// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 策略 → 执行会话的正向索引（`strategies.json` 的 `executorSessionIds`）。
 *
 * 会话 header 里的 `strategy.strategyId` 是同一事实的反向读法；正向索引让策略页
 * 与 agent 不必扫全部会话库就能答出「这条策略跑过什么」。写失败只告警：header
 * 已经落盘，关系仍有权威来源。
 *
 * @module dsh-invest/host/trading/strategy-sessions
 */

import type { Strategy } from '../../shared/trading/index.ts';
import { describeError } from '../../shared/errors.ts';
import type { CollectionStore } from './collection-store.ts';

/** CAS 冲突时的重试次数；并发创建多个会话才会撞上。 */
const MAX_ATTEMPTS = 3;

/**
 * 把一次会话创建记到策略上。
 *
 * 策略不存在（例如回测用了合成 id）时直接返回 false：没有可写的记录。
 * @param strategies - 工作区的策略集合。
 * @param strategyId - 会话 header 里那条策略 id。
 * @param executorSessionId - 新建的执行会话 id。
 * @param warn - 诊断出口；缺省静默。
 * @returns 关系是否已经写在策略上。
 */
export async function recordStrategySession(
  strategies: CollectionStore<Strategy>,
  strategyId: string,
  executorSessionId: string,
  warn?: (message: string) => void,
): Promise<boolean> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    try {
      const snapshot = await strategies.read();
      const strategy = snapshot.items.find((item) => item.id === strategyId);
      if (strategy === undefined) return false;
      const ids = strategy.executorSessionIds ?? [];
      if (ids.includes(executorSessionId)) return true;
      await strategies.update(
        strategyId,
        { executorSessionIds: [...ids, executorSessionId] },
        snapshot.revision,
      );
      return true;
    } catch (error) {
      // revision 被别的写者推进了就重读一次；别的错误（坏文件、无权限）重试也没用。
      if (!(error instanceof Error) || error.message !== 'stale-revision') {
        warn?.(`[dsh-invest] 记录策略 ${strategyId} 与会话 ${executorSessionId} 的关系失败:${describeError(error)}`);
        return false;
      }
    }
  }
  warn?.(`[dsh-invest] 记录策略 ${strategyId} 与会话 ${executorSessionId} 的关系失败:revision 连续冲突`);
  return false;
}
