// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 场景行的结构化身份。
 *
 * 卡片不再从代码段猜场所：`target` 是数据源在适配时写下来的 `{ venue, ticker }`
 * （venue 是它能直接打开/报价的场所，ticker 是那个场所的写法）。没有 `target` 的行
 * 仍可点开 —— 退成裸代码，由目录解析场所 —— 但拿不到行级报价，价格按数据集自己的
 * 刷新节奏更新。
 *
 * @module dsh-invest-home/client/discover/cards/row-target
 */

/** 一行标的的身份。 */
export interface RowTarget {
  readonly venue?: string;
  readonly ticker: string;
}

import type { QuoteBatchState, WatchlistQuote } from 'dsh-invest/client/service';

/** 报价面要的身份：venue 必填，缺了就不订阅这一行。 */
export interface QuoteTarget {
  readonly venue: string;
  readonly ticker: string;
}

/**
 * 从载荷行读 `target`。
 * @param row - 载荷里的一行。
 * @param ticker - 展示用的代码；行里没有身份时用它。
 * @returns 结构化身份。
 */
export function rowTargetOf(row: Readonly<Record<string, unknown>>, ticker: string): RowTarget {
  const raw = row['target'];
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    const record = raw as Record<string, unknown>;
    const sourceTicker = typeof record['ticker'] === 'string' ? record['ticker'].trim() : '';
    if (sourceTicker !== '') {
      const venue = typeof record['venue'] === 'string' ? record['venue'].trim() : '';
      return { ...(venue === '' ? {} : { venue }), ticker: sourceTicker };
    }
  }
  return { ticker };
}

/**
 * 可选身份：载荷没给 `target` 时 undefined（这一行没有可打开的目标）。
 * @param row - 载荷里的一行。
 * @returns 结构化身份；行里没有时 undefined。
 */
export function optionalRowTargetOf(row: Readonly<Record<string, unknown>>): RowTarget | undefined {
  const raw = row['target'];
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const ticker = typeof record['ticker'] === 'string' ? record['ticker'].trim() : '';
  if (ticker === '') return undefined;
  const venue = typeof record['venue'] === 'string' ? record['venue'].trim() : '';
  return { ...(venue === '' ? {} : { venue }), ticker };
}

/**
 * 行的报价身份；没有 venue 时 undefined（不订阅这一行）。
 * @param target - 行身份。
 * @returns 报价身份。
 */
export function quoteTargetOf(target: RowTarget): QuoteTarget | undefined {
  return target.venue === undefined ? undefined : { venue: target.venue, ticker: target.ticker };
}

/**
 * 一行在当前报价批次里的最新价；这一行没有场所或批次缺席时 undefined。
 * @param quotes - `useQuoteBatch` 的视图。
 * @param target - 行身份。
 * @returns 最新报价。
 */
export function quoteOfRow(quotes: QuoteBatchState | undefined, target: RowTarget): WatchlistQuote | undefined {
  const key = quoteTargetOf(target);
  return key === undefined ? undefined : quotes?.quoteOf(key);
}
