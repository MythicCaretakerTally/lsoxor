// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 详情报价的订阅源与读取点。
 *
 * ticker 帧只落在 header 报价与报价块上：正文（盘口、资讯、简况）与报价无关，
 * 不该跟着每帧重建。频道仍在页面上只订一条（`useDataNeed` 按 need 合并）。
 *
 * @module dsh-invest/client/instrument/quote-source
 */

import { useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import type { StreamTicker } from '../../shared/invest/stream.ts';
import type { Need } from '../mux/needs.ts';
import { useDataNeed } from '../use-data-need.ts';
import { detailQuoteOf } from './quote.ts';
import type { DetailContext, DetailQuote, QuoteHint } from './types.ts';

/** 报价槽：一份 ticker 投影，同值不通知。 */
export interface DetailQuoteSlot {
  getSnapshot(): DetailQuote | undefined;
  subscribe(listener: () => void): () => void;
  set(quote: DetailQuote | undefined): void;
}

const QUOTE_KEYS = [
  'price',
  'changePct',
  'change',
  'prevClose',
  'open',
  'high',
  'low',
  'volume',
  'amount',
  'asOf',
] as const satisfies readonly (keyof DetailQuote)[];

function sameQuote(left: DetailQuote | undefined, right: DetailQuote | undefined): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined) return false;
  return QUOTE_KEYS.every((key) => left[key] === right[key]);
}

/**
 * 造一个报价槽。
 * @param initial - 首帧（通常只由 `quoteHint` 投影出来）。
 * @returns 槽；`set` 传同一个值时不通知订阅者。
 */
export function createDetailQuoteSlot(initial?: DetailQuote): DetailQuoteSlot {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set(quote) {
      if (sameQuote(current, quote)) return;
      current = quote;
      for (const listener of [...listeners]) listener();
    },
  };
}

const NEVER_SUBSCRIBE = (): (() => void) => () => undefined;

/**
 * 订阅 ticker 并把投影写进报价槽；不渲染节点。
 * @param props - need、挂载开关、首屏 hint 与目标槽。
 * @returns null。
 */
export function DetailQuoteSource(props: {
  readonly need: Need | undefined;
  readonly active: boolean;
  readonly hint?: QuoteHint;
  readonly slot: DetailQuoteSlot;
}): null {
  const state = useDataNeed<StreamTicker>(props.need, { active: props.active });
  const quote = useMemo(
    () => detailQuoteOf(state.status === 'ready' ? state.value : undefined, props.hint),
    [state, props.hint],
  );
  /*
   * 用 layout effect：切标的时先把旧标的的价换成 hint，再画下一帧；
   * passive effect 会让旧价多留一帧。
   */
  useLayoutEffect(() => { props.slot.set(quote); }, [props.slot, quote]);
  return null;
}

/**
 * 读取当前报价，只在报价变化时重渲染调用的组件。
 *
 * ctx 没有订阅面（测试里的手写 ctx）时退回它带的 `quote` 值。
 * @param ctx - 详情上下文。
 * @returns 当前报价。
 */
export function useDetailQuote(ctx: DetailContext): DetailQuote | undefined {
  return useSyncExternalStore(
    ctx.subscribeQuote ?? NEVER_SUBSCRIBE,
    () => ctx.quote,
    () => ctx.quote,
  );
}
