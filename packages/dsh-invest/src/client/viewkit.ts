// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 视图工具包:界面需要的「环境能力」都从这一个对象进来。
 *
 * 存在的理由是**依赖方向**:视图组件不该自己去读宿主服务(那会把每个组件都变成
 * 一个宿主契约的知情者,宿主一变就要改一片)。组件只认识 `InvestKit`,由
 * `index.ts` 负责把真实服务组装成它。
 * @module dsh-invest/client/viewkit
 */

import { useMemo, useSyncExternalStore } from 'react';
import { DEFAULT_LOCALE, isLocaleId, resolveText, type LocaleId, type LocalizedText } from '../shared/locale.ts';
import { fallbackTranslate, type Translate } from './i18n.ts';
import type { LocaleSource } from './locale-source.ts';
import type { LocaleFace } from './types.ts';

/**
 * 绑一个命名空间的翻译函数,并**兜住未命中的 key**。
 *
 * harness 的翻译在字典未注册或 key 不存在时**原样返回 key**。那是它文档化的
 * 「未命中」信号,但对界面来说「显示 `settings.panelSwitch`」是不可接受的观感 ——
 * 而这只会在别人抢注了同一个命名空间、或本插件漏了一条翻译时发生,正是最难在
 * 开发机上复现的两类情形。
 *
 * 所以命中不到就退到本地默认语言字典;本地也没有才返回 key(那说明真的漏了一条,
 * 而且它会被 `tests/client/i18n.spec.ts` 的奇偶性检查挡在编译期)。
 * @param face - 语言面;缺席时直接用本地字典。
 * @param namespace - 字典命名空间。
 * @returns 翻译函数。
 */
export function boundTranslate(face: LocaleFace | undefined, namespace: string): Translate {
  if (face === undefined) return fallbackTranslate;
  const bound = face.bind(namespace);
  const active = face.getSnapshot().active;
  const translate = (key: string, params?: Record<string, string | number>): string => {
    const translated = bound(key, params);
    return translated === key ? fallbackTranslate(key, params) : translated;
  };
  return isLocaleId(active) ? Object.assign(translate, { locale: active }) : translate;
}

/**
 * 非组件路径的翻译入口。
 *
 * tab 标题与 guide 描述是**回调**,不是 React 渲染的一部分(宿主在它需要的时候
 * 才调),所以它们不能用 hook。
 * @param source - 语言面持有者。
 * @param namespace - 字典命名空间。
 * @param key - 字典 key。
 * @param params - 插值参数。
 * @returns 当前语言下的字符串。
 */
export function translateWith(
  source: LocaleSource,
  namespace: string,
  key: string,
  params?: Record<string, string | number>,
): string {
  return boundTranslate(source.getSnapshot(), namespace)(key, params);
}


/** 界面需要的环境能力。 */
export interface InvestKit {
  /** 当前活动语言。 */
  locale: LocaleId;
  /** 界面装饰词的翻译函数。 */
  t: Translate;
  /**
   * 取出一段双语领域文本在当前语言下的字符串。
   * @param value - 双语文本(阶段表里的文案走它)。
   * @returns 该语言下的字符串。
   */
  text(value: LocalizedText): string;
}

/** 空订阅:语言面缺失时的替身,保持引用稳定。 */
function noop(): void {
  /* 没有语言服务就没有变化可订阅 */
}

/**
 * 订阅语言面本身(它可能在 tab 注册之后才到)。
 * @param source - 语言面持有者。
 * @returns 当前语言面,或 undefined。
 */
export function useLocaleFace(source: LocaleSource): LocaleFace | undefined {
  return useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
}

/**
 * 订阅活动语言 id。
 * @param face - 语言面;缺失时恒为默认语言。
 * @returns 归一化后的语言 id。
 */
function useActiveLocale(face: LocaleFace | undefined): LocaleId {
  const subscribe = useMemo(
    () => (onChange: () => void) => (face === undefined ? noop : face.subscribe(onChange)),
    [face],
  );
  // `getSnapshot` 返回字符串:React 按值比较,所以引用不稳定也不会自激重渲染。
  const getSnapshot = useMemo(
    () => () => (face === undefined ? DEFAULT_LOCALE : face.getSnapshot().active),
    [face],
  );
  const active = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return isLocaleId(active) ? active : DEFAULT_LOCALE;
}

/**
 * 组装这一帧的视图工具包。
 *
 * 语言面缺席时**不降级成空白**:字典仍然从本地回退到默认语言,阶段文案也照常
 * 渲染(它自带两种语言)。所以「宿主没有 locale 插件」这个部署的界面是英文的,
 * 而不是一堆 key。
 * @param source - 语言面持有者。
 * @param namespace - 本插件的字典命名空间。
 * @returns 视图工具包。
 */
export function useInvestKit(source: LocaleSource, namespace: string): InvestKit {
  const face = useLocaleFace(source);
  const locale = useActiveLocale(face);
  return useMemo(
    () => ({
      locale,
      t: boundTranslate(face, namespace),
      text: (value: LocalizedText) => resolveText(value, locale),
    }),
    [face, locale, namespace],
  );
}
