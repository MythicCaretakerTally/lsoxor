// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主主题可能变化的信号。
 *
 * canvas 读不到 CSS 变量,颜色只能从容器上解析成实际色值后缓存一份;缓存什么时候
 * 失效由这里回答。**刻意不判断 dark/light** —— 表里的颜色全部来自 `--wl-*`,而且
 * 涨跌方向(`cn` 红涨绿跌 / `intl` 绿涨红跌)是 root 上的 `.is-intl` 覆盖变量再继承
 * 到容器,所以这里只关心「样式可能变了」这一件事。
 *
 * 观察点覆盖宿主的几种写法(与 core 的 `chart/theme.ts` 同一组):
 * `body[data-ds-dark-theme]`、`html/body[data-theme]`、class,以及系统配色。
 *
 * @module dsh-invest-watchlist/client/theme-observer
 */

/**
 * 订阅「宿主主题可能变了」,返回退订函数。
 * @param onChange - 收到信号;调用方自己重读调色板。
 * @returns 断开全部观察者。
 */
export function observeThemeChange(onChange: () => void): () => void {
  const observer = new MutationObserver(() => onChange());
  /*
   * `style` 必须在列表里:有的壳层切主题只改 `:root` 上的内联 CSS 变量
   * (`documentElement.style.setProperty('--dsw-…')`),class / data-* 一动不
   * 也不动。少了它,canvas 的调色板会停在上一套主题上。
   */
  const options: MutationObserverInit = {
    attributes: true,
    attributeFilter: ['class', 'style', 'data-theme', 'data-ds-dark-theme'],
  };
  if (typeof document !== 'undefined') {
    observer.observe(document.documentElement, options);
    if (document.body !== null) observer.observe(document.body, options);
  }
  let media: MediaQueryList | undefined;
  const mediaListener = (): void => onChange();
  if (typeof matchMedia === 'function') {
    media = matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', mediaListener);
  }
  return () => {
    observer.disconnect();
    media?.removeEventListener('change', mediaListener);
  };
}
