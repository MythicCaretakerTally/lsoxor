// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 首页发现页的 masonry 行跨度。
 *
 * 实现放在 `dsh-invest-ui-primitives`：执行会话的卡片仪表盘也要用同一套「8px
 * 自动行 + ResizeObserver 实测高度 + data-span 跨列」的布局框架，两个插件不该各
 * 抄一份。列数、列间距与跨列规则仍留在各自的样式表里，跟着自己的容器断点走。
 *
 * @module dsh-invest-home/client/discover/masonry
 */

export { MASONRY_ROW_HEIGHT, spanOf, useMasonrySpan } from 'dsh-invest-ui-primitives';
