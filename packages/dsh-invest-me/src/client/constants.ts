// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/** 本包的命名空间与稳定 id(打断循环 import,集中一处)。 */
export const NAMESPACE = 'dsh-invest-me';

/**
 * 「我的」在导航组里的页面 id。
 *
 * 它同时是 `ctx.invest.nav` 的注册 id 与壳的路径(`ui.ensure` / 恢复时用)。
 */
export const ME_NAV_ID = 'me';

/**
 * 导航里的排序:排在策略(30)之后。
 *
 * 「我的」是收口页,不是主工作面;放在最后一个入口,但不影响用户自己改顺序。
 */
export const ME_NAV_ORDER = 90;

/** 条目席位的名字(由核心声明,`我的`读账本)。 */
export const ME_ITEMS_SLOT = 'dsh-invest-me.items';

/** 声明席位的那个空条目的 id(挂在 `shell.overlay` 里,什么都不画)。 */
export const ME_SLOT_OWNER_ID = 'dsh-invest-me.slots';

/** 宿主唯一保证存在的全屏浮层席位;声明子席位的挂载点。 */
export const OVERLAY_SLOT = 'shell.overlay';

/** 样式表元素 id。 */
export const ME_STYLE_ID = 'dsh-invest-me-styles';

/** 「设置」条目打开的 bundle 包名(DSH 插件详情页)。 */
export const ME_BUNDLE_PACKAGE = 'dsh-invest-workbench';

/** 首批条目自带的二级页 kind。 */
export const ME_PAGE_ABOUT = 'me:about';
export const ME_PAGE_DIAGNOSTICS = 'me:diagnostics';

/** 首批条目的兜底优先级:所属插件用更低的 priority 注册同 id 即可接管。 */
export const ME_SEED_PRIORITY = 1000;
