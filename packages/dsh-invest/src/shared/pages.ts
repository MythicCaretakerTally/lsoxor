// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主页面栈的**共享类型**（双半纯类型，无运行期代码）。
 *
 * 页面管理归 dsh-invest 核心（D-18）：插件注册页面组件、按 kind 打开整页，
 * 核心渲染在 workbench 的整页层里。entry 只带可序列化的 `kind`/`params`，
 * 为以后加 URL 薄层留路（本次不做 URL）。
 *
 * @module dsh-invest/shared/pages
 */

/** 页面栈落在哪个席位：右栏 tab 或左栏 main。 */
export type PageSeat = 'tab' | 'main';

/**
 * Executor Session 整页的 kind。
 *
 * 放在共享层是因为宿主要用它发起「自动展示这一页」的请求（`ViewRequest.kind`），
 * 而浏览器半要注册同一个 kind。两处各写一个字符串，改一处就会静默变成
 * 「请求发出去了、没人认领」。
 */
export const EXECUTOR_SESSION_PAGE = 'executor-session';

/**
 * 首页的导航页 id。
 *
 * 与 `dsh-invest-home` 注册的 `HOME_NAV_ID` 同值。核心只在「渲染失败要退回一个
 * 可用页面」时用一次：清掉页面栈再切到它；首页插件缺席时回退到导航第一项。
 */
export const HOME_NAV_PAGE = 'home';

/**
 * 应用内浏览器页的 kind。
 *
 * 偏好 `externalLinkOpening = in-app` 时，左栏全局页面里的外部链接压进页面栈；
 * 右栏 tab 里则开宿主的浏览器 tab（不进这个栈）。放共享层只为和别的 kind 排在一起。
 */
export const BROWSER_PAGE = 'browser';

/**
 * 首跑引导页的 kind（窄屏走页面栈，宽屏仍弹窗）。
 *
 * 同样放共享层：host 侧的 provider 要 open，浏览器侧要注册同一个字符串。
 */
export const ONBOARDING_PAGE = 'onboarding';

/** 栈内一个页面的快照。 */
export interface PageEntry<P = unknown> {
  /** 栈内唯一，open 时生成。 */
  readonly id: string;
  /** 页面 kind（`home-card` / `instrument` / `plugin:<id>` ...）。 */
  readonly kind: string;
  /** 打开时的参数（须可序列化）。 */
  readonly params: P;
  /** 已解析的标题（host header 用）。 */
  readonly title: string;
  /** 共享元素 layoutId（卡片标题/图标 → 页面 header）；不填则不做共享元素。 */
  readonly sharedId?: string;
}
