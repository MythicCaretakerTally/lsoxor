/**
 * 新执行会话的账户入参。
 *
 * 创建接口只认 `ExecutorSessionAccountInput`：paper 的账户 id 由会话 id 派生，
 * live/testnet 才引用真实账户。两个创建入口（管理页、启动器）共用这一份映射。
 *
 * @module dsh-invest/client/executor-session-create
 */

import type { ExecutorSessionAccountInput } from 'dsh-invest-executor-api';
import type { TradingAccount } from '../shared/trading/index.ts';
import { accountVenueOf } from './trading-account.ts';
import type { ExecutorInfo, TradingApi } from './trading-api.ts';

/** paper 目标只需要执行器的身份字段。 */
export interface PaperSessionTarget {
  readonly id: string;
  readonly venue?: string;
  readonly kind?: string;
  readonly marketType?: string;
  readonly market?: 'spot' | 'perp';
  readonly supportsLeverage?: boolean;
}

/** 执行会话 id；没有 crypto.randomUUID 的旧运行时用随机串兜底。 */
export function newExecutorSessionId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  const tail = uuid === undefined ? Math.random().toString(36).slice(2, 14) : uuid.replaceAll('-', '').slice(0, 12);
  return `es_${tail}`;
}

/** 账户对应的执行器信息；旧 host 没有分页时退回全量。 */
export async function executorInfoOf(api: TradingApi, executorId: string): Promise<ExecutorInfo | undefined> {
  if (typeof api.listExecutorsPage === 'function') {
    try {
      const page = await api.listExecutorsPage({ q: executorId, limit: 5 });
      const hit = page.executors.find((item) => item.id === executorId);
      if (hit !== undefined) return hit;
    } catch {
      // 查不到就退回全量，与旧 host 同一条路。
    }
  }
  if (typeof api.listExecutors !== 'function') return undefined;
  return (await api.listExecutors().catch(() => [])).find((item) => item.id === executorId);
}

/** paper 目标 → 账户入参；每个目标一本独立账。 */
export function paperSessionAccounts(
  executorSessionId: string,
  targets: readonly PaperSessionTarget[],
  initialCash: number,
  leverage: string,
): ExecutorSessionAccountInput[] {
  const parsedLeverage = leverage.trim() === '' ? undefined : Number(leverage);
  return targets.map((target) => {
    const venue = target.venue ?? '';
    const kind = target.kind ?? target.marketType ?? (target.market === 'perp' ? 'perp' : 'spot');
    return {
      executorId: target.id,
      pluginId: venue,
      kind,
      mode: 'paper',
      accountId: `paper:${executorSessionId}:${target.id.replaceAll(':', '-')}`,
      venue,
      accountRef: `paper:${executorSessionId}:${target.id}`,
      initialCash,
      ...((target.supportsLeverage ?? target.market === 'perp') && parsedLeverage !== undefined
        ? { leverage: parsedLeverage }
        : {}),
      // 纸面永续引擎是净持仓 + 全仓；这两个是它的真实出生事实，不是猜的。
      ...((target.supportsLeverage ?? target.market === 'perp')
        ? { marginMode: 'cross' as const, positionMode: 'one-way' as const }
        : {}),
    };
  });
}

/** live/testnet 账户 → 账户入参。 */
export function sessionAccountOf(account: TradingAccount, info: ExecutorInfo | undefined): ExecutorSessionAccountInput {
  const venue = info?.venue ?? accountVenueOf(account);
  return {
    executorId: account.executorId,
    pluginId: venue,
    kind: info?.kind ?? info?.marketType ?? '',
    mode: account.mode === 'testnet' ? 'testnet' : 'live',
    accountId: account.id,
    venue,
    accountRef: account.id,
    ...(account.leverage === undefined ? {} : { leverage: account.leverage }),
    ...(account.marginMode === undefined ? {} : { marginMode: account.marginMode }),
    ...(account.positionMode === undefined ? {} : { positionMode: account.positionMode }),
  };
}
