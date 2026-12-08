/**
 * 应用内置周期任务的**只读投影**类型（双半共享）。
 *
 * 声明由宿主进程里的模块提交（`ctx.investSchedule.declare`），调度仍归模块自己；
 * 页面只读这些字段。这里没有函数，浏览器产物不会被打进宿主闭包。
 *
 * @module dsh-invest-schedule/shared/declared
 */

/** 一段双语文本。两种语言都必填。 */
export interface BilingualText {
  readonly zh: string;
  readonly en: string;
}

/** 声明的状态。`error` 表示 owner 侧有失败，但任务仍在调度。 */
export type DeclaredScheduleStatus = 'active' | 'paused' | 'ended' | 'disabled' | 'error';

/** 一次执行的摘要。 */
export interface DeclaredScheduleRun {
  readonly at: string;
  readonly ok: boolean;
  readonly durationMs?: number;
  readonly error?: string;
}

/** 聚合声明展开后的一个子项（例如目录的每个 market slot）。 */
export interface DeclaredScheduleChild {
  readonly id: string;
  readonly title: BilingualText;
  readonly cadence?: BilingualText;
  readonly status: DeclaredScheduleStatus;
  readonly nextAt?: string;
  readonly lastRun?: DeclaredScheduleRun;
  readonly detail?: BilingualText;
  /** 这一行对应的执行会话;有值时详情页点它打开执行会话整页。 */
  readonly executorSessionId?: string;
}

/** 列表行。 */
export interface DeclaredScheduleSummary {
  readonly id: string;
  readonly owner: string;
  readonly title: BilingualText;
  readonly cadence: BilingualText;
  readonly status: DeclaredScheduleStatus;
  readonly nextAt?: string;
  readonly lastRun?: DeclaredScheduleRun;
  readonly childrenCount?: number;
}

/** 详情。`error` 只在读取声明本身失败时出现。 */
export interface DeclaredScheduleDetail {
  readonly declaration: DeclaredScheduleSummary;
  readonly children: readonly DeclaredScheduleChild[];
  readonly error?: string;
}
