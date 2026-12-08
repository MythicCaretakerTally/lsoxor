/**
 * 执行会话的 core-owned dataset：`session-view` / `session-journal` /
 * `session-execution-events` / `session-signals` / `executor-sessions`。
 *
 * `ExecutorSessionApi` 仍是上游；这里把它的两个异步迭代器包成 dataset，
 * 用 journal 投递语义保证 patch/事件不丢。旧 `exec-view`/`exec-journal` kind
 * 暂时保留给旧宿主/旧客户端。
 *
 * @module dsh-invest/host/trading/executor-datasets
 */

import type {
  ExecutorJournalFrame,
  ExecutorSessionApi,
  ExecutorSessionSummaryView,
  ExecutorViewEvent,
} from 'dsh-invest-executor-api';
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import type {
  DatasetProvider,
  DatasetSubscribeContext,
  DatasetSubscription,
} from '../../shared/invest/dataset.ts';
import {
  SESSION_EXECUTION_EVENTS_DATASET_ID,
  SESSION_JOURNAL_DATASET_ID,
  SESSION_LIST_DATASET_ID,
  SESSION_SIGNALS_DATASET_ID,
  SESSION_VIEW_DATASET_ID,
} from '../../shared/invest/session.ts';
import {
  ExecutionEventCoalescer,
  SESSION_EXECUTION_EVENT_SCHEMA,
  hintOf,
  sessionExecutionParams,
} from './execution-events.ts';

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function fromSeqOf(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function sessionOf(params: Readonly<Record<string, unknown>>): string {
  const id = text(params['sessionId']);
  if (id === undefined) throw Object.assign(new Error('sessionId 必须是非空字符串'), { code: 'bad-args' });
  return id;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

export interface ExecutorDatasetOptions {
  readonly sessionsFor: (hints: { readonly workspace: string }) => Promise<ExecutorSessionApi>;
  /**
   * 订阅本工作区全部会话的 append（列表 dataset 用）；缺省时列表只给首帧。
   */
  readonly watchSessions?: (workspace: string, listener: (event: ExecutorEvent) => void) => () => void;
  /**
   * 订阅会话 append（执行事件提示用）；缺省时该 dataset 仍注册，但订阅会报
   * `not-covered`。index 用 `executorHostFor(workspace).watchAppend` 接上。
   */
  readonly watchAppend?: (
    workspace: string,
    sessionId: string,
    listener: (event: ExecutorEvent) => void,
  ) => () => void;
  readonly warn?: (message: string) => void;
}

function follow<T>(
  ctx: DatasetSubscribeContext,
  sessionId: string,
  open: (api: ExecutorSessionApi) => AsyncIterable<T>,
  emit: (value: T) => void,
  options: ExecutorDatasetOptions,
  warn: (message: string) => void,
): DatasetSubscription {
  let stopped = false;
  void (async () => {
    let attempt = 0;
    while (!stopped && !ctx.signal.aborted) {
      try {
        const api = await options.sessionsFor({ workspace: listWorkspaceOf(ctx) });
        attempt = 0;
        for await (const value of open(api)) {
          if (stopped || ctx.signal.aborted) return;
          emit(value);
        }
      } catch (error) {
        if (stopped || ctx.signal.aborted) return;
        const message = error instanceof Error ? error.message : String(error);
        warn(`executor dataset '${sessionId}' 断流:${message}`);
        /*
         * 会话不存在 / 参数非法重连也不会变好：每秒重试只会把日志刷满，
         * 界面还一直等一个永远不会来的首帧。停止订阅，让读侧按失败收口。
         */
        const code = (error as { code?: unknown }).code;
        if (code === 'not-found' || code === 'bad-args' || message.startsWith('not-found')) return;
      }
      if (stopped || ctx.signal.aborted) return;
      attempt += 1;
      await delay(Math.min(10_000, 1_000 * 2 ** (attempt - 1)));
    }
  })();
  return { stop: () => { stopped = true; } };
}

function workspaceOf(ctx: { readonly workspace?: string }): string {
  if (ctx.workspace === undefined || ctx.workspace.trim() === '') {
    throw Object.assign(new Error('workspace 为空，无法打开执行会话 dataset'), { code: 'bad-args' });
  }
  return ctx.workspace;
}

/**
 * 列表的归属：params 里的 workspace 优先。
 *
 * mux 的 hello 只在建连时读一次会话 id；页面切会话后连接不变，服务端按旧会话
 * 解析出来的 workspace 可能还是上一次的。页面把自己的工作区随订阅传下来，
 * 与 portfolios / watchlist 两个端口把 workspace 放进 key 是同一条理由。
 */
function listWorkspaceOf(ctx: { readonly params?: Readonly<Record<string, unknown>>; readonly workspace?: string }): string {
  const hinted = ctx.params?.['workspace'];
  if (typeof hinted === 'string' && hinted.trim() !== '') return hinted;
  return workspaceOf(ctx);
}

/**
 * 列表行只由生命周期/标题/关联事件改变；成交、调度、盘口这些 append 不改行。
 * 不筛的话，跑着的会话每写一条事件都要重折一遍全部日志。
 */
function changesSessionList(event: ExecutorEvent): boolean {
  return event.type.startsWith('session/')
    || event.type.startsWith('title/')
    || event.type.startsWith('link/');
}

/** 读一次会话列表；上游没提供集合面时按空表。 */
async function readSessions(
  workspace: string,
  options: ExecutorDatasetOptions,
): Promise<readonly ExecutorSessionSummaryView[]> {
  const api = await options.sessionsFor({ workspace });
  return (await api.list?.()) ?? [];
}

/**
 * 造执行会话 dataset（视图 / 日志 / 执行事件 / 列表）。
 * @param options - 会话 API 解析、变化信号与诊断出口。
 * @returns dataset provider 数组。
 */
export function createExecutorDatasets(options: ExecutorDatasetOptions): readonly DatasetProvider[] {
  const warn = options.warn ?? (() => {});
  const view: DatasetProvider = {
    id: SESSION_VIEW_DATASET_ID,
    plugin: 'dsh-invest',
    title: { zh: '执行会话视图', en: 'Execution view' },
    description: { zh: '会话视图快照与补丁', en: 'Session view snapshot and patches' },
    delivery: 'journal',
    minIntervalMs: 1_000,
    async read(ctx) {
      const sessionId = sessionOf(ctx.params);
      const workspace = listWorkspaceOf(ctx);
      const api = await options.sessionsFor({ workspace });
      return api.snapshot(sessionId);
    },
    subscribe(ctx, emit) {
      const sessionId = sessionOf(ctx.params);
      const workspace = workspaceOf(ctx);
      void workspace;
      return follow<ExecutorViewEvent>(
        ctx,
        sessionId,
        (api) => api.eventStream(sessionId, fromSeqOf(ctx.params['fromSeq'])),
        emit,
        options,
        warn,
      );
    },
  };
  const journal: DatasetProvider = {
    id: SESSION_JOURNAL_DATASET_ID,
    plugin: 'dsh-invest',
    title: { zh: '执行会话日志', en: 'Execution journal' },
    description: { zh: '会话事件日志', en: 'Session event journal' },
    delivery: 'journal',
    minIntervalMs: 1_000,
    async read() {
      throw Object.assign(new Error('session-journal 只支持订阅'), { code: 'not-implemented' });
    },
    subscribe(ctx, emit) {
      const sessionId = sessionOf(ctx.params);
      workspaceOf(ctx);
      return follow<ExecutorJournalFrame>(
        ctx,
        sessionId,
        (api) => api.journal(sessionId, fromSeqOf(ctx.params['fromSeq'])),
        emit,
        options,
        warn,
      );
    },
  };
  const executionEvents: DatasetProvider = {
    id: SESSION_EXECUTION_EVENTS_DATASET_ID,
    plugin: 'dsh-invest',
    title: { zh: '执行事件', en: 'Execution events' },
    description: {
      zh: '订单/成交的唤醒提示，只带身份与状态，不含量价费',
      en: 'Order/fill wake-up hints with identity and status only',
    },
    delivery: 'journal',
    current: 1,
    versions: { 1: { schema: SESSION_EXECUTION_EVENT_SCHEMA } },
    async read() {
      throw Object.assign(new Error('session-execution-events 只支持订阅'), { code: 'not-implemented' });
    },
    subscribe(ctx, emit) {
      if (options.watchAppend === undefined) {
        throw Object.assign(new Error('这个部署没有接执行事件监听'), { code: 'not-covered' });
      }
      const params = sessionExecutionParams(ctx.params);
      const workspace = workspaceOf(ctx);
      const coalescer = new ExecutionEventCoalescer(100, emit);
      let stopped = false;
      const unwatch = options.watchAppend(workspace, params.sessionId, (event) => {
        if (stopped) return;
        const hint = hintOf(event, params.accountId);
        if (hint !== undefined) coalescer.push(hint);
      });
      return {
        stop: () => {
          stopped = true;
          coalescer.stop();
          unwatch();
        },
      };
    },
  };
  /*
   * 信号通道：只装宿主主动推的东西（trigger/fired），没有上游也没有回放。agent
   * 订阅它就是「这条会话的信号推给我」，投递走 `MuxSessionSubscriptions.publish`。
   */
  const signals: DatasetProvider = {
    id: SESSION_SIGNALS_DATASET_ID,
    plugin: 'dsh-invest',
    title: { zh: '执行会话信号', en: 'Executor signals' },
    description: {
      zh: '宿主主动推给 agent 的信号（trigger/fired），只走投递、不回放',
      en: 'Signals the host pushes to agents (trigger/fired); delivery only, no replay',
    },
    delivery: 'journal',
    async read() {
      throw Object.assign(new Error('session-signals 只支持订阅'), { code: 'not-implemented' });
    },
    subscribe() {
      return { stop: () => {} };
    },
  };
  /*
   * 列表：推送面替代页面的 5s 轮询。会话 append（created/started/stopped/标题…）
   * 会改行，所以每次 append 都 debounce 后重读一次；内容相同也照发，由 hub 的
   * 数据地板合并（≤5s 一帧），页面不必自己判断。
   */
  const sessions: DatasetProvider = {
    id: SESSION_LIST_DATASET_ID,
    plugin: 'dsh-invest',
    title: { zh: '执行会话列表', en: 'Executor sessions' },
    description: {
      zh: '执行会话的列表投影；会话变化时由宿主推送',
      en: 'Executor session list projection, pushed when sessions change',
    },
    delivery: 'latest',
    async read(ctx) {
      return await readSessions(listWorkspaceOf(ctx), options);
    },
    subscribe(ctx, emit) {
      const workspace = listWorkspaceOf(ctx);
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const flush = async (): Promise<void> => {
        timer = undefined;
        try {
          const rows = await readSessions(workspace, options);
          if (!stopped) emit(rows);
        } catch (error) {
          warn(`执行会话列表读取失败:${error instanceof Error ? error.message : String(error)}`);
        }
      };
      /** 一次 tick 会连续写多条事件；合并成一次重读。 */
      const schedule = (): void => {
        if (stopped || timer !== undefined) return;
        timer = setTimeout(() => { void flush(); }, 150);
        (timer as { unref?: () => void }).unref?.();
      };
      void flush();
      const unwatch = options.watchSessions?.(workspace, (event) => {
        if (changesSessionList(event)) schedule();
      });
      return {
        stop: () => {
          stopped = true;
          if (timer !== undefined) clearTimeout(timer);
          timer = undefined;
          unwatch?.();
        },
      };
    },
  };
  return [view, journal, executionEvents, signals, sessions];
}
