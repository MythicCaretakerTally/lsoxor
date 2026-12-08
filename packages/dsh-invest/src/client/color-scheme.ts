// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 涨跌配色在浏览器半的**单一真源**。
 *
 * 偏好本身住在 host 的 Config(字段 `colorScheme`),这里只负责把那个字符串变成
 * 全站能消费的东西:
 *
 *  1. 一对 CSS 变量(`--dsh-invest-up` / `--dsh-invest-down`)写到根元素上,
 *     样式表与 portal 出去的弹层都能读到 —— 不需要每个组件各自拿一次偏好;
 *  2. 一份可订阅的当前配色,给必须拿到具体色值的 canvas/SVG(Vela 主题)用。
 *
 * ## 为什么写在 documentElement 而不是某个容器
 *
 * 同类变量(`--dsh-detail-up/down`)原先由详情页内联写到容器上,但设置对话框、
 * 标的搜索这类 `position: fixed` 的弹层是 portal 到 body 的,容器上的变量够不着。
 * 根元素是唯一的共同祖先,而且这两个名字带 `dsh-invest` 前缀,不会和宿主撞。
 *
 * ## 为什么默认是 `cn`
 *
 * 产品约定是红涨绿跌(自选页的默认值、投顾文案都按这个写);图表此前显示绿涨,
 * 只是因为 Vela 内置主题是国际习惯。用户切到 `intl` 时两个语义色对调,而状态色
 * (成功/失败)不跟着换 —— 那是另一套语义。
 *
 * @module dsh-invest/client/color-scheme
 */

import { DEFAULT_PREFS, type ColorScheme } from '../shared/prefs.ts';

/** 一对涨跌色。 */
export interface UpDownColors {
  readonly up: string;
  readonly down: string;
}

/**
 * 两套语义色。值沿用 Binance 的红绿:饱和度接近,互换时亮度感受不会突变。
 */
export const UP_DOWN_PALETTES: Readonly<Record<ColorScheme, UpDownColors>> = {
  cn: { up: '#f6465d', down: '#0ecb81' },
  intl: { up: '#0ecb81', down: '#f6465d' },
};

/** 根元素上的变量名。样式表只用这两个(以及派生给各子系统的别名)。 */
export const UP_VAR = '--dsh-invest-up';
export const DOWN_VAR = '--dsh-invest-down';
/** 根元素上的标记,给纯 CSS 消费方(以及人工排查)看当前是哪一套。 */
export const SCHEME_ATTR = 'data-dsh-invest-color-scheme';

let current: ColorScheme = DEFAULT_PREFS.colorScheme;
const listeners = new Set<() => void>();

/**
 * 把任意值收窄成认识的配色。
 * @param value - 来自 Host 分段的任意值。
 * @returns `cn` / `intl`;不认识的退回默认。
 */
export function resolveColorScheme(value: unknown): ColorScheme {
  return value === 'intl' ? 'intl' : DEFAULT_PREFS.colorScheme;
}

/**
 * 当前配色。
 *
 * `useSyncExternalStore` 的快照必须是**标量**:返回对象会让每次 getSnapshot 都
 * 产生新引用,订阅它的组件会一直重渲染。
 * @returns 当前配色 id。
 */
export function currentColorScheme(): ColorScheme {
  return current;
}

/**
 * 当前配色对应的两个颜色。
 * @param scheme - 省略时用当前配色。
 * @returns 涨/跌两个十六进制颜色。
 */
export function upDownColorsOf(scheme: ColorScheme = current): UpDownColors {
  return UP_DOWN_PALETTES[scheme];
}

/**
 * 订阅配色变化。
 * @param listener - 变化后调用。
 * @returns 退订函数。
 */
export function subscribeColorScheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * 应用一套配色:更新模块状态、写根元素变量,并通知订阅者。
 *
 * 幂等:同一个值重复调用不写 DOM、不通知。图表在每次偏好快照到达时都会调它,
 * 而 store 的 publish 只在真的变了才会触发,两重去重让「切一次色重绘所有图」
 * 只发生一次。
 * @param scheme - 新配色。
 * @param root - 写变量的元素;测试可传替身,缺省是 `document.documentElement`。
 * @returns 是否真的发生了变化。
 */
export function applyColorScheme(scheme: ColorScheme, root?: HTMLElement): boolean {
  const next = resolveColorScheme(scheme);
  const element = root ?? documentElement();
  if (next === current && element !== undefined) {
    // 值没变也要确保变量在(首次安装、或别的东西清掉过)。
    writeVars(element, next);
    return false;
  }
  current = next;
  if (element !== undefined) writeVars(element, next);
  for (const listener of [...listeners]) listener();
  return true;
}

/**
 * 插件卸载时撤掉根元素上的变量与标记。
 *
 * 不广播:卸载路径上已经没有还活着的图表订阅者;把 `current` 复位到默认,让同一页
 * 上后挂载的实例从干净状态开始。
 * @param root - 缺省是 `document.documentElement`。
 */
export function clearColorScheme(root?: HTMLElement): void {
  const element = root ?? documentElement();
  if (element !== undefined) {
    element.style.removeProperty(UP_VAR);
    element.style.removeProperty(DOWN_VAR);
    element.removeAttribute(SCHEME_ATTR);
  }
  current = DEFAULT_PREFS.colorScheme;
}

/** 根元素;非 DOM 环境(单元测试的纯逻辑)返回 undefined。 */
function documentElement(): HTMLElement | undefined {
  return typeof document === 'undefined' ? undefined : document.documentElement;
}

/** 写一对变量:先写值,最后写标记,读的人不会看到半套。 */
function writeVars(element: HTMLElement, scheme: ColorScheme): void {
  const colors = UP_DOWN_PALETTES[scheme];
  element.style.setProperty(UP_VAR, colors.up);
  element.style.setProperty(DOWN_VAR, colors.down);
  element.setAttribute(SCHEME_ATTR, scheme);
}
