// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 打开 native 指标选择器。
 *
 * 选择器通过 ChartApi.dialog 拿到 host 与 close；核心决定弹窗还是页面栈。
 *
 * @module dsh-invest-indicator/client/picker/open
 */

import { createRoot, type Root } from 'react-dom/client';
import { createElement } from 'react';
import type { ChartApi } from 'dsh-invest/client/service';
import { translatorFor } from '../i18n.ts';
import { IndicatorPicker } from './picker.tsx';

/**
 * 打开选择器。
 * @param api - 当前图表动作的 api。
 * @returns 关闭函数；图表不可用时是空操作。
 */
export interface OpenIndicatorOptions {
  readonly tab?: 'onChart' | 'popular' | 'mine' | 'favorites' | 'all';
  readonly query?: string;
}

export function openIndicatorPicker(api: ChartApi, options: OpenIndicatorOptions = {}): () => void {
  if (!api.indicators.supported) return () => {};
  const t = translatorFor(api.locale);
  let root: Root | undefined;
  let offMarket: (() => void) | undefined;
  const closeDialog = api.dialog.open({
    title: t('indicatorPicker.title'),
    render: (host, close) => {
      root = createRoot(host);
      root.render(createElement(IndicatorPicker, {
        api, t, close,
        ...(options.tab === undefined ? {} : { initialTab: options.tab }),
        ...(options.query === undefined ? {} : { initialQuery: options.query }),
      }));
      return () => {
        offMarket?.();
        offMarket = undefined;
        const current = root;
        root = undefined;
        current?.unmount();
      };
    },
    onClose: () => { offMarket?.(); offMarket = undefined; },
  });
  offMarket = api.onMarketChange(() => { closeDialog(); });
  return closeDialog;
}
