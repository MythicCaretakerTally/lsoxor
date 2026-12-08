// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 视图工具包:组件只认识这一个小对象,不各自去读宿主服务。
 *
 * 语言面可能在 tab 注册之后才到,所以用 `useSyncExternalStore` 订阅持有者 ——
 * 一条迟到的服务必须能让**已经渲染**的面重渲染,否则界面会永远停在打开时的语言。
 *
 * @module dsh-invest-watchlist/client/viewkit
 */

import { useMemo, useSyncExternalStore } from 'react';
import {
  DEFAULT_LOCALE,
  boundTranslate,
  createLocaleSource,
  translateWith,
  type LocaleSource,
  type Translate,
} from './i18n.ts';

export { createLocaleSource, translateWith, type LocaleSource, type Translate };

/** 组件拿到的环境能力。 */
export interface WatchlistKit {
  /** 当前活动语言。 */
  readonly locale: string;
  /** 翻译函数。 */
  readonly t: Translate;
}

/** 订阅语言面。 */
function useLocaleFace(source: LocaleSource) {
  return useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
}

/**
 * 组装这一帧的视图工具包。
 * @param source - 语言面持有者。
 * @returns 语言与翻译函数。
 */
export function useWatchlistKit(source: LocaleSource): WatchlistKit {
  const face = useLocaleFace(source);
  const locale = face?.getSnapshot().active ?? DEFAULT_LOCALE;
  const t = useMemo(() => boundTranslate(face), [face]);
  return useMemo(() => ({ locale, t }), [locale, t]);
}
