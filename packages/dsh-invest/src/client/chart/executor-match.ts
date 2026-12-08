/**
 * 图表标的 → executor 的匹配。
 *
 * 入参是**结构化**身份：venue + 规范市场键。不从 ticker 串猜市场 —— 现货与
 * USDⓈ-M 常常同名（`BTCUSDT`），按形状判 market 正是「把一张现货单送进合约账户」
 * 的来源，而图表文档里本来就有 `instrument.venue` / `instrument.market`。
 *
 * ticker 只在票据里当默认标的，最终由执行器自己报的 instrument 清单校验。
 *
 * @module dsh-invest/client/chart/executor-match
 */

import { marketOfKey } from '../../shared/invest/identity.ts';
import type { TradingAccount } from '../../shared/trading/index.ts';
import type { ExecutorInfo } from '../trading-api.ts';

/** 一个可点的执行器；live/testnet 必须带账户，paper 自己就是账户。 */
export interface ExecutorMatch {
  readonly executor: ExecutorInfo;
  /** live/testnet 必须带账户；paper 没有独立账户。 */
  readonly account?: TradingAccount;
}

/** 匹配用的标的身份。`market` 缺省表示图表没有声明市场轴（单市场 venue）。 */
export interface ChartSubject {
  /** venue / provider id。 */
  readonly venue: string;
  /** 规范市场键（`spot` / `linear-usdt` / `inverse-btc` …）。 */
  readonly market?: string;
}

/** 执行器属于现货还是衍生品；账户条按它收窄到图表同一类市场。 */
export function executorMarketOf(executor: ExecutorInfo): 'spot' | 'perp' {
  if (executor.market === 'perp' || executor.kind === 'perp' || executor.marketType === 'perp') return 'perp';
  const family = executor.marketType === undefined ? undefined : marketOfKey(executor.marketType)?.family;
  return family === 'perp' || family === 'future' || family === 'option' ? 'perp' : 'spot';
}

/** 规范市场键 → 票据口径的 `spot` / `perp`；键不认识时 undefined（不猜）。 */
function familyOfMarket(market: string | undefined): 'spot' | 'perp' | undefined {
  if (market === undefined || market.trim() === '') return undefined;
  const family = marketOfKey(market)?.family;
  if (family === undefined) return undefined;
  return family === 'perp' || family === 'future' || family === 'option' ? 'perp' : 'spot';
}

function modeRank(mode: string | undefined): number {
  if (mode === 'live') return 0;
  if (mode === 'testnet') return 1;
  return 2;
}

/**
 * 按标的身份找 executor。venue 必须一致；市场类型只做优先排序，不做硬过滤
 * （provider 可能只暴露一个执行器，硬过滤会让面板空着）。
 *
 * 一个 executor 的每个 live/testnet 账户各出一条，账户条才能真正列出账户；
 * paper 没有独立账户，只用执行器本身一条。
 *
 * @param executors - `/executors` 的清单。
 * @param accounts - 交易账户；live/testnet 必须在其中找到同 executor 的账户。
 * @param subject - 图表标的的 venue 与（可选的）市场键。
 * @returns 按匹配度排序的候选；空表示这张图没有可下单的执行器。
 */
export function matchingExecutors(
  executors: readonly ExecutorInfo[],
  accounts: readonly TradingAccount[],
  subject: ChartSubject,
): readonly ExecutorMatch[] {
  const venue = subject.venue.trim().toLowerCase();
  if (venue === '') return [];
  const hint = familyOfMarket(subject.market);
  const rows: Array<{ match: ExecutorMatch; rank: number }> = [];
  for (const executor of executors) {
    const mode = executor.mode ?? executor.modes[0];
    const executorVenue = (executor.venue ?? '').toLowerCase();
    if (executorVenue !== venue) continue;
    const books: readonly (TradingAccount | undefined)[] = mode === 'paper'
      ? [undefined]
      : accounts.filter((item) => item.executorId === executor.id && item.mode === mode);
    const rank = (modeRank(mode) * 10) + (hint === undefined || executorMarketOf(executor) === hint ? 0 : 1);
    for (const account of books) {
      rows.push({ match: { executor, ...(account === undefined ? {} : { account }) }, rank });
    }
  }
  return rows.sort((left, right) => left.rank - right.rank).map((row) => row.match);
}
