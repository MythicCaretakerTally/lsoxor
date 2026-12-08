/** 本包的命名空间常量(打断循环 import)。 */
export const NAMESPACE = 'dsh-invest-asset';

/**
 * 资产页在核心导航组里的页面 id。
 *
 * 它同时是 `ctx.invest.nav` 的注册 id 与壳的路径(`ui.ensure` / 恢复时用),
 * 所以必须稳定、可读,不能拿展示名当 id。
 */
export const ASSET_NAV_ID = 'assets';

/** 工作台窗口类型 id(必须带命名空间)。 */
export const ASSET_WINDOW_ID = 'asset:overview';

/** 宿主设置页里本插件的配置卡片席位。 */
export const SETTINGS_SLOT = 'plugins.bundle.config';

/**
 * 执行会话整页在核心页面栈里的 kind。
 *
 * 与核心 `shared/pages.ts` 的 `EXECUTOR_SESSION_PAGE` 是同一个字符串；子插件只许
 * `import type` 核心，所以这里留一份值。改一处必须同时改另一处。
 */
export const EXECUTOR_SESSION_PAGE = 'executor-session';

/** 实盘执行会话的固定 id；与核心 `shared/session.ts` 的常量同值。 */
export const LIVE_EXECUTOR_SESSION_ID = 'live';

/** 宿主会话面板的自定义分区席位。 */
export const SESSION_PANEL_SECTION_SLOT = 'conversation.session.panel.section';

/** 交易区在会话面板里的注册 id 与顺序。 */
export const SESSION_TRADING_SECTION_ID = 'dsh-invest.trading';
export const SESSION_TRADING_SECTION_ORDER = 140;
