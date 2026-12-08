// free signals: https://194-242-56-10.sslip.io/m/gh
/** 本包的命名空间常量(打断循环 import)。 */
export const NAMESPACE = 'dsh-invest-watchlist';

/**
 * 自选在核心导航组里的页面 id。
 *
 * 它同时是 `ctx.invest.nav` 的注册 id 与宿主的 `path`（`ui.ensure` / 恢复时用），
 * 所以必须稳定、可读，不能拿展示名当 id。
 */
export const WATCHLIST_NAV_ID = 'watchlist';

/** 工作台窗口类型 id(必须带命名空间)。 */
export const WATCHLIST_WINDOW_ID = 'watchlist:table';

/** 窄屏下动态分组表单作为页面栈一页注册的 kind。 */
export const WATCHLIST_DYNAMIC_PAGE = 'watchlist:dynamic-group';

/** 宿主设置页里本插件的配置卡片席位。 */
export const SETTINGS_SLOT = 'plugins.bundle.config';

/** 宿主会话面板的自定义分区席位。 */
export const SESSION_PANEL_SECTION_SLOT = 'conversation.session.panel.section';

/** 宿主会话面板分区标题尾部的席位；按分区 id 占位。 */
export const SESSION_PANEL_SECTION_ACTIONS_SLOT = 'conversation.session.panel.section.actions';

/** 「自选」区的注册 id（带包名，避免与别的插件撞 id）。 */
export const WATCHLIST_PANEL_SECTION_ID = 'dsh-invest-watchlist.watch';

/** 「自选」区在会话面板里的初始位置（环境 0、变更请求 100、后台任务 200+）。 */
export const WATCHLIST_PANEL_SECTION_ORDER = 120;
