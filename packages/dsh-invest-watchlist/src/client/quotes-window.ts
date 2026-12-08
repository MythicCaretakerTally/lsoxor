/**
 * 可见窗口归一:可见行 → 结构化报价目标;可见列 → 字段并集;核心面 → 推送面。
 *
 * 纯函数,`surface` 只负责把 grid 报的可见行与当前可见列传进来。
 *
 * @module dsh-invest-watchlist/client/quotes-window
 */

import type {
  InvestWorkbenchServiceLike,
  QuotesDeltaFrame,
} from 'dsh-invest/client/service';
import type { ResolvedColumn } from './columns.ts';
import type { WatchlistQuotesStream } from './store.ts';

type QuotesFace = NonNullable<InvestWorkbenchServiceLike['quotes']>;

/**
 * 可见列声明的字段并集（去重、排序）。
 * @param columns - 当前**可见**列。
 * @returns 字段 id。
 */
export function quotesFieldsOf(columns: readonly ResolvedColumn[]): string[] {
  return [...new Set(columns.flatMap((column) => column.contribution.data ?? []))].sort();
}

/**
 * 核心面 → 自选 store 的推送面。
 *
 * 只认按行订阅的结构化面(`subscribeRows`);没有它的部署返回 undefined,
 * store 回退 HTTP 轮询。
 * @param face - `ctx.invest.quotes`;缺席时 undefined。
 * @returns store 用的订阅面。
 */
export function quotesStreamOf(
  face: QuotesFace | undefined,
  features?: readonly string[],
): WatchlistQuotesStream | undefined {
  if (face === undefined) return undefined;
  const subscribeRows = face.subscribeRows;
  if (typeof subscribeRows !== 'function') return undefined;
  if (features !== undefined && !features.includes('quoteFields')) return undefined;
  const delta = features?.includes('tableDelta') === true;
  return {
    subscribe(window, onQuotes, onError, onStatus, onDelta) {
      return subscribeRows.call(face, {
        ...window,
        ...(delta ? { delta: true } : {}),
      }, {
        onQuotes,
        ...(onDelta === undefined || !delta
          ? {}
          : { onQuotesDelta: (next: QuotesDeltaFrame) => onDelta(next) }),
        ...(onError === undefined ? {} : { onError: (code: string, message: string) => onError({ code, message }) }),
        ...(onStatus === undefined ? {} : { onStatus }),
      });
    },
  };
}
