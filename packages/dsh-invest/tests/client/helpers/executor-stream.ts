// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行会话页只走订阅面：用例挂载页面前先装一个不下发帧的端口。
 * 返回卸载函数；每个用例结束都要调，避免端口串到下一个用例。
 *
 * @module tests/client/helpers/executor-stream
 */

import { installMuxExecutorPort } from '../../../src/client/mux/port.ts';

/** 装上静默端口。 */
export function installSilentExecutorPort(): () => void {
  return installMuxExecutorPort({
    subscribeView: () => () => {},
    subscribeJournal: () => () => {},
    subscribeEquity: () => () => {},
    connected: true,
  });
}
