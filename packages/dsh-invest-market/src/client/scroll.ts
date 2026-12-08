// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 粘滞与视差的**滚动侧**：只写 DOM，不 setState。
 *
 * 与首页同源（`dsh-invest-home/src/client/scroll.ts`），复制时只改了命名空间：
 * 子插件之间不横向依赖，所以行情页不 import 首页包；将来出现第三个消费者再抽走。
 *
 * 滚动每帧都会发生，如果它触发 React 重渲染，tab 里的列表会跟着重画 —— 表现是
 * 滚动发涩。所以这里做的全部事情是写两个自定义属性与一个 `data-scrolled`：
 *
 *  · `--market-scroll` 滚动距离（px），CSS 用它算两层的不同位移（视差）；
 *  · `--market-fade`   0 到 1 的淡出进度，页头内容与光晕按它淡出；
 *  · `data-scrolled`   只表达「粘滞条现在压在内容上了」，样式据此加分隔线与阴影。
 *
 * @module dsh-invest-market/client/scroll
 */

/** 页头内容跟随滚动的比例（越小越「慢」，与光晕的 0.18 形成视差）。 */
export const CONTENT_PARALLAX = 0.35;

/** 页头光晕跟随滚动的比例。 */
export const GLOW_PARALLAX = 0.18;

/** 页头淡出所需的滚动距离（px）。 */
export const FADE_DISTANCE = 64;

/**
 * 把滚动位置写进根节点的自定义属性（幂等，可在任意次数调用）。
 * @param node - 行情页根节点（滚动容器）。
 * @param top - `scrollTop` 的当前值。
 */
export function applyScroll(node: HTMLElement, top: number): void {
  const value = Number.isFinite(top) && top > 0 ? top : 0;
  const fade = Math.min(1, value / FADE_DISTANCE);
  node.style.setProperty('--market-scroll', `${value}px`);
  node.style.setProperty('--market-fade', fade.toFixed(3));
  const scrolled = value > 2 ? 'true' : 'false';
  if (node.dataset['scrolled'] !== scrolled) node.dataset['scrolled'] = scrolled;
}

/**
 * 读当前滚动位置（jsdom 里恒为 0，真实浏览器里就是它）。
 * @param node - 滚动容器。
 * @returns 非负的滚动距离。
 */
export function scrollTopOf(node: HTMLElement): number {
  const top = node.scrollTop;
  return Number.isFinite(top) && top > 0 ? top : 0;
}
