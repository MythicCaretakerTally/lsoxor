// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 自选主表的按需 chunk 入口。
 *
 * 父 bundle 保留导航/窗口/命令/列/设置这些启动期注册；主表（表格、分组、详情、
 * 弹层、Glide 表格）在第一次打开自选页、窗口或侧栏面板时取回。
 *
 * @module dsh-invest-watchlist/client/chunks/watchlist-surface
 */

export { WatchlistSurface } from '../components/watchlist-surface.tsx';
