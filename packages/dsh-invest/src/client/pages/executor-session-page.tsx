// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * Executor Session 整页（宿主页面栈，D-18）。
 *
 * 策略 tab 的列表与策略详情仍是底页内的局部视图；点 Executor Session 时把这一页
 * 压进核心的页面栈，和行情卡打开标的详情同一条路：整页覆盖、Esc/返回键退栈、
 * 底页保留列表/策略详情与滚动位置。
 *
 * 页面**没有第二层 Header**：返回键放进执行会话自己的标题行（`SessionHeader`），
 * 工作区的面包屑、策略/会话菜单与待处理徽标都属于底页，不带到整页上来。
 *
 * @module dsh-invest/client/pages/executor-session-page
 */

import { createElement, type ReactElement } from 'react';
import type { PageRenderProps } from '../invest/pages.ts';
import { ExecutorSessionPage } from '../executor-session-page.tsx';
import { ExecutorSessionBoundary } from '../executor-session-boundary.tsx';
import { leavePageStackToHome } from './leave-home.ts';
import { usePageExit } from './page-exit.ts';

/**
 * 页面 kind（`pages.register` / `pages.open` / 宿主 `ViewRequest` 的同一个值）。
 *
 * 定义在 `shared/pages.ts`:宿主发起自动展示时也要用同一个字符串。
 */
export { EXECUTOR_SESSION_PAGE } from '../../shared/pages.ts';

/** `executor-session` 页的入口参数。 */
export interface ExecutorSessionPageParams {
  readonly executorSessionId: string;
  /** 会话名字；页面栈的 `title` 与失败提示用，正文标题仍由 surface 自己画。 */
  readonly name?: string;
}

/**
 * Executor Session 整页。
 * @param props - 页面栈的渲染入参；`params` 见 {@link ExecutorSessionPageParams}。
 * @returns 执行会话正文；返回键由 surface 标题行画。
 */
export function ExecutorSessionPageView({ params, back, t, locale }: PageRenderProps<ExecutorSessionPageParams>): ReactElement {
  /*
   * 退出口优先用页面栈通过 context 给的那一份：它直接拿到这个栈实例，
   * 不依赖 `currentInvestService()` 是否已经就位。独立挂载（测试/旧宿主）时退回
   * 服务单例。
   */
  const exit = usePageExit();
  const leave = exit?.back ?? back;
  const home = exit?.home ?? leavePageStackToHome;
  return createElement(ExecutorSessionBoundary, { t, onLeave: leave, onHome: home }, createElement(ExecutorSessionPage, {
    executorSessionId: params.executorSessionId,
    onBack: leave,
    onHome: home,
    t,
    ...(locale === undefined ? {} : { locale }),
  }));
}

/** 页面注册 / 压栈用的标题：名字缺省时退回 id，不让页面栈显示空标题。 */
export function executorSessionPageTitle(params: ExecutorSessionPageParams): string {
  return params.name ?? params.executorSessionId;
}
