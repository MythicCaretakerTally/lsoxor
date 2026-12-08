/**
 * 粘滞与视差的**滚动侧**:只写 DOM,不 setState。
 *
 * 滚动每帧都会发生。这里全部动作只有两笔:
 *
 *  · {@link applyHeaderScroll} 写页头的两个自定义属性(位移与淡出进度);
 *  · {@link applySticky} 只切根上的 `data-scrolled`(粘滞条的压线态)。
 *
 * 两条判据决定了它这么写:
 *
 *  1. **自定义属性写在页头自己身上**,不写滚动容器。自定义属性会被后代继承,
 *     写在根上会让卡片网格与信息流整棵树跟着重算样式 —— 页头视差每帧都动,
 *     等于每帧给整页做一次样式重算,表现就是掉帧。
 *  2. 淡出完成后(滚动超过 {@link FADE_DISTANCE})继续写只会让浏览器白跑:
 *     页头已经全透明,位移再多也看不见。所以值钳住,并且只在真的变了时才写。
 *
 * @module dsh-invest-home/client/scroll
 */

/** 头部内容跟随滚动的比例(越小越「慢」,与光晕的 0.18 形成视差)。 */
export const CONTENT_PARALLAX = 0.35;

/** 头部淡出所需的滚动距离(px)。 */
export const FADE_DISTANCE = 64;

/**
 * 视差写进页头节点。
 *
 * 超过淡出距离后钳在 {@link FADE_DISTANCE}:页头已经不可见,继续位移不会改变
 * 画面,却会让这一行每帧重算。值没变时不写,滚到深处之后这里完全空转。
 *
 * @param hero - 页头内容节点(`.dsh-invest-home-hero-inner`)。
 * @param top - `scrollTop` 的当前值。
 */
export function applyHeaderScroll(hero: HTMLElement, top: number): void {
  const value = Number.isFinite(top) && top > 0 ? Math.min(top, FADE_DISTANCE) : 0;
  const distance = `${value}px`;
  if (hero.style.getPropertyValue('--home-scroll') !== distance) {
    hero.style.setProperty('--home-scroll', distance);
  }
  const fade = (value / FADE_DISTANCE).toFixed(3);
  if (hero.style.getPropertyValue('--home-fade') !== fade) {
    hero.style.setProperty('--home-fade', fade);
  }
}

/**
 * 粘滞态只写滚动容器的 `data-scrolled`。
 *
 * 这个属性只影响粘滞条自己那一小块(分隔线与阴影),与页头的视差分开写,
 * 免得页头每帧都带着整页的属性变化。
 *
 * @param root - 首页滚动容器。
 * @param top - `scrollTop` 的当前值。
 */
export function applySticky(root: HTMLElement, top: number): void {
  const scrolled = Number.isFinite(top) && top > 2 ? 'true' : 'false';
  if (root.dataset['scrolled'] !== scrolled) root.dataset['scrolled'] = scrolled;
}

/**
 * 读当前滚动位置(jsdom 里恒为 0,真实浏览器里就是它)。
 * @param node - 滚动容器。
 * @returns 非负的滚动距离。
 */
export function scrollTopOf(node: HTMLElement): number {
  const top = node.scrollTop;
  return Number.isFinite(top) && top > 0 ? top : 0;
}
