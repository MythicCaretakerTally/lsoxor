// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 行情页头部搜索：复用核心的通用 symbol search 面板（与首页头部同一份）。
 *
 * 宽屏由 `mode: 'dialog'` 自己画遮罩/卡片；窄屏由 `mode: 'panel'` 嵌进页面栈的
 * 整页。单选模式只保留搜索/资产类别/交易所列表，选中一个标的即打开详情。
 *
 * @module dsh-invest-market/client/components/search-button
 */

import { useCallback, useEffect, useMemo, useRef, type ReactElement } from 'react';
import { Search } from 'lucide-react';
import {
  SymbolSearchPanel,
  createSymbolCatalogApi,
  loadSymbolQuotes,
  openSymbolSearchSurface,
  quoteSparkUri,
  type SymbolSearchEntry,
  type SymbolSearchSurfaceHandle,
} from 'dsh-invest/client';
import { boundTranslate, type LocaleSource, type Translate } from '../i18n.ts';
import type { OpenInstrumentTarget } from '../types.ts';

/** 搜索按钮的入参。 */
export interface MarketSearchButtonProps {
  /** 本页字典（按钮文案）。 */
  readonly t: Translate;
  /** 语言面（核心面板有自己的字典，选中项要回传到详情）。 */
  readonly localeSource: LocaleSource;
  /** 核心命名空间的翻译（面板文案都在核心字典里）；缺席时退回语言面。 */
  readonly symbolT?: Translate;
  /** 选中后打开标的详情。 */
  readonly onOpenInstrument?: (target: OpenInstrumentTarget) => void;
}

/**
 * 头部搜索按钮。
 * @param props - 文案、语言面与打开动作。
 * @returns 外观是输入框、语义是按钮的触发件。
 */
export function MarketSearchButton(props: MarketSearchButtonProps): ReactElement {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const surfaceRef = useRef<SymbolSearchSurfaceHandle | null>(null);
  const catalog = useMemo(() => createSymbolCatalogApi(), []);
  const { localeSource, onOpenInstrument } = props;

  /** 弹窗关掉后把焦点还给触发按钮；整页由页面栈自己还。 */
  const focusTrigger = useCallback((): void => {
    const focus = (): void => { triggerRef.current?.focus(); };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(focus);
    else focus();
  }, []);

  const open = useCallback((): void => {
    surfaceRef.current?.close();
    const symbolT = props.symbolT ?? boundTranslate(localeSource.getSnapshot(), 'dsh-invest');
    let surface: SymbolSearchSurfaceHandle | undefined;
    surface = openSymbolSearchSurface({
      title: symbolT('pick.title'),
      onClose: (info) => {
        if (surfaceRef.current === surface) surfaceRef.current = null;
        if (info.mode === 'dialog') focusTrigger();
      },
      render: ({ mode, close, pick }) => (
        <SymbolSearchPanel
          t={symbolT}
          api={catalog}
          mode={mode}
          selection="single"
          loadQuotes={loadSymbolQuotes}
          sparkFor={(quote) => quoteSparkUri(quote)}
          onPick={pick((entry: SymbolSearchEntry) => {
            onOpenInstrument?.({
              venue: entry.venue,
              ticker: entry.ticker,
              ...(entry.market === undefined ? {} : { market: entry.market }),
            });
          })}
          onClose={close}
        />
      ),
    });
    surfaceRef.current = surface;
  }, [catalog, focusTrigger, localeSource, onOpenInstrument, props.symbolT]);

  useEffect(() => () => {
    surfaceRef.current?.close();
    surfaceRef.current = null;
  }, []);

  return (
    <button
      ref={triggerRef}
      type="button"
      className="dsh-invest-market-search-trigger"
      data-testid="market-search-trigger"
      aria-label={props.t('search.open')}
      onClick={open}
    >
      <Search size={16} strokeWidth={1.75} aria-hidden="true" className="dsh-invest-market-search-glyph" />
      <span className="dsh-invest-market-search-trigger-text">{props.t('search.placeholder')}</span>
    </button>
  );
}
