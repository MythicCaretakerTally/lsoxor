/**
 * 视图工具包:组件只认识这一个小对象,不各自去读宿主服务。
 *
 * 语言面可能在页面注册之后才到,所以用 `useSyncExternalStore` 订阅持有者 ——
 * 一条迟到的服务必须能让**已经渲染**的面重渲染。
 *
 * @module dsh-invest-asset/client/viewkit
 */

import { useMemo, useSyncExternalStore } from 'react';
import {
  boundTranslate,
  createLocaleSource,
  translateWith,
  type LocaleSource,
  type Translate,
} from './i18n.ts';

export { createLocaleSource, translateWith, type LocaleSource, type Translate };

/** 本插件的两种界面语言。 */
export type AssetLocaleId = 'zh' | 'en';

/** 组件拿到的环境能力。 */
export interface AssetKit {
  /** 当前活动语言。 */
  readonly locale: AssetLocaleId;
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
export function useAssetKit(source: LocaleSource): AssetKit {
  const face = useLocaleFace(source);
  const locale: AssetLocaleId = face?.getSnapshot().active === 'zh' ? 'zh' : 'en';
  const t = useMemo(() => boundTranslate(face), [face]);
  return useMemo(() => ({ locale, t }), [locale, t]);
}
