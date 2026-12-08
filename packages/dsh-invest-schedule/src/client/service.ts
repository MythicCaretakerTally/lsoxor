// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 子插件的类型入口(type-only barrel)。
 *
 * 只导出类型;运行期入口是 `dsh-invest-schedule/client`。
 * @module dsh-invest-schedule/client/service
 */

export type * from '../shared/schedule.ts';
export type { ApiFailure, ApiResult, ApiSuccess, ScheduleApi, TaskDetailPayload, TaskListPayload } from './api.ts';
export type { ScheduleSnapshot, ScheduleStore } from './store.ts';
export type { LocaleFace, PagesFace, SlotsLike } from './types.ts';
