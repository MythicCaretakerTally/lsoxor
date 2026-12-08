// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情 tab 的语言面（与服务面晚到/切换时重渲染）。
 *
 * @module dsh-invest-market/client/detail-tabs/locale
 */

import { useMemo, useSyncExternalStore } from 'react';
import {
  boundTranslate,
  DEFAULT_LOCALE,
  NAMESPACE,
  type LocaleSource,
  type Translate,
} from '../i18n.ts';

/** 当前语言 + 翻译函数。 */
export function useDetailLocale(source: LocaleSource): { t: Translate; locale: string } {
  const face = useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
  const active = face?.getSnapshot().active ?? DEFAULT_LOCALE;
  /*
   * 翻译函数必须跟着 `face` 走,而不是每次渲染新建。调用方拿它当 memo 依赖
   * (成分股/ETF 持仓的整份行表),新函数会让那些 memo 在每个行情帧失效。
   */
  const t = useMemo(() => boundTranslate(face, NAMESPACE), [face]);
  return { t, locale: active };
}
