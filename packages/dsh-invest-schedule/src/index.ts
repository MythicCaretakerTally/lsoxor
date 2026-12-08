// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * host 半入口:自动化任务的权威存储、调度器、HTTP 面与 `me.schedule.event-alert.*` / `me.schedule.price-alert.*` 动作。
 *
 * 三件事全部动态注入,缺任何一条都只少一个能力,不让插件 pending:
 *
 *  · `storageDomain` —— 打开 `dsh_invest_schedule`;没有它时路由回 503,
 *    界面说“存储还没就绪”,不假装任务存在;
 *  · `webServer`      —— `/dsh-invest-schedule/*`(任务读写 + SSE 变更);
 *  · `investActions`  —— agent 的 `me.schedule.event-alert.*` / `me.schedule.price-alert.*`。
 *
 * 另外把任务面提供为 `ctx.investScheduleTasks`,给功能包注册处理器;调度与内置投影
 * 由 core 的 `ctx.investSchedule` 提供。命中投递由本包的 `ctx.agents` 直接写进
 * 绑定的 agent 会话。
 *
 * @module dsh-invest-schedule
 */

import type { Domain } from '@deepseek-ai/dsh-storage-domain';
import type { ActionRegistry, InvestAlertStream, InvestMarketWatch, InvestOutboxService, InvestReadsService, InvestScheduleService } from 'dsh-invest';
import { scheduleDomain, type ScheduleDomain } from './host/domain.ts';
import { registerScheduleActions } from './host/actions.ts';
import { registerPriceAlertActions } from './host/price-alert-actions.ts';
import { PriceAlertService } from './host/price-alerts/service.ts';
import { createE2eMarketWatch } from './host/price-alerts/e2e.ts';
import {
  handleScheduleRoute,
  writeScheduleNotFound,
  SCHEDULE_ROUTE_PREFIX,
  type ScheduleRouteRequest,
  type ScheduleRouteResponse,
} from './host/routes.ts';
import {
  ScheduleService,
  type ScheduleHandler,
  type ScheduleResult,
  type ScheduleRunList,
} from './host/service.ts';
import type {
  CreateScheduleInput,
  ScheduleFilter,
  ScheduleRun,
  ScheduleTaskView,
  UpdateSchedulePatch,
} from './shared/schedule.ts';
import { BUILTIN_HANDLERS, SCHEDULE_DOMAIN_NAME } from './shared/schedule.ts';
import {
  eventAlertPayloadSchema,
  type EventSourceInfo,
  type EventWatchHandle,
  type EventWatchInfo,
  type EventWatchSpec,
} from './shared/event-alert.ts';
import {
  EventWatchError,
  EventWatchRuntime,
  type EventLlmLike,
} from './host/event/runtime.ts';
import {
  archivedSessionIdsOf,
  listAgentSessions,
  type SessionDeliveryDeps,
} from './host/session-delivery.ts';
import type { EventSource } from './host/event/sources.ts';
import { sourceInfo } from './host/event/sources.ts';

/** 插件名(loader 诊断、路由前缀与动作归因)。 */
export const name = 'dsh-invest-schedule';

/** 注入回调拿到的窄面。 */
interface InjectedCtx {
  get(name: string): unknown;
}

/** host 半的 ctx 最小切面(所有宿主服务都可缺席)。 */
export interface HostCtx {
  effect?(fn: () => (() => void) | void, label?: string): unknown;
  logger?: unknown;
  get?(name: string): unknown;
  inject?(
    deps: readonly string[],
    fn: (injected: InjectedCtx) => (() => void) | void,
  ): { dispose?: () => void } | void;
  on?(event: string, listener: (payload: unknown) => void): unknown;
  provide?(name: string, value: unknown): unknown;
}

