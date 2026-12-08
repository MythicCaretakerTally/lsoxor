// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 页面栈的「回首页」出口。
 *
 * 退栈只回到上一页，而上一页也可能正是错误的来源；首页是静态内容，不依赖任何
 * 会话或详情数据，是页面画不出来时唯一确定可用的落点。清栈之后再切导航页，
 * 两个动作都失败（精简部署）时至少栈已经清了，工作台仍在。
 *
 * @module dsh-invest/client/pages/leave-home
 */

import type { InvestPagesApi } from '../invest/pages.ts';
import { currentInvestService } from '../invest/current.ts';
import { getShell } from '../shell.ts';
import { HOME_NAV_PAGE } from '../../shared/pages.ts';

/**
 * 清掉页面栈并切回首页。
 * @param stack - 要清的栈；缺省用当前工作台服务里的页面栈。
 */
export function leavePageStackToHome(stack?: InvestPagesApi): void {
  const service = currentInvestService();
  (stack ?? service?.pages)?.closeAll();
  const nav = service?.nav;
  const target = nav?.has(HOME_NAV_PAGE) === true
    ? HOME_NAV_PAGE
    : nav?.list()[0]?.id;
  if (target === undefined) return;
  getShell()?.setPath(target);
}
