// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 用户偏好的**运行时**单一真源 —— 双半共享。
 *
 * 为什么这些字面量必须住在共享模块里,而不能一边写一遍:偏好是按**字段名**
 * 跨进程传递的(客户端 `set('panelSwitch', …)` → Host 按 `panelSwitch` 校验并落盘)。
 * 两边各写一份字符串,改名时没有任何东西会报错 —— 表现是「界面能点,点了没反应」,
 * 而这正是最难查的一类失效。
 *
 * 放在这里之后,`src/config.ts` 与 `src/client/settings.ts` 都从这同一个数组派生,
 * 于是「字段名漂移」变成了一个可以在测试里断言的结构事实
 * (见 `tests/host/config.spec.ts` 与 `tests/client/settings.spec.ts`)。
 * @module dsh-invest/shared/prefs
 */

import { DEFAULT_UPDATE_CHANNEL, type UpdateChannel } from './update.ts';

/**
 * 后台会话请求打开面板时的处理方式。
 *
 *  · `switch` —— 直接把窗口切到请求方会话再开 tab(不打断 agent 的链路,代价是
 *    窗口会自己跳走);
 *  · `ask` —— 不切也不开,停下等用户批准。
 *
 * 默认取 `switch`:一启动就弹框的默认值会让「一句话把交易配起来」在半路停住,
 * 而把这个选择权交给用户,是设置卡片存在的理由。
 */
export const PANEL_SWITCH = ['switch', 'ask'] as const;

/** 后台会话请求面板时的处理方式。 */
export type PanelSwitch = (typeof PANEL_SWITCH)[number];

/**
 * 涨跌配色。
 *
 *  · `cn` —— 红涨绿跌(国内券商习惯,也是默认值);
 *  · `intl` —— 绿涨红跌(国际行情软件与 Vela 内置主题的习惯)。
 *
 * 两个值同时决定蜡烛、价格数字、盈亏和买卖按钮的语义色:只要消费方用的是
 * `up`/`down` 语义而不是写死颜色,切一次就全站一致。
 */
export const COLOR_SCHEMES = ['cn', 'intl'] as const;

/** 涨跌配色。 */
export type ColorScheme = (typeof COLOR_SCHEMES)[number];

/**
 * 工作台里的外部链接(资讯、公告、研报、provider 文档、关于页链接)往哪开。
 *
 *  · `browser` —— 系统浏览器的新标签页(默认,也是改造前的行为);
 *  · `in-app` —— 留在应用里:右栏 tab 里点链接时开一个新的宿主浏览器 tab;
 *    左侧栏全局面板里点链接时压进页面栈的浏览器页。
 *
 * 工作台里有链接的地方很多(核心 + 子插件 + 第三方 provider),所以这条偏好由
 * 核心统一执行(见 `client/external-link.ts`),各页面不再各开各的。
 */
export const EXTERNAL_LINK_OPENING = ['browser', 'in-app'] as const;

/** 外部链接的打开方式。 */
export type ExternalLinkOpening = (typeof EXTERNAL_LINK_OPENING)[number];

/**
 * 可以被用户改的字段名。顺序即表单顺序。
 *
 * 只剩行为类偏好:显示类那三条(产出物/常见错误/密度)在阶段页退化成兜底页之后
 * 已经没有使用者 —— 一个能改却什么都不影响的开关比没有更糟。
 */
export const PREF_FIELDS = [
  'colorScheme', 'panelSwitch', 'pinToSidebar', 'externalLinkOpening', 'updateChannel',
  'experienceImprovement',
] as const;

/** 字段名联合。 */
export type SettingsField = (typeof PREF_FIELDS)[number];

/** 偏好的真值形状。 */
export interface InvestPrefs {
  panelSwitch: PanelSwitch;
  /**
   * 把投资工作台固定到宿主的**左侧栏**:注册原生 `sidebar.panellist` 入口与
   * 配对的 `main` 整页。
   *
   * 默认开 —— 左栏入口是「常驻可达」的那份,右栏 tab 仍然按会话按需打开。
   * 关掉只是不注册这两席(用户已经把它从左栏「取消固定」时不想再被加回来);
   * 右栏 tab 不受影响。
   */
  pinToSidebar: boolean;
  /**
   * 涨跌配色。默认 `cn`(红涨绿跌):自选、行情与投顾文案都按国内习惯写,
   * 图表此前用 Vela 默认才显得是绿涨。切到 `intl` 只是把两个语义色对调。
   */
  colorScheme: ColorScheme;
  /**
   * 外部链接的打开方式。默认 `browser`:保持改造前的行为(系统浏览器新标签页),
   * 也是「这个部署没有宿主浏览器 tab」时唯一能走通的那条路。
   */
  externalLinkOpening: ExternalLinkOpening;
  /**
   * 插件更新通道。默认 `latest`:npm 的默认 tag,也就是正式版。
   *
   * 它是**安装级**偏好(不是某个工作区的),因为装上的是 profile 里的 bundle;
   * 宿主用同一份值决定 `update-check` 报哪条通道的版本,所以客户端不能在请求里
   * 自己声明正式/预发布。
   */
  updateChannel: UpdateChannel;
  /**
   * 加入体验改善计划。默认开,与引入开关前的收集行为一致。
   *
   * 关掉后停止产生遥测事件与外发(本地事件文件、云端上报、viben 云 trace),
   * 本机运行日志与 `client.log` 照写 —— 见 `docs/architecture/20-observability.md`。
   */
  experienceImprovement: boolean;
}

/**
 * 偏好的默认值 —— 校验、表单、以及两侧的解析都从它派生。
 *
 * 它是**唯一**的兜底来源:客户端在读到畸形值时退回这里,host 在 schema 默认值
 * 与 `resolvePrefs` 里也用它。两处各写一份默认值迟早会分叉。
 */
export const DEFAULT_PREFS: InvestPrefs = {
  panelSwitch: 'switch',
  pinToSidebar: true,
  colorScheme: 'cn',
  externalLinkOpening: 'browser',
  updateChannel: DEFAULT_UPDATE_CHANNEL,
  experienceImprovement: true,
};
