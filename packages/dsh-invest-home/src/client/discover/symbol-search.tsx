// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 首页头部搜索:复用核心的通用 symbol search 面板(自选「添加标的」同一份)。
 *
 * 宽屏由 `mode: 'dialog'` 自己画遮罩/卡片;窄屏由 `mode: 'panel'` 嵌进页面栈的
 * 整页。单选模式只保留搜索/资产类别/交易所列表,选中一个标的即打开详情。
 *
 * @module dsh-invest-home/client/discover/symbol-search
 */

import type { HomeOpenTarget } from '../../shared/cards.ts';
import { createElement, useMemo, type ReactElement } from 'react';
import {
  SymbolSearchPanel,
  createSymbolCatalogApi,
  loadSymbolQuotes,
  quoteSparkUri,
  type SymbolCatalogPort,
  type SymbolSearchEntry,
  type SymbolSearchSurfaceRenderProps,
} from 'dsh-invest/client';
import type { Translate } from '../i18n.ts';

/**
 * 造一份只读目录端口;会话/工作区头由核心的 `withSessionHeader()` 在请求时读。
 * @returns 目录端口。
 */
export function useSymbolCatalog(): SymbolCatalogPort {
  return useMemo(() => createSymbolCatalogApi(), []);
}

/** 首页 symbol search 的入参。 */
export interface HomeSymbolSearchProps {
  /** 弹窗或页面内嵌。 */
  readonly mode: 'dialog' | 'panel';
  /** 核心命名空间的翻译(symbol search 的文案都在核心字典)。 */
  readonly t: Translate;
  readonly locale?: string;
  /** 选中后打开标的详情。 */
  readonly openInstrument: (target: HomeOpenTarget, template?: string, name?: string) => boolean;
  /** 关闭弹窗/退栈。 */
  readonly onClose: () => void;
  /** 页面栈/弹窗的收尾（来自核心 surface）；缺席时选中后自己关。 */
  readonly pick?: SymbolSearchSurfaceRenderProps['pick'];
}

/**
 * 首页的 symbol search。
 * @param props - 容器、文案与两个动作。
 * @returns 通用面板。
 */
export function HomeSymbolSearch(props: HomeSymbolSearchProps): ReactElement {
  const catalog = useSymbolCatalog();
  return createElement(SymbolSearchPanel, {
    t: props.t,
    api: catalog,
    ...(props.locale === undefined ? {} : { locale: props.locale }),
    mode: props.mode,
    selection: 'single',
    loadQuotes: loadSymbolQuotes,
    sparkFor: (quote) => quoteSparkUri(quote),
    onPick: (entry: SymbolSearchEntry) => {
      const open = (): void => {
        props.openInstrument({
          venue: entry.venue,
          ticker: entry.ticker,
          ...(entry.market === undefined ? {} : { market: entry.market }),
        }, undefined, entry.name ?? entry.ticker);
      };
      if (props.pick !== undefined) {
        props.pick(() => { open(); })(entry);
        return;
      }
      open();
      props.onClose();
    },
    onClose: props.onClose,
  });
}
