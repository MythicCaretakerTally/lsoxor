// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 行情页正文的按需 chunk 入口。
 *
 * 父 bundle 只保留导航、命令、设置这些必须在启动时注册的薄壳；页面组件树
 * （表格、分时、板块、资讯……）在第一次打开行情页时由 `require.async` 取回。
 *
 * @module dsh-invest-market/client/chunks/market-surface
 */

export { MarketSurface } from '../components/market-surface.tsx';
