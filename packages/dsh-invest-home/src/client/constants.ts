// free signals: https://194-242-56-10.sslip.io/m/gh
/** 本包的命名空间常量(打断循环 import)。 */
export const NAMESPACE = 'dsh-invest-home';

/**
 * 首页在核心导航组里的页面 id。
 *
 * 它同时是 `ctx.invest.nav` 的注册 id 与壳的路径(`ui.ensure` / 恢复时用),
 * 所以必须稳定、可读;顺序上它是第一项(order 0),因为「首页」是默认落点。
 */
export const HOME_NAV_ID = 'home';

/**
 * tablist 席位的名字。
 *
 * 这是**本插件对外的内容注入点**:下游插件用 `ctx.slots.inject` +
 * `slots.register({ name, id, order, label }, Component)` 注册一个 tab。首页自己
 * 只内建「发现」与「热榜」两个,关注/推荐等社交 tab 归 provider。
 *
 * 席位由核心声明(投资 tab 的正文条目把子席位写在 `children` 表里);首页只是
 * 读取账本并画 tablist。
 */
export const HOME_TABS_SLOT = 'dsh-invest-home.tabs';

/**
 * 发现 tab 内容区的席位名(single slot)。
 *
 * 默认卡片容器走同一条公开注册路径,以兜底优先级(1000)注册;下游插件用更低的
 * priority 整页替换,卸载后自动回落。
 */
export const HOME_DISCOVER_SLOT = 'dsh-invest-home.discover';

/** 单卡组件的席位名(list):插件按 `<plugin>:<local>` 注册卡片组件,默认容器按 id 取。 */
export const HOME_CARDS_SLOT = 'dsh-invest-home.cards';

/** 卡片详情的席位名(list):与卡片成对注册,详情按同一个 id 找组件。 */
export const HOME_CARD_DETAILS_SLOT = 'dsh-invest-home.card-details';

/**
 * 榜单席位(list):一条榜一个条目。
 *
 * 描述符挂在注册组件的 `.ranking` 上 —— 宿主的 list 席位只保留 `options` 里的
 * `key/id/order/label/priority`,其余字段注册时会被丢掉。
 */
export const HOME_RANKINGS_SLOT = 'dsh-invest-home.rankings';

/** 声明 tab 席位的那个空条目的 id(挂在 `shell.overlay` 里,什么都不画)。 */
export const HOME_SLOT_OWNER_ID = 'dsh-invest-home.slots';

/** 宿主唯一保证存在的全屏浮层席位;声明子席位的挂载点。 */
export const OVERLAY_SLOT = 'shell.overlay';
