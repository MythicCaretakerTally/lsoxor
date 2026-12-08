// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 图表页宿主动作写入 studies 后通知已挂载的代码编辑器重新对齐文档。
 *
 * 面板只在挂载/切 cell 时读快照;宿主侧 `chart.apply_script` / `chart.backtest.run`
 * 写的是 chart.json,已打开的面板不会自动知道。这个事件把那一跳补上。
 *
 * @module dsh-invest/client/chart/pine-panel/events
 */

/** 已挂载代码编辑器重新对齐图表文档。 */
export const PINE_PANEL_SYNC_EVENT = 'dsh-invest:pine-sync';

/** 事件细节。 */
export interface PinePanelSyncDetail {
  /** 只通知这张图的面板;缺省 = 所有已挂载面板。 */
  readonly slug?: string;
}