/** `ctx.investScheduleTasks` 的消费面。 */
export interface InvestScheduleTasksSeam {
  /** 存储是否已就绪。 */
  readonly ready: boolean;
  /** 注册处理器;同名后注册的覆盖先注册的。`options.title` 是界面展示名。 */
  registerHandler(id: string, handler: ScheduleHandler, options?: { readonly title?: string }): () => void;
  /** 当前可选处理器。 */
  handlers(): readonly { readonly id: string; readonly label: string }[];
  list(query?: { readonly status?: ScheduleFilter; readonly search?: string }): readonly ScheduleTaskView[];
  view(id: string): ScheduleTaskView | undefined;
  create(input: CreateScheduleInput): Promise<ScheduleResult<ScheduleTaskView>>;
  update(id: string, patch: UpdateSchedulePatch, expectedUpdatedAt?: string): Promise<ScheduleResult<ScheduleTaskView>>;
  runNow(id: string): Promise<ScheduleResult<ScheduleRun>>;
  pause(id: string, expectedUpdatedAt?: string): Promise<ScheduleResult<ScheduleTaskView>>;
  resume(id: string, expectedUpdatedAt?: string): Promise<ScheduleResult<ScheduleTaskView>>;
  remove(id: string): Promise<ScheduleResult<{ readonly deleted: boolean }>>;
  /** 一个任务的运行记录（新到旧）；任务不存在时 undefined。 */
  runs(id: string, limit?: number): ScheduleRunList | undefined;
  /** 任务发生变化时通知；返回退订函数。 */
  subscribe(listener: () => void): () => void;
}

/**
 * 宿主侧消费者的 ctx 切面。功能包用它注册任务处理器。
 */
export interface InvestScheduleTasksHostCtx {
  readonly investScheduleTasks: InvestScheduleTasksSeam;
}

/**
 * 事件订阅面。下游功能包接进来时只需要这一份接口，不再各自造轮询。
 */
export interface InvestEventWatchSeam {
  /**
   * 建一条订阅（落成 handler=event-alert 的任务）。
   * @param spec - 订阅。
   * @param options - 默认投递目标与工作区；spec 里已给目标时以 spec 为准。
   * @returns 句柄；持久化结果走 `ready`。
   */
  subscribe(
    spec: EventWatchSpec,
    options?: { readonly agentSessionIds?: readonly string[]; readonly workspace?: string },
  ): EventWatchHandle;
  /** 全部事件订阅。 */
  list(): readonly EventWatchInfo[];
}

/** 事件源注册面。 */
export interface InvestEventSourcesSeam {
  /** 注册一个源；同 id 重复注册抛错。 */
  register(source: EventSource): () => void;
  /** 当前源清单。 */
  list(): readonly EventSourceInfo[];
}

/** 宿主侧消费者拿到的 ctx 切面。 */
export interface InvestEventHostCtx {
  readonly investEventWatch: InvestEventWatchSeam;
  readonly investEventSources: InvestEventSourcesSeam;
}

interface ScheduleLogger {
  warn(message: string): void;
  info(message: string): void;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 结构探测宿主 logger;没有就退回 console。 */
function loggerOf(ctx: HostCtx): ScheduleLogger {
  let named: { warn?(message: string): void; info?(message: string): void } | undefined;
  if (typeof ctx.logger === 'function') {
    try {
      named = (ctx.logger as (context?: string) => { warn?(message: string): void; info?(message: string): void })(name);
    } catch {
      named = undefined;
    }
  } else if (typeof ctx.logger === 'object' && ctx.logger !== null) {
    named = ctx.logger as { warn?(message: string): void; info?(message: string): void };
  }
  return {
    warn: (message) => {
      if (typeof named?.warn === 'function') named.warn(message);
      else console.warn(`[${name}] ${message}`);
    },
    info: (message: string) => {
      if (typeof named?.info === 'function') named.info(message);
      else console.info(`[${name}] ${message}`);
    },
  };
}

/** `storageDomain` 的最小面。 */
interface StorageDomainFace {
  open(spec: typeof scheduleDomain): Promise<unknown>;
}

function storageFaceOf(value: unknown): StorageDomainFace | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const open: unknown = (value as { open?: unknown }).open;
  return typeof open === 'function' ? value as StorageDomainFace : undefined;
}

/** 再证一次 `open()` 的返回值。 */
function domainOf(value: unknown): Domain<ScheduleDomain> | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const candidate = value as { table?: unknown; close?: unknown };
  if (typeof candidate.table !== 'function' || typeof candidate.close !== 'function') return undefined;
  return value as Domain<ScheduleDomain>;
}

