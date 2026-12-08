/**
 * 成分股/持仓可见块的批量行情。
 *
 * 一条 dataset 订阅 = 一块最多 100 只的一次上游请求，宿主按 5s 轮询刷新。滚动
 * 到下一块时 `symbols` 变化，`useDataset` 自己换订阅（旧句柄在 effect 清理里
 * 拆掉），所以页面只挂着**当前可见块**的报价，不会累积十几条轮询。
 *
 * 报价按 symbol 合并保留最近 4 块：滚回上一块时不必等网络就有数，同时给映射
 * 一个硬上限，滚完 2000 多只也不会无限涨。
 *
 * 不读 7 天的行情快照缓存：成分名单可以旧，价格不行。`data.peek` 仍会先给
 * 本会话最近一帧，首屏不必等一轮网络。
 *
 * @module dsh-invest-market/client/detail-tabs/constituent-quotes
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { InvestDataApi } from 'dsh-invest/client/service';
import type { BatchQuote, BatchQuotesPayload } from '../market-data.ts';
import { useDataset } from '../use-dataset.ts';
import { SCENE_CONSTITUENT_QUOTES } from '../../shared/instrument-scenes.ts';

/** 场景：成分股/持仓可见块的批量报价（腾讯批量报价自荐）。 */
export const CONSTITUENT_QUOTES_SCENE = SCENE_CONSTITUENT_QUOTES;

/** 与 provider 的 `QUOTES_MAX_SYMBOLS` 同一上限；多出来的行本块先不报价。 */
export const CONSTITUENT_QUOTES_MAX = 100;

/** 报价映射最多留几块；滚回去时旧块还能先画，但不会无限涨。 */
export const CONSTITUENT_QUOTES_KEEP = 400;

/** 一次订阅的渲染出口。 */
export interface ConstituentQuoteFeedProps {
  readonly data: InvestDataApi;
  /** 不带 `tencent:` 的腾讯代码（`sh600519`）。 */
  readonly symbols: readonly string[];
  /** `requested` 是这次订阅的代码：用来删掉它们上一轮的旧价。 */
  readonly onQuotes: (quotes: readonly BatchQuote[], requested: readonly string[]) => void;
}

/**
 * 订阅一块行情；自己不画任何东西，只把帧交回父组件。
 * @param props - 数据面、代码与回调。
 * @returns null。
 */
export function ConstituentQuoteFeed(props: ConstituentQuoteFeedProps): null {
  const { data, symbols, onQuotes } = props;
  const requestedKey = symbols.join(',');
  const state = useDataset<BatchQuotesPayload>(
    data,
    CONSTITUENT_QUOTES_SCENE,
    { symbols: requestedKey },
    undefined,
    { scene: true },
  );
  useEffect(() => {
    if (state.status === 'ready') {
      // provider 载荷不认时宁可没有报价，也不让一个坏帧把整张表打崩。
      onQuotes(Array.isArray(state.value.quotes) ? state.value.quotes : [], symbols);
    } else if (state.status === 'empty' || state.status === 'error') {
      // 这一块彻底取不到：删掉这些代码的旧价，不要拿上一轮冒充本轮。
      onQuotes([], symbols);
    }
    // `requestedKey` 覆盖 symbols 的内容；数组本身不参与依赖。
  }, [state, onQuotes, requestedKey]);
  return null;
}

/** 两个代码数组是否同一份（顺序也相同）。 */
function sameSymbols(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((one, at) => one === right[at]);
}

/**
 * 可见块的行情状态 + 上报入口。
 *
 * 调用方把 `quotes` 交给名单、把 `feed` 渲染在树里；`symbols` 不含腾讯之外的
 * 标的，所以 FMP 持仓不会误订阅。
 * @param data - 浏览器数据面。
 * @param enabled - 这一块是不是真的被看着。预热（相邻 tab 的离屏正文）里传 false：
 *   名单可以先取回来，但 100 只一批的报价轮询等真正切过去再挂。
 * @returns 行情映射、当前代码、代码上报回调与订阅节点。
 */
export function useConstituentQuotes(data: InvestDataApi, enabled = true): {
  readonly quotes: ReadonlyMap<string, BatchQuote>;
  readonly onSymbolsChange: (rows: readonly { readonly venue?: string; readonly ticker: string }[]) => void;
  readonly feed: ReactNode;
} {
  const [symbols, setSymbols] = useState<readonly string[]>([]);
  const [quotes, setQuotes] = useState<ReadonlyMap<string, BatchQuote>>(() => new Map());

  const onSymbolsChange = useCallback((rows: readonly { readonly venue?: string; readonly ticker: string }[]) => {
    if (!enabled) return;
    const next = [...new Set(rows
      .filter((row) => row.venue === 'tencent')
      .map((row) => row.ticker)
      .filter((ticker) => ticker !== ''))]
      .slice(0, CONSTITUENT_QUOTES_MAX);
    setSymbols((previous) => (sameSymbols(previous, next) ? previous : next));
  }, [enabled]);

  const onQuotes = useCallback((incoming: readonly BatchQuote[], requested: readonly string[]) => {
    setQuotes((previous) => {
      const next = new Map(previous);
      // 先删这一块请求过的代码：缺席的（停牌/无报价）就该显示「—」，不是旧价。
      for (const symbol of requested) next.delete(symbol);
      for (const quote of incoming) {
        // 重新 set 一次把 key 移到 Map 尾部；裁剪时先淘汰真正最旧的块。
        next.delete(quote.symbol);
        next.set(quote.symbol, quote);
      }
      while (next.size > CONSTITUENT_QUOTES_KEEP) {
        const oldest = next.keys().next().value;
        if (oldest === undefined) break;
        next.delete(oldest);
      }
      return next;
    });
  }, []);

  const quoteMap = useMemo(() => new Map(quotes), [quotes]);

  const feed = !enabled || symbols.length === 0
    ? null
    : <ConstituentQuoteFeed data={data} symbols={symbols} onQuotes={onQuotes} />;

  return { quotes: quoteMap, onSymbolsChange, feed };
}
