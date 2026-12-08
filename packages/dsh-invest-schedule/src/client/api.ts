// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `/dsh-invest-schedule/*` 的浏览器客户端。
 *
 * 每个方法只做“发请求 + 把 `{ok:false}` 与网络错误折成同一个结果形状”。
 * 不缓存、不乐观更新:页面拿到 `domain/changed` 后重读,才看到新状态。
 *
 * @module dsh-invest-schedule/client/api
 */

import { SCHEDULE_ROUTE_PREFIX } from '../shared/constants.ts';
import type {
  CreateScheduleInput,
  ScheduleFilter,
  ScheduleHandlerInfo,
  ScheduleRun,
  ScheduleTaskView,
  UpdateSchedulePatch,
} from '../shared/schedule.ts';
import type { EventHit, EventSourceInfo } from '../shared/event-alert.ts';
import type { AgentSessionInfo } from '../shared/session-targets.ts';
import type { DeclaredScheduleDetail, DeclaredScheduleSummary } from '../shared/declared.ts';

/** 失败。`code` 是服务端码,或客户端补的 `network` / `bad-response`。 */
export interface ApiFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
}

/** 成功。 */
export interface ApiSuccess<T> {
  readonly ok: true;
  readonly value: T;
}

/** 请求结果。 */
export type ApiResult<T> = ApiSuccess<T> | ApiFailure;

/** 列表结果。 */
export interface TaskListPayload {
  readonly tasks: readonly ScheduleTaskView[];
  readonly handlers: readonly ScheduleHandlerInfo[];
  /** 事件提醒可用的源；没有事件源时为空表。 */
  readonly sources: readonly EventSourceInfo[];
  /** 应用内置的周期任务；没有声明时为空表。 */
  readonly declared: readonly DeclaredScheduleSummary[];
  /** 任务存储是否就绪；false 时只能看内置投影。 */
  readonly storage?: boolean;
}

/** 详情结果。 */
export interface TaskDetailPayload {
  readonly task: ScheduleTaskView;
  readonly runs: readonly ScheduleRun[];
  /** 事件提醒的命中记录；非事件任务为空表。 */
  readonly hits: readonly EventHit[];
}

/** HTTP 客户端。 */
export interface ScheduleApi {
  list(filter?: ScheduleFilter, search?: string): Promise<ApiResult<TaskListPayload>>;
  detail(id: string): Promise<ApiResult<TaskDetailPayload>>;
  /** 聚合声明的子项（目录的每个 slot 等）。 */
  declaredDetail(id: string): Promise<ApiResult<DeclaredScheduleDetail>>;
  create(input: CreateScheduleInput): Promise<ApiResult<ScheduleTaskView>>;
  update(id: string, patch: UpdateSchedulePatch, expectedUpdatedAt?: string): Promise<ApiResult<ScheduleTaskView>>;
  run(id: string): Promise<ApiResult<ScheduleRun>>;
  pause(id: string, expectedUpdatedAt?: string): Promise<ApiResult<ScheduleTaskView>>;
  resume(id: string, expectedUpdatedAt?: string): Promise<ApiResult<ScheduleTaskView>>;
  remove(id: string): Promise<ApiResult<{ readonly deleted: boolean }>>;
  status(): Promise<ApiResult<{ readonly ready: boolean }>>;
}

/** 一条错误响应的最小形状。 */
function failureOf(payload: unknown, status: number): ApiFailure {
  if (typeof payload === 'object' && payload !== null) {
    const record = payload as { code?: unknown; message?: unknown };
    return {
      ok: false,
      code: typeof record.code === 'string' ? record.code : `http-${String(status)}`,
      message: typeof record.message === 'string' ? record.message : `HTTP ${String(status)}`,
    };
  }
  return { ok: false, code: `http-${String(status)}`, message: `HTTP ${String(status)}` };
}

/** 发一个 JSON 请求。 */
async function request<T>(
  path: string,
  init?: { readonly method?: string; readonly body?: unknown },
): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(`${SCHEDULE_ROUTE_PREFIX}${path}`, {
      method: init?.method ?? 'GET',
      headers: init?.body === undefined ? { accept: 'application/json' } : {
        accept: 'application/json',
        'content-type': 'application/json',
      },
      ...(init?.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  } catch (error) {
    return {
      ok: false,
      code: 'network',
      message: error instanceof Error ? error.message : String(error),
    };
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, code: 'bad-response', message: `HTTP ${String(response.status)} 没有 JSON 响应` };
  }
  if (response.ok) {
    if (typeof payload === 'object' && payload !== null && (payload as { ok?: unknown }).ok === true) {
      return { ok: true, value: (payload as { value: T }).value };
    }
    return { ok: false, code: 'bad-response', message: '响应缺少 ok/value' };
  }
  return failureOf(payload, response.status);
}

/**
 * 读可绑定会话清单与在线/归档状态。
 * @returns 会话清单；失败时带可重试的错误说明。
 */
export function listAgentSessions(): Promise<ApiResult<{ readonly sessions: readonly AgentSessionInfo[] }>> {
  return request('/agent-sessions');
}

/** 造一个客户端。 */
export function createScheduleApi(): ScheduleApi {
  const idPath = (id: string): string => `/tasks/${encodeURIComponent(id)}`;
  return {
    list(filter = 'all', search = '') {
      const query = new URLSearchParams();
      if (filter !== 'all') query.set('status', filter);
      if (search.trim() !== '') query.set('search', search.trim());
      const serialized = query.toString();
      const suffix = serialized === '' ? '' : `?${serialized}`;
      return request<TaskListPayload>(`/tasks${suffix}`);
    },
    detail(id) {
      return request<TaskDetailPayload>(idPath(id));
    },
    declaredDetail(id) {
      return request<DeclaredScheduleDetail>(`/declared/${encodeURIComponent(id)}`);
    },
    create(input) {
      return request<ScheduleTaskView>('/tasks', { method: 'POST', body: input });
    },
    update(id, patch, expectedUpdatedAt) {
      return request<ScheduleTaskView>(idPath(id), {
        method: 'PATCH',
        body: { patch, ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }) },
      });
    },
    run(id) {
      return request<ScheduleRun>(`${idPath(id)}/run`, { method: 'POST' });
    },
    pause(id, expectedUpdatedAt) {
      return request<ScheduleTaskView>(`${idPath(id)}/pause`, {
        method: 'POST',
        ...(expectedUpdatedAt === undefined ? {} : { body: { expectedUpdatedAt } }),
      });
    },
    resume(id, expectedUpdatedAt) {
      return request<ScheduleTaskView>(`${idPath(id)}/resume`, {
        method: 'POST',
        ...(expectedUpdatedAt === undefined ? {} : { body: { expectedUpdatedAt } }),
      });
    },
    remove(id) {
      return request<{ readonly deleted: boolean }>(idPath(id), { method: 'DELETE' });
    },
    status() {
      return request<{ readonly ready: boolean }>('/status');
    },
  };
}
