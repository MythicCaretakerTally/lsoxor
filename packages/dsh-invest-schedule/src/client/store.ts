// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 任务目录的可观察 store。
 *
 * ## 为什么不是页面里的 useEffect + 乐观更新
 *
 * 宿主的 `domain/changed` 是唯一的“写已落地”信号。SSE 的 `changed` 直接带整份
 * 目录，store 用它替换快照；写被拒时没有事件，界面自然保留旧值。这样不存在
 * “先画成功、失败再回滚”的中间态，也不需要每个动作各写一份回滚逻辑。
 *
 * 目录的节拍全在宿主：存储变更由 `domain/changed` 触发，内置声明的
 * `nextAt/lastRun` 由宿主的分钟级投影比较触发。浏览器没有定时刷新。
 *
 * @module dsh-invest-schedule/client/store
 */

import { SCHEDULE_ROUTE_PREFIX } from '../shared/constants.ts';
import type { ScheduleHandlerInfo, ScheduleTaskView } from '../shared/schedule.ts';
import type { EventSourceInfo } from '../shared/event-alert.ts';
import type { DeclaredScheduleSummary } from '../shared/declared.ts';
import { createScheduleApi, type ScheduleApi, type TaskListPayload } from './api.ts';

/** 目录快照。 */
export interface ScheduleSnapshot {
  readonly status: 'loading' | 'ready' | 'error';
  readonly tasks: readonly ScheduleTaskView[];
  readonly handlers: readonly ScheduleHandlerInfo[];
  /** 事件提醒可用的源。 */
  readonly sources: readonly EventSourceInfo[];
  /** 应用内置的周期任务。 */
  readonly declared: readonly DeclaredScheduleSummary[];
  /** 任务存储是否就绪；false 时任务区只显示说明。 */
  readonly storage: boolean;
  /** 读失败时的说明;成功时为 undefined。 */
  readonly error?: string;
  /** 每次成功重读自增;详情用它判断要不要重取 runs。 */
  readonly revision: number;
}

const INITIAL: ScheduleSnapshot = {
  status: 'loading',
  tasks: [],
  handlers: [],
  sources: [],
  declared: [],
  storage: true,
  revision: 0,
};

/** SSE `changed` 的载荷：与 `GET /tasks` 同形，解析失败时返回 undefined。 */
function payloadOf(data: unknown): TaskListPayload | undefined {
  if (typeof data !== 'string' || data === '') return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return undefined;
  }
  const envelope = typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : undefined;
  const value = envelope?.['value'];
  const record = typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined;
  if (record === undefined) return undefined;
  if (!Array.isArray(record['tasks']) || !Array.isArray(record['handlers']) || !Array.isArray(record['declared'])) return undefined;
  return value as unknown as TaskListPayload;
}

/** 一个可观察的任务目录。 */
export class ScheduleStore {
  private snapshot: ScheduleSnapshot = INITIAL;
  private readonly listeners = new Set<() => void>();
  private readonly api: ScheduleApi;
  private source: EventSource | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private opened = false;
  private inFlight = false;
  private pending = false;
  private disposed = false;

  /**
   * @param api - HTTP 客户端;测试可替换。
   */
  constructor(api: ScheduleApi = createScheduleApi()) {
    this.api = api;
  }

  /** 订阅快照变化。 */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** 当前快照。 */
  getSnapshot = (): ScheduleSnapshot => this.snapshot;

  /** 开始订阅变更并拉第一份目录。 */
  start(): void {
    if (this.disposed) return;
    this.openEvents();
    void this.refresh();
  }

  /** 重读目录;并发调用合并成一次,后到的请求排一次重跑。 */
  refresh(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.inFlight) {
      this.pending = true;
      return Promise.resolve();
    }
    this.inFlight = true;
    const run = async (): Promise<void> => {
      do {
        this.pending = false;
        const result = await this.api.list('all');
        if (this.disposed) return;
        if (result.ok) {
          this.publish({
            status: 'ready',
            tasks: result.value.tasks,
            handlers: result.value.handlers,
            sources: result.value.sources ?? [],
            declared: result.value.declared,
            storage: result.value.storage !== false,
            revision: this.snapshot.revision + 1,
          });
        } else {
          this.publish({
            ...this.snapshot,
            status: 'error',
            error: result.message,
            revision: this.snapshot.revision + 1,
          });
        }
      } while (this.pending && !this.disposed);
    };
    return run().finally(() => {
      this.inFlight = false;
    });
  }

  /** 停止事件订阅;页面卸载时调用。 */
  dispose(): void {
    this.disposed = true;
    this.source?.close();
    this.source = undefined;
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.listeners.clear();
  }

  private publish(next: ScheduleSnapshot): void {
    this.snapshot = next;
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        /* 订阅者抛错不影响目录 */
      }
    }
  }

  private openEvents(): void {
    if (this.source !== undefined) return;
    if (typeof EventSource === 'undefined') return;
    try {
      const source = new EventSource(`${SCHEDULE_ROUTE_PREFIX}/events`);
      source.addEventListener('changed', (event) => {
        const payload = payloadOf((event as MessageEvent).data);
        if (payload === undefined) {
          // 老宿主只写空 data：退回一次重读。
          void this.refresh();
          return;
        }
        this.applyPayload(payload);
      });
      source.onopen = () => {
        // 重连后补一次：断开期间错过的事件不会重发；首次连上但首读失败也补一次。
        if (this.opened || this.snapshot.status !== 'ready') void this.refresh();
        this.opened = true;
      };
      source.onerror = () => {
        // 404/网关未就绪时 EventSource 不会重试;关掉后按固定间隔重开。
        source.close();
        if (this.source === source) this.source = undefined;
        if (this.disposed) return;
        if (this.retryTimer !== undefined) return;
        this.retryTimer = setTimeout(() => {
          this.retryTimer = undefined;
          if (!this.disposed) this.openEvents();
        }, 5_000);
        (this.retryTimer as { unref?: () => void }).unref?.();
      };
      this.source = source;
    } catch {
      this.source = undefined;
    }
  }

  private applyPayload(value: TaskListPayload): void {
    this.publish({
      status: 'ready',
      tasks: value.tasks,
      handlers: value.handlers,
      sources: value.sources ?? [],
      declared: value.declared,
      storage: value.storage !== false,
      revision: this.snapshot.revision + 1,
    });
  }
}
