// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 当前页面上的工作台服务单例（浏览器半）。
 *
 * 为什么需要它：设置对话框深在 `InvestTab` 的组件树里，而 provider 配置面板的
 * 注册表挂在 `ctx.invest` 上（子插件的 client 半通过它注册）。把服务一层层透传
 * 会把这条接缝变成每个中间组件都要知道的参数；这里只暴露一个**读**入口，写仍然
 * 走 `ctx.invest`。
 *
 * @module dsh-invest/client/invest/current
 */

import type { InvestWorkbenchServiceLike } from './types.ts';

let current: InvestWorkbenchServiceLike | undefined;

/**
 * 记录本页的工作台服务。
 * @param service - `apply` 建好的服务面。
 */
export function setCurrentInvestService(service: InvestWorkbenchServiceLike | undefined): void {
  current = service;
}

/** 本页的工作台服务；还没挂载/测试环境里可能是 undefined。 */
export function currentInvestService(): InvestWorkbenchServiceLike | undefined {
  return current;
}
