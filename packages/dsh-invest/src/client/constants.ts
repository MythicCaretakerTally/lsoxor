// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 浏览器半的共享常量。
 *
 * 单独成文件是为了**打断循环 import**:`index.ts` 注册席位(要知道 tab id),
 * 组件要读命名空间,而组件若从 `index.ts` import 就会绕回来。
 * @module dsh-invest/client/constants
 */

/**
 * 本插件的命名空间。
 *
 * 一个字符串同时充当三个角色,这是**必须的**:
 *  · 右侧栏 tab 类型 id / 席位 key;
 *  · 字典命名空间(`ctx.locale.register`);
 *  · Host 侧设置命名空间 —— 它等于 loader 行的 entry id,也就是
 *    `cordis.patch.yml` 里的 `id` 与 `package.json` 的包名。
 *
 * `ctx.configForms.get(namespace)` 按 **entry id** 取绑定,所以第三个角色改成
 * 别的字符串就会拿到一个空表单(界面能画,但永远读不到也写不进)。
 */
export const NAMESPACE = 'dsh-invest';

/**
 * 开箱装的组合包。
 *
 * 放在这里而不是 `plugin-page.tsx`：插件详情页的徽章/分区也要用它判断「这是不是
 * workbench 这一包」，而那两个模块反过来被 `plugin-page` 引用 —— 常量留在页面文件里
 * 会造出一个值循环（ESM 能跑，但求值顺序变成隐式契约）。
 */
export const WORKBENCH_BUNDLE = 'dsh-invest-workbench';

/** 右侧栏 tab 类型 id(与 {@link NAMESPACE} 同值,单独导出只为让语义在调用点可读)。 */
export const TAB_ID = NAMESPACE;

/**
 * 左侧栏全局面板的 id —— 同时是 `sidebar.panellist` 条目的 `id` 与 `main` 席位的
 * `key`。宿主契约要求两者**逐字相同**才会配对(点条目就切到那页),所以只写一遍。
 */
export const PANEL_ID = NAMESPACE;

/**
 * 左栏里的行序。宿主按 `order` 升序排,平手保持注册顺序;Plugins(0)与自动化
 * 任务(10)之后,排在宿主自带的行下面。
 */
export const PANEL_ORDER = 20;

/*
 * 一级页面（图表/自选/策略）不再各有自己的 tab 类型：它们是同一个投资 tab 内的
 * 页面，由 `ctx.invest.nav` 注册、由导航组切换。宿主仍按 {@link TAB_ID} 打开
 * 这一个 tab，`ui.ensure` 的 `path` 决定进来时停在哪一页。
 */
