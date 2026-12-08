// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表页与工作台服务之间的单向联动。
 *
 * ChartPage 是壳的零入参页面组件,拿不到 Cordis 的 `ctx.invest`;这里只保存
 * 入口创建好的服务实例,不复制状态。自选表点击时服务写 activeInstrument,
 * 图表页订阅后按 `venue:ticker` 切图。
 *
 * @module dsh-invest/client/invest/page-link
 */

import type { InvestWorkbenchServiceLike } from './types.ts';

let service: InvestWorkbenchServiceLike | undefined;

/**
 * 设置图表页可读的工作台服务。
 * @param next - 服务;卸载时为 undefined。
 */
export function setPageInvest(next: InvestWorkbenchServiceLike | undefined): void {
  service = next;
}

/**
 * 取图表页可读的工作台服务。
 * @returns 服务或 undefined。
 */
export function pageInvest(): InvestWorkbenchServiceLike | undefined {
  return service;
}
