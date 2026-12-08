/**
 * 会话面板里「打开交易」的导航：切到投资 tab 的页签席位并进策略页。
 * 页面壳与页面栈属于核心，交易区只调用这个入口。
 */
import { currentInvestService } from './invest/current.ts';
import { getShell } from './shell.ts';

/** 打开交易工作台（投资 tab 的策略页）。 */
export function openTradingWorkbench(): void {
  const shell = getShell();
  if (shell === undefined) return;
  try {
    currentInvestService()?.pages?.setSeat('tab');
  } catch {
    // 没有页面栈时 shell 仍可能挂着一个不需要栈的路径。
  }
  try {
    shell.navigate('strategy');
  } catch {
    // 页面壳不在场时只能留在原处
  }
}