/** 宿主的 webServer 面。 */
interface WebServerLike {
  register(route: {
    kind: 'prefix';
    path: string;
    handler: (req: ScheduleRouteRequest, res: ScheduleRouteResponse) => Promise<boolean>;
    auth?: 'anonymous' | 'required' | 'deny';
  }): (() => void) | void;
}

/** 工作区注册表里本插件用到的只读面。 */
interface WorkspaceRegistryLike {
  list?(): readonly { readonly id?: string; readonly path?: string }[];
}

/**
 * 插件入口。
 * @param ctx - 宿主上下文。
 */
export function apply(ctx: HostCtx): void {
  const log = loggerOf(ctx);
  let service: ScheduleService | undefined;
  let eventRuntime: EventWatchRuntime | undefined;
  let priceAlerts: PriceAlertService | undefined;
  let opening = false;
  let disposed = false;
  let actionsRegistry: ActionRegistry | undefined;
  let coreScheduler: InvestScheduleService | undefined;
  let reads: InvestReadsService | undefined;
  let llm: EventLlmLike | undefined;
  let agentsService: unknown;
  let sessionsService: unknown;
  let persistenceService: unknown;
  /** 直接投递面：agents / sessions 晚到时按调用时点现取。 */
  const deliveryDeps: SessionDeliveryDeps = {
    agents: () => agentsService,
    sessions: () => sessionsService,
    archived: () => archivedSessionIdsOf(ctx.get?.('workspaceRegistry')),
  };
  let investMarketWatch: InvestMarketWatch | undefined;
  let investAlertStream: InvestAlertStream | undefined;
  let investOutbox: InvestOutboxService | undefined;
  let disposeActions: (() => void) | undefined;
  const pendingHandlers = new Map<string, { readonly handler: ScheduleHandler; readonly title?: string }>();
  const changeListeners = new Set<() => void>();
  /** 事件源注册表先于服务存在；服务打开时把内置源与已注册源交给运行时。 */
  const sourceRegistry = new Map<string, { readonly source: EventSource; runtimeDispose?: () => void }>();

  const warn = (message: string): void => log.warn(message);

  /** 校验事件提醒的 payload（动作、路由、编辑器共用同一份 schema）。 */
  const validateTask = (input: { readonly handler: string; readonly payload: Readonly<Record<string, unknown>> }): string | undefined => {
    if (input.handler !== 'event-alert') return undefined;
    const parsed = eventAlertPayloadSchema.safeParse(input.payload);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue === undefined ? 'payload' : `payload.${issue.path.map((part) => String(part)).join('.')}`;
      return `${field}: ${issue?.message ?? '参数不合法'}`;
    }
    return undefined;
  };

  /*
   * 所有变更汇成一次通知：宿主 `domain/changed`、声明增删、以及经 seam 写入后的
   * 主动通知都可能在同一拍到达；合并后 SSE 只写一条，消费方重读一次。
   */
  let changeScheduled = false;
  const notifyChange = (): void => {
    if (changeScheduled) return;
    changeScheduled = true;
    queueMicrotask(() => {
      changeScheduled = false;
      for (const listener of [...changeListeners]) {
        try {
          listener();
        } catch (error) {
          warn(`变更订阅者抛错,已隔离: ${describeError(error)}`);
        }
      }
    });
  };

  /** 工作区探测:没有 registry 的部署 fail open。 */
  const workspaceAvailable = (workspace: string): boolean | undefined => {
    const registry = ctx.get?.('workspaceRegistry') as WorkspaceRegistryLike | undefined;
    if (registry === undefined || typeof registry.list !== 'function') return undefined;
    try {
      const list = registry.list();
      if (!Array.isArray(list)) return undefined;
      return list.some((entry) => entry.path === workspace || entry.id === workspace);
    } catch {
      return undefined;
    }
  };

  /** 注册 `me.schedule.event-alert.*` / `me.schedule.price-alert.*`;服务晚到时由 openService 再调。 */
  const registerActions = (): void => {
    const registry = actionsRegistry;
    const live = service;
    const alerts = priceAlerts;
    if (registry === undefined || live === undefined || alerts === undefined || disposeActions !== undefined) return;
    try {
      const disposeSchedule = registerScheduleActions(registry, live);
      const disposeAlerts = registerPriceAlertActions(registry, alerts);
      disposeActions = () => { disposeSchedule(); disposeAlerts(); };
      log.info('已注册 me.schedule.event-alert.* 与 me.schedule.price-alert.* 宿主动作');
    } catch (error) {
      warn(`me.schedule 动作注册失败(可能已被注册): ${describeError(error)}`);
    }
  };

  /** 打开 domain 并启动服务;重复调用共享同一次打开。 */
  const openService = async (): Promise<void> => {
    if (service !== undefined || opening || disposed) return;
    const face = storageFaceOf(ctx.get?.('storageDomain'));
    if (face === undefined) {
      warn('storageDomain 未就绪,自动化任务暂不可用(界面会显示存储未就绪)。');
      return;
    }
    opening = true;
    try {
      const opened = domainOf(await face.open(scheduleDomain));
      if (opened === undefined) {
        warn('storageDomain.open 返回的形状不符,自动化任务暂不可用。');
        return;
      }
      if (disposed) {
        await opened.close();
        return;
      }
      const created = new ScheduleService({
        domain: opened,
        isWorkspaceAvailable: workspaceAvailable,
        warn,
        validateTask,
      });
      for (const [id, pending] of pendingHandlers) created.registerHandler(id, pending.handler, pending.title);
      pendingHandlers.clear();
      // `sourceRegistry` 只装下游注册的源；内置三个由运行时自己注册。
      const runtime = new EventWatchRuntime({
        service: created,
        reads: () => reads,
        llm: () => llm,
        delivery: deliveryDeps,
        outbox: () => investOutbox,
        warn,
        // 先不传源：下面的 register 会返回撤销器，预注册的源在服务打开后仍可撤销。
      });
      for (const record of sourceRegistry.values()) {
        try {
          record.runtimeDispose = runtime.register(record.source);
        } catch (error) {
          warn(`事件源 ${record.source.id} 注册失败: ${describeError(error)}`);
        }
      }
      sourceRegistry.clear();
      eventRuntime = runtime;
      /*
       * e2e 的确定性假源：只有 `DSH_E2E_EVENT_SOURCE=1` 的隔离 DSH 才注册。
       * 生产环境这个分支永不进入；e2e 需要一条不依赖公网、必中的事件源。
       */
      if (process.env.DSH_E2E_EVENT_SOURCE === '1') {
        runtime.register({
          id: 'e2e:fake',
          title: { zh: 'e2e 假源', en: 'e2e fake source' },
          async search({ spec }) {
            const at = new Date(Date.now() - 1_000).toISOString();
            return [{
              id: `fake-${spec.title}`,
              at,
              title: spec.query === '' ? spec.title : spec.query,
              summary: 'e2e fake hit',
            }];
          },
        });
      }
      created.registerHandler('event-alert', (input) => runtime.run(input), 'Event alert');
      const alerts = new PriceAlertService({
        domain: opened,
        marketWatch: process.env.DSH_E2E_PRICE_ALERT === '1'
          ? () => createE2eMarketWatch()
          : () => investMarketWatch,
        delivery: deliveryDeps,
        alertStream: () => investAlertStream,
        outbox: () => investOutbox,
        warn,
        isWorkspaceAvailable: workspaceAvailable,
      });
      priceAlerts = alerts;
      service = created;
      if (coreScheduler !== undefined) created.attachScheduler(coreScheduler);
      created.start();
      alerts.start();
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => () => {
          disposed = true;
          alerts.dispose();
          void created.dispose().finally(() => opened.close().catch((error: unknown) => {
            warn(`关闭自动化任务 domain 失败: ${describeError(error)}`);
          }));
        }, 'dsh-invest-schedule: runtime');
      }
      if (actionsRegistry !== undefined) registerActions();
      log.info(`自动化任务存储已打开(${SCHEDULE_DOMAIN_NAME})`);
    } catch (error) {
      const code = typeof error === 'object' && error !== null
        ? (error as { code?: unknown }).code
        : undefined;
      warn(typeof code === 'string'
        ? `打开自动化任务 domain 失败(${code}): ${describeError(error)}`
        : `打开自动化任务 domain 失败: ${describeError(error)}`);
      service = undefined;
    } finally {
      opening = false;
    }
  };

  // 服务面:处理器可以先注册,存储打开后再交给服务。
  try {
    ctx.provide?.('investScheduleTasks', {
      get ready() { return service !== undefined; },
      registerHandler(id: string, handler: ScheduleHandler, options?: { readonly title?: string }) {
        if (service !== undefined) return service.registerHandler(id, handler, options?.title);
        pendingHandlers.set(id, options?.title === undefined ? { handler } : { handler, title: options.title });
        return () => { pendingHandlers.delete(id); };
      },
      handlers: () => service?.handlersList() ?? BUILTIN_HANDLERS,
      list: (query) => service?.list(query) ?? [],
      view: (id) => service?.view(id),
      create: async (input: CreateScheduleInput) => {
        if (service === undefined) {
          return { ok: false as const, code: 'storage-unavailable' as const, message: 'schedule storage is not ready' };
        }
        const result = await service.create(input);
        if (result.ok) notifyChange();
        return result;
      },
      update: async (id: string, patch: UpdateSchedulePatch, expected?: string) => {
        if (service === undefined) {
          return { ok: false as const, code: 'storage-unavailable' as const, message: 'schedule storage is not ready' };
        }
        const result = await service.update(id, patch, expected);
        if (result.ok) notifyChange();
        return result;
      },
      runNow: async (id: string) => {
        if (service === undefined) {
          return { ok: false as const, code: 'storage-unavailable' as const, message: 'schedule storage is not ready' };
        }
        const result = await service.runNow(id);
        if (result.ok) notifyChange();
        return result;
      },
      pause: async (id: string, expected?: string) => {
        if (service === undefined) {
          return { ok: false as const, code: 'storage-unavailable' as const, message: 'schedule storage is not ready' };
        }
        const result = await service.pause(id, expected);
        if (result.ok) notifyChange();
        return result;
      },
      resume: async (id: string, expected?: string) => {
        if (service === undefined) {
          return { ok: false as const, code: 'storage-unavailable' as const, message: 'schedule storage is not ready' };
        }
        const result = await service.resume(id, expected);
        if (result.ok) notifyChange();
        return result;
      },
      remove: async (id: string) => {
        if (service === undefined) {
          return { ok: false as const, code: 'storage-unavailable' as const, message: 'schedule storage is not ready' };
        }
        const result = await service.remove(id);
        if (result.ok) notifyChange();
        return result;
      },
      runs: (id: string, limit?: number) => service?.runsOf(id, limit),
      subscribe(listener: () => void) {
        changeListeners.add(listener);
        return () => { changeListeners.delete(listener); };
      },
    } satisfies InvestScheduleTasksSeam);
  } catch (error) {
    warn(`investScheduleTasks 未提供(可能已被提供): ${describeError(error)}`);
  }

  // 事件源注册面：先于存储存在，服务打开后再交给运行时。
  try {
    ctx.provide?.('investEventSources', {
      register(source: EventSource) {
        const id = source.id.trim();
        if (id === '') throw new Error('event source id must not be empty');
        if (eventRuntime !== undefined) return eventRuntime.register(source);
        if (sourceRegistry.has(id)) throw new Error(`event source ${id} is already registered`);
        const record: { readonly source: EventSource; runtimeDispose?: () => void } = { source };
        sourceRegistry.set(id, record);
        return () => {
          sourceRegistry.delete(id);
          record.runtimeDispose?.();
          record.runtimeDispose = undefined;
        };
      },
      list(): readonly EventSourceInfo[] {
        return eventRuntime?.sourceInfos() ?? [...sourceRegistry.values()].map((record) => sourceInfo(record.source));
      },
    } satisfies InvestEventSourcesSeam);
  } catch (error) {
    warn(`investEventSources 未提供(可能已被提供): ${describeError(error)}`);
  }

  // 事件订阅面：接口现在就在，存储没打开时明确报 storage-unavailable。
  try {
    ctx.provide?.('investEventWatch', {
      subscribe(spec: EventWatchSpec, options?: { readonly agentSessionIds?: readonly string[]; readonly workspace?: string }): EventWatchHandle {
        if (eventRuntime === undefined) {
          throw new EventWatchError('storage-unavailable', '事件提醒存储尚未就绪');
        }
        const handle = eventRuntime.subscribe(spec, options);
        void handle.ready.then(() => { notifyChange(); }, () => { /* 创建失败由调用方读 ready */ });
        return handle;
      },
      list(): readonly EventWatchInfo[] {
        return eventRuntime?.list() ?? [];
      },
    } satisfies InvestEventWatchSeam);
  } catch (error) {
    warn(`investEventWatch 未提供(可能已被提供): ${describeError(error)}`);
  }
  if (typeof ctx.inject !== 'function') {
    warn('ctx.inject 不可用:自动化任务的存储、路由与动作都未注册。');
    return;
  }

  ctx.inject(['investSchedule'], (injected) => {
    coreScheduler = injected.get('investSchedule') as InvestScheduleService | undefined;
    if (service !== undefined && coreScheduler !== undefined) service.attachScheduler(coreScheduler);
    /*
     * 内置声明的 nextAt/lastRun 由各自的 owner 现算，没有变更事件。宿主每分钟比
     * 一次投影，变了才叫醒 SSE 订阅者 —— 节拍留在后端，浏览器不轮询。
     */
    const digest = (): string => JSON.stringify(coreScheduler?.list() ?? []);
    let declaredDigest = digest();
    const stopDeclared = coreScheduler?.subscribe(() => {
      declaredDigest = digest();
      notifyChange();
    });
    const timer = setInterval(() => {
      if (disposed) return;
      const next = digest();
      if (next === declaredDigest) return;
      declaredDigest = next;
      notifyChange();
    }, 60_000);
    (timer as { unref?: () => void }).unref?.();
    return () => {
      stopDeclared?.();
      clearInterval(timer);
      coreScheduler = undefined;
      service?.attachScheduler(undefined);
    };
  });

  ctx.inject(['storageDomain'], (injected) => {
    if (storageFaceOf(injected.get('storageDomain')) === undefined) {
      warn('storageDomain 形状不符,自动化任务暂不可用。');
      return;
    }
    void openService();
    return () => {
      disposed = true;
    };
  });

  // 取数面：核心新提供的只读数据集/详情。晚到也没关系，运行时每次取数现取。
  ctx.inject(['investReads'], (injected) => {
    reads = injected.get('investReads') as InvestReadsService | undefined;
    return () => { reads = undefined; };
  });

  // 行情订阅面：价格预警的 bar 来源。晚到也没关系，到达后重新 arm。
  ctx.inject(['investMarketWatch'], (injected) => {
    investMarketWatch = injected.get('investMarketWatch') as InvestMarketWatch | undefined;
    priceAlerts?.rearmAll();
    return () => { investMarketWatch = undefined; };
  });

  // 预警事件流：mux `alerts` kind 的上游。缺席时界面只有首读。
  ctx.inject(['investAlertStream'], (injected) => {
    investAlertStream = injected.get('investAlertStream') as InvestAlertStream | undefined;
    return () => { investAlertStream = undefined; };
  });

  // 消息中心：命中落库后写一条给用户看的消息。缺席时只落各自的命中表。
  ctx.inject(['investOutbox'], (injected) => {
    investOutbox = injected.get('investOutbox') as InvestOutboxService | undefined;
    return () => { investOutbox = undefined; };
  });

  // 判定面：宿主 LLM。缺席时事件照常入库，只是判定记 unknown。
  ctx.inject(['llm'], (injected) => {
    llm = injected.get('llm') as EventLlmLike | undefined;
    return () => { llm = undefined; };
  });

  // 直接投递面：`ctx.agents` 与 `ctx.sessions`。缺席时命中只落库，不假装投递成功。
  ctx.inject(['agents'], (injected) => {
    agentsService = injected.get('agents');
    return () => { agentsService = undefined; };
  });

  ctx.inject(['sessions'], (injected) => {
    sessionsService = injected.get('sessions');
    return () => { sessionsService = undefined; };
  });

  // 会话清单的只读元数据；缺席时清单只列在线会话。
  ctx.inject(['sessionPersistence'], (injected) => {
    persistenceService = injected.get('sessionPersistence');
    return () => { persistenceService = undefined; };
  });

  // 宿主 domain 变更:重算 timer,并把变更推给 SSE 订阅者。
  try {
    ctx.on?.('domain/changed', (payload) => {
      const change = typeof payload === 'object' && payload !== null
        ? payload as { domain?: unknown }
        : undefined;
      if (change?.domain !== SCHEDULE_DOMAIN_NAME) return;
      service?.requestDrive();
      notifyChange();
    });
  } catch (error) {
    warn(`domain/changed 订阅失败(界面不会实时刷新): ${describeError(error)}`);
  }

  ctx.inject(['webServer'], (injected) => {
    const webServer = injected.get('webServer') as WebServerLike | undefined;
    if (webServer === undefined || typeof webServer.register !== 'function') {
      warn('webServer 未就绪,自动化任务页面只能读不到数据。');
      return;
    }
    try {
      const dispose = webServer.register({
        kind: 'prefix',
        path: SCHEDULE_ROUTE_PREFIX,
        auth: 'required',
        handler: async (req, res) => {
          const handled = await handleScheduleRoute(req, res, {
            service: () => service,
            declared: () => coreScheduler?.list() ?? [],
            declaredDetail: (id) => coreScheduler?.detail(id),
            hits: (id, limit) => service?.hitsOf(id, limit) ?? [],
            priceAlerts: () => priceAlerts,
            agentSessions: () => listAgentSessions({
              agents: () => agentsService,
              persistence: () => persistenceService,
              archived: () => archivedSessionIdsOf(ctx.get?.('workspaceRegistry')),
            }),
            sources: () => eventRuntime?.sourceInfos() ?? [],
            subscribeChanged: (listener) => {
              changeListeners.add(listener);
              return () => { changeListeners.delete(listener); };
            },
            warn,
          });
          if (!handled) writeScheduleNotFound(req, res);
          return handled;
        },
      });
      log.info(`已注册 ${SCHEDULE_ROUTE_PREFIX}/*`);
      return typeof dispose === 'function' ? dispose : undefined;
    } catch (error) {
      warn(`自动化任务路由未注册(可能已被注册): ${describeError(error)}`);
      return;
    }
  });

  ctx.inject(['investActions'], (injected) => {
    const registry = injected.get('investActions') as ActionRegistry | undefined;
    if (registry === undefined || typeof registry.register !== 'function') {
      warn('investActions 未就绪,me.schedule 动作未注册(界面不受影响)。');
      return;
    }
    actionsRegistry = registry;
    registerActions();
    return () => {
      disposeActions?.();
      disposeActions = undefined;
      actionsRegistry = undefined;
    };
  });
}

export type { ScheduleHandler, ScheduleHandlerInput } from './host/service.ts';
export type {
  BilingualText,
  DeclaredScheduleChild,
  DeclaredScheduleDetail,
  DeclaredScheduleRun,
  DeclaredScheduleStatus,
  DeclaredScheduleSummary,
} from './shared/declared.ts';
export type {
  CreateScheduleInput,
  ScheduleFilter,
  ScheduleLastResult,
  ScheduleRuleInput,
  ScheduleRun,
  ScheduleRunTrigger,
  ScheduleStatus,
  ScheduleTask,
  ScheduleTaskView,
  ScheduleTiming,
  UpdateSchedulePatch,
} from './shared/schedule.ts';
export type {
  EventAlertPayload,
  EventCandidate,
  EventHit,
  EventSourceInfo,
  EventVerdict,
  EventWatchHandle,
  EventWatchInfo,
  EventWatchSpec,
  EventWatchState,
} from './shared/event-alert.ts';
export type { EventSource, EventSourceSearchInput } from './host/event/sources.ts';
export type { EventLlmLike } from './host/event/runtime.ts';
export type { AgentSessionInfo, AgentSessionRoster } from './shared/session-targets.ts';
export type { DeliveryTargetResult } from './shared/delivery.ts';
