// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 目录采集协调器：due 队列 + demand + warm + 租约 + 退避。
 *
 * 一个 setTimeout 睡到最近的下一次到期（或 warm 允许时刻）；没有 per-source 定时器，
 * 也没有 1 秒轮询。写入按 slot 串行，读的并发只约束上游。
 *
 * @module dsh-invest/host/catalog/coordinator
 */

import type {
  CatalogField,
  CatalogRefreshAccepted,
  CatalogRow,
  CatalogSnapshot,
} from '../../shared/invest/catalog.ts';
import { isCatalogBlockingError } from '../../shared/invest/catalog.ts';
import type { FetchJson } from '../feed/index.ts';
import { createWebSocketOpener } from '../feed/ws.ts';
import type { CatalogArbiter } from './arbiter.ts';
import { retryDelayMs } from './backoff.ts';
import { nextRefreshAt } from './clock.ts';
import type { CatalogEventHub } from './events.ts';
import { prepareCatalog, type CatalogContribution } from './merge.ts';
import type { CatalogSourceRegistry } from './sources.ts';
import type { CatalogStore } from './store.ts';
import type { CatalogSource } from '../../shared/invest/catalog.ts';

/** 构造参数。 */
export interface CatalogCoordinatorOptions {
  readonly store: CatalogStore;
  readonly registry: CatalogSourceRegistry;
  readonly arbiter: CatalogArbiter;
  readonly events: CatalogEventHub;
  readonly fetchJsonFor: (hints: { readonly workspace?: string }) => Promise<FetchJson>;
  readonly now?: () => number;
  readonly warn?: (message: string) => void;
  readonly concurrency?: number;
  readonly budgetPerTick?: number;
  readonly sourceTimeoutMs?: number;
  /** 首装/首次发现的 slot 两次启动之间的间隔。 */
  readonly warmSpacingMs?: number;
  /** 同一分组两次上游读之间的最小间隔。 */
  readonly groupSpacingMs?: number;
}

/** 协调器状态。 */
export interface CatalogCoordinatorStatus {
  readonly running: boolean;
  readonly pending: number;
  readonly active: number;
  readonly queued?: number;
  readonly inflight?: number;
  readonly nextDueAt?: number;
  readonly lastTickMs?: number;
  readonly lastError?: string;
}

/** 协调器面。 */
export interface CatalogCoordinator {
  start(): void;
  stop(): Promise<void>;
  /** 首装/首次发现的 slot 排进低优先级车道；已经调用过的不重复。 */
  warm(slots: readonly string[]): void;
  refresh(slots: readonly string[], options?: { force?: boolean; workspace?: string }): CatalogRefreshAccepted;
  ensureFresh(slot: string, options: { maxAgeMs: number; workspace?: string; signal?: AbortSignal }): Promise<CatalogSnapshot>;
  status(): CatalogCoordinatorStatus;
}

const LEASE_MS = 5 * 60_000;
const DEFAULT_TIMEOUT = 120_000;
/** 来源不在本部署里时的重排间隔（provider 被卸掉，或长尾还没被发现）。 */
const UNREGISTERED_RETRY_MS = 5 * 60_000;
/** 租约被别的进程占着时的重试间隔。 */
const CLAIM_RETRY_MS = 60_000;
/** 一批提交只发一个 revision。 */
const REVISION_DEBOUNCE_MS = 1_000;
const DEFAULT_WARM_SPACING_MS = 5_000;
const DEFAULT_GROUP_SPACING_MS = 2_000;
/** 没有任何排期时的最长睡眠；新 demand 会立刻唤醒。 */
const IDLE_MS = 6 * 60 * 60_000;
/** 维护（gc / 冷库归档）的间隔与首跑延迟。 */
const MAINTENANCE_MS = 60 * 60_000;
const MAINTENANCE_FIRST_MS = 5 * 60_000;

type Lane = 'demand' | 'due' | 'warm';

interface Job {
  readonly slot: string;
  readonly workspace?: string;
  readonly force: boolean;
  readonly lane: Lane;
}

/**
 * 造一个协调器。
 * @param options - Store/registry/arbiter/events/出站面。
 * @returns 协调器。
 */
export function createCatalogCoordinator(options: CatalogCoordinatorOptions): CatalogCoordinator {
  const now = options.now ?? (() => Date.now());
  const warn = options.warn ?? (() => { /* 静默 */ });
  const concurrency = Math.max(1, options.concurrency ?? 4);
  const budget = Math.max(1, options.budgetPerTick ?? 8);
  const warmSpacingMs = Math.max(0, options.warmSpacingMs ?? DEFAULT_WARM_SPACING_MS);
  const groupSpacingMs = Math.max(0, options.groupSpacingMs ?? DEFAULT_GROUP_SPACING_MS);
  const timeoutMs = Math.max(1_000, options.sourceTimeoutMs ?? DEFAULT_TIMEOUT);
  const owner = `catalog-${process.pid}-${Math.random().toString(36).slice(2)}`;
  const demand = new Map<string, { workspace?: string; force: boolean }>();
  /** 最近一次 demand 的工作区；定时到期时沿用，避免后台刷新丢代理/凭据。 */
  const lastWorkspace = new Map<string, string>();
  /** 正在读的 slot；due 选择与 demand 入队都要避开。 */
  const refreshing = new Set<string>();
  const running = new Set<Promise<unknown>>();
  const controllers = new Set<AbortController>();
  const queue: Job[] = [];
  const warm: string[] = [];
  const warmSet = new Set<string>();
  const groupBusy = new Set<string>();
  /** 每条车道各自的上限：demand / due 各 2，warm 独占。 */
  const laneActive: Record<Lane, number> = { demand: 0, due: 0, warm: 0 };
  const groupLastAt = new Map<string, number>();
  const waiters = new Map<string, Set<(snapshot: CatalogSnapshot | undefined) => void>>();
  const ensureInflight = new Map<string, Promise<CatalogSnapshot>>();
  /** 提交串行：同一时刻只有一个 slot 在搬 generation。 */
  let commitChain: Promise<unknown> = Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let revisionTimer: ReturnType<typeof setTimeout> | undefined;
  let maintenanceTimer: ReturnType<typeof setTimeout> | undefined;
  let started = false;
  let stopped = false;
  let active = 0;
  let warmNextAt = 0;
  let lastTickMs = 0;
  let lastError: string | undefined;

  const publish = (event: Parameters<CatalogEventHub['publish']>[0]): void => options.events.publish(event);

  const groupOf = (slot: string): string => {
    const decl = options.registry.slot(slot);
    if (decl === undefined) return `slot:${slot}`;
    return decl.group ?? `venue:${decl.venue}`;
  };

  const clockInputOf = (slot: string, streak: number | undefined, from: number) => {
    const decl = options.registry.slot(slot);
    if (decl === undefined) return undefined;
    return {
      slotId: slot,
      cadence: decl.cadence,
      from,
      ...(streak === undefined ? {} : { unchangedStreak: streak }),
      ...(decl.minRefreshIntervalMs === undefined ? {} : { minRefreshIntervalMs: decl.minRefreshIntervalMs }),
      ...(decl.maxRefreshGapMs === undefined ? {} : { maxRefreshGapMs: decl.maxRefreshGapMs }),
    };
  };

  const nextAt = (slot: string, from: number, streak?: number): number | undefined => {
    const input = clockInputOf(slot, streak, from);
    return input === undefined ? undefined : nextRefreshAt(input);
  };

  /**
   * 落一次失败。
   *
   * 配置/权限类错误不排下一次：直接标 blocked、清掉 next_refresh_at，等用户改配置、
   * 换 token 或手动刷新。其它错误按类别退避。
   * @returns 下一次时刻；暂停自动刷新时为 null。
   */
  const recordFailure = (slot: string, code: string, message: string): number | null => {
    const failures = (options.store.slot(slot)?.failures ?? 0) + 1;
    const blocked = isCatalogBlockingError(code);
    const retryAt = blocked ? null : now() + retryDelayMs({ failures, code });
    const decl = options.registry.slot(slot);
    options.store.schedule(slot, {
      state: 'failed',
      nextRefreshAt: retryAt,
      error: { code, message, at: now() },
      failures,
      blocked,
    }, decl === undefined ? undefined : { venue: decl.venue, market: decl.market });
    return retryAt;
  };

  const waitFor = (
    slot: string,
  ): { readonly promise: Promise<CatalogSnapshot | undefined>; readonly cancel: () => void } => {
    let cancel = (): void => { /* 已结算 */ };
    const promise = new Promise<CatalogSnapshot | undefined>((resolve) => {
      const set = waiters.get(slot) ?? new Set();
      set.add(resolve);
      waiters.set(slot, set);
      cancel = () => {
        set.delete(resolve);
        if (set.size === 0) waiters.delete(slot);
      };
    });
    return { promise, cancel };
  };

  const settle = (slot: string, snapshot: CatalogSnapshot | undefined): void => {
    const set = waiters.get(slot);
    if (set === undefined) return;
    waiters.delete(slot);
    for (const resolve of set) resolve(snapshot);
  };

  const requestRevision = (): void => {
    if (revisionTimer !== undefined || stopped) return;
    revisionTimer = setTimeout(() => {
      revisionTimer = undefined;
      if (stopped) return;
      try {
        publish({ type: 'revision', revision: options.store.revision() });
      } catch {
        // 库已关闭：事件没有读者，丢掉即可。
      }
    }, REVISION_DEBOUNCE_MS);
    revisionTimer.unref?.();
  };

  const serialCommit = <T>(work: () => Promise<T>): Promise<T> => {
    const next = commitChain.then(work, work);
    commitChain = next.then(() => undefined, () => undefined);
    return next;
  };

  const readOne = async (source: CatalogSource, slot: string, workspace?: string): Promise<CatalogContribution> => {
    const decl = options.registry.slot(slot);
    if (decl === undefined) throw new Error(`没有 slot ${slot}`);
    const port = {
      fetchJson: await options.fetchJsonFor(workspace === undefined ? {} : { workspace }),
      openWebSocket: createWebSocketOpener(),
    };
    /*
     * 超时按 slot 声明取值:全量目录一次要走几十上百页,用缺省的 2 分钟会在
     * 走完之前被 abort。其它源仍用协调器的缺省。
     */
    const controller = new AbortController();
    controllers.add(controller);
    const timer = setTimeout(() => controller.abort(), Math.max(1_000, decl.timeoutMs ?? timeoutMs));
    try {
      const feed = await source.read({ slot: decl, port, signal: controller.signal, now: now(), ...(workspace === undefined ? {} : { workspace }) });
      const rows = [];
      for await (const page of feed.rows) rows.push(...page);
      return { source: source.id, rows, asOf: feed.asOf };
    } finally {
      controllers.delete(controller);
      clearTimeout(timer);
    }
  };

  const refreshOne = async (job: Job): Promise<CatalogSnapshot | undefined> => {
    const slot = job.slot;
    const decl = options.registry.slot(slot);
    if (decl === undefined) {
      /*
       * 这个 slot 的来源不在本部署里（provider 被卸掉，或长尾还没被发现）。
       * 必须把它推后：留在 due 集合里的话，它每秒都排在最前面被重新选中，
       * 既不推进也不让后面的 slot 出头。
       */
      const state = options.store.slot(slot);
      if (state !== undefined) {
        try {
          options.store.schedule(slot, {
            nextRefreshAt: now() + UNREGISTERED_RETRY_MS,
            state: state.state,
          });
        } catch {
          // 排期写不进去也不影响本次读取；下一次到期会再试。
        }
      }
      settle(slot, undefined);
      return undefined;
    }
    const lease = options.store.claim(slot, owner, LEASE_MS, now());
    if (!lease) {
      /*
       * 另一个进程在跑。把 next_refresh_at 推到租约到期（不知道就一分钟），
       * 不能让它留在 due 队头每秒重试。
       */
      const retryAt = Math.max(now() + 1_000, options.store.leaseExpiry(slot) ?? now() + CLAIM_RETRY_MS);
      const owner = options.registry.slot(slot);
      try {
        options.store.schedule(
          slot,
          { nextRefreshAt: retryAt },
          owner === undefined ? undefined : { venue: owner.venue, market: owner.market },
        );
      } catch {
        // 写不进去就靠下一轮；至少本次先结算等待者。
      }
      settle(slot, options.store.snapshot(slot));
      return undefined;
    }
    /*
     * 长读取期间续租:租约只有 5 分钟,而一次全量目录可能跑十几分钟。commit 会
     * 校验「还是我的租约」,不续租就在最后一步 lease-lost,前面几分钟全白跑。
     */
    const renewal = setInterval(() => {
      try {
        options.store.claim(slot, owner, LEASE_MS, now());
      } catch {
        // 下一拍再试;真正丢了租约由 commit 报出来。
      }
    }, Math.max(10_000, Math.floor(LEASE_MS / 3)));
    renewal.unref?.();
    publish({ type: 'slot', slot, state: 'refreshing', progress: 0 });
    try {
      const current = options.store.slot(slot);
      /*
       * 只跳过「租到之后发现别人已经排好了下一次」这一种竞态。判据必须是
       * `nextRefreshAt` 还在未来，不能看 `asOf` 是否落在 retention 里：cadence
       * 比 retention 短时，slot 会一直到期、一直被跳过，却永远不会离开 due
       * 集合 —— 每秒重新选中的还是同一批队头，后面的 slot 全被饿死。
       */
      if (!job.force && current !== undefined && current.nextRefreshAt !== undefined && current.nextRefreshAt > now()) {
        const snapshot = options.store.snapshot(slot);
        settle(slot, snapshot);
        return snapshot;
      }
      const sources = await options.arbiter.order(decl, options.registry.sources(slot), decl.needs, now());
      const overlayIds = new Set<string>();
      if (decl.merge.mode === 'overlay') {
        for (const order of Object.values(decl.merge.fieldOrder)) {
          for (const source of order ?? []) overlayIds.add(source);
        }
      }
      const contributions: CatalogContribution[] = [];
      const attempted = new Set<string>();
      const overlayFields = new Map<string, CatalogField[]>();
      if (decl.merge.mode === 'overlay') {
        for (const [field, order] of Object.entries(decl.merge.fieldOrder)) {
          for (const source of order ?? []) {
            const list = overlayFields.get(source) ?? [];
            list.push(field as CatalogField);
            overlayFields.set(source, list);
          }
        }
      }
      const hasField = (row: CatalogRow, field: CatalogField): boolean => {
        if (field === 'mintick') return typeof row.mintick === 'number' && Number.isFinite(row.mintick);
        if (field === 'status') return row.status !== undefined && row.status !== 'unknown';
        if (field === 'event') return row.eventId !== undefined && row.eventId.trim() !== '';
        const value = row[field];
        return value !== undefined && value !== null && String(value).trim() !== '';
      };
      const needsOverlay = (source: string): boolean => {
        const primaryRows = contributions[0]?.rows;
        const fields = overlayFields.get(source);
        if (primaryRows === undefined || fields === undefined || fields.length === 0) return true;
        return primaryRows.some((row) => fields.some((field) => !hasField(row, field)));
      };
      let hasPrimary = false;
      let failures = 0;
      // 全部源都因配置/权限失败才暂停；只要有一个可重试的失败，就按退避再试。
      let blockingFailure: { code: string; message: string } | undefined;
      let transientFailure: { code: string; message: string } | undefined;
      for (const source of sources.slice(0, 3)) {
        if (attempted.has(source.id)) continue;
        if (hasPrimary && !overlayIds.has(source.id)) continue;
        attempted.add(source.id);
        if (hasPrimary && !needsOverlay(source.id)) continue;
        try {
          contributions.push(await readOne(source, slot, job.workspace));
          hasPrimary = true;
          options.store.record(slot, source.id, { at: now(), ms: 0, outcome: 'ok' });
          if (overlayIds.size === 0) break;
          if ([...overlayIds].every((id) => attempted.has(id))) break;
        } catch (error) {
          failures += 1;
          const code = source.classifyError?.(error) ?? 'upstream-error';
          const failure = { code, message: error instanceof Error ? error.message : String(error) };
          if (isCatalogBlockingError(code)) blockingFailure ??= failure;
          // 首个（仲裁排出的 primary）源的错误才说明目录为什么读不到；overlay 源
          // 是补字段的，它的「湖名录为空」不该盖掉上游的 403。
          else transientFailure ??= failure;
          options.store.record(slot, source.id, {
            at: now(), ms: 0, outcome: 'error', code,
          });
          /*
           * 缺 token / 无权限是配置状态，不是运行期异常；调度页会显示 paused。
           * `bad-args` 例外：它说明参数契约对不上，要留下日志给人排查。
           */
          if (!isCatalogBlockingError(code) || code === 'bad-args') {
            warn(`[catalog] ${slot} 读 ${source.id} 失败:${String(error)}`);
          }
        }
      }
      if (contributions.length === 0) {
        const failure = transientFailure ?? blockingFailure;
        const message = `${slot}: ${failure?.message ?? `所有源失败（${String(failures)} 个）`}`;
        lastError = message;
        const retryAt = recordFailure(slot, failure?.code ?? 'upstream-error', message);
        publish({
          type: 'slot', slot, state: 'failed', retryAt,
          error: { code: failure?.code ?? 'upstream-error', message, at: now() },
          ...(current?.stale === true ? { stale: true } : {}),
        });
        settle(slot, undefined);
        return undefined;
      }
      const prepared = prepareCatalog(decl, contributions);
      const primary = contributions[0]!;
      const before = options.store.slot(slot);
      const streak = before?.unchangedStreak ?? 0;
      const nextIfUnchanged = nextAt(slot, now(), streak + 1);
      /*
       * 交给 commit 的是「内容有变化」的保守时点：即使进程在提交与 schedule 之间
       * 退出，也只会提前复查，不会把新内容排到一个月以后。
       */
      const nextChanged = nextAt(slot, now(), 0);
      const result = await serialCommit(() => options.store.commit({
        slot: decl,
        owner,
        source: primary.source,
        contributors: prepared.contributors,
        asOf: primary.asOf,
        rows: prepared.rows,
        missing: prepared.missing,
        ...(nextChanged === undefined ? {} : { nextRefreshAt: nextChanged }),
      }));
      const next = result.unchanged ? nextIfUnchanged : nextChanged;
      options.store.schedule(slot, {
        state: prepared.missing.length > 0 ? 'degraded' : 'active',
        nextRefreshAt: next ?? null,
        hardDeadlineAt: next === undefined ? null : next + decl.retention.hardTtlMs,
        failures: 0,
        blocked: false,
      }, { venue: decl.venue, market: decl.market });
      const snapshot = options.store.snapshot(slot);
      publish({
        type: 'slot', slot, state: prepared.missing.length > 0 ? 'degraded' : 'active',
        generation: result.generation, asOf: primary.asOf, rows: result.rows,
      });
      if (!result.unchanged) requestRevision();
      settle(slot, snapshot);
      return snapshot;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      const retryAt = recordFailure(slot, 'upstream-error', lastError);
      publish({ type: 'slot', slot, state: 'failed', retryAt, error: { code: 'upstream-error', message: lastError, at: now() } });
      settle(slot, undefined);
      return undefined;
    } finally {
      clearInterval(renewal);
      try { options.store.release(slot, owner); } catch { /* 库已关闭 */ }
    }
  };

  const canStart = (job: Job): boolean => {
    if (job.lane === 'warm') {
      if (active > 0) return false;
    } else if (laneActive[job.lane] >= 2) {
      return false;
    }
    const group = groupOf(job.slot);
    if (groupBusy.has(group)) return false;
    const last = groupLastAt.get(group);
    // 手动/配置触发的刷新不等分组间隔；同组串行仍然保留。
    return job.force || last === undefined || now() - last >= groupSpacingMs;
  };

  const startJob = (job: Job): void => {
    const group = groupOf(job.slot);
    active += 1;
    laneActive[job.lane] += 1;
    refreshing.add(job.slot);
    groupBusy.add(group);
    let promise: Promise<unknown>;
    promise = refreshOne(job)
      .catch(() => { /* refreshOne 自己记失败 */ })
      .finally(() => {
        groupBusy.delete(group);
        groupLastAt.set(group, now());
        refreshing.delete(job.slot);
        laneActive[job.lane] -= 1;
        active -= 1;
        running.delete(promise);
        if (!stopped) {
          pump();
          schedule();
        }
      });
    running.add(promise);
  };

  /**
   * 把空闲通道填满。
   *
   * 一个慢 slot(全量目录要跑几十分钟)只占一条通道,不会有「整批等最慢那个」。
   * 同一分组同一时刻只跑一个；warm 只在完全空闲时跑，避免首装和到期刷新抢带宽。
   */
  const pump = (): void => {
    if (stopped) return;
    while (active < concurrency && queue.length > 0) {
      const index = queue.findIndex((job) => canStart(job));
      if (index < 0) return;
      const [job] = queue.splice(index, 1);
      if (job !== undefined) startJob(job);
    }
  };

  const enqueueWarm = (slot: string): void => {
    if (warmSet.has(slot)) return;
    warmSet.add(slot);
    warm.push(slot);
  };

  const run = (): void => {
    if (stopped) return;
    timer = undefined;
    const startedAt = now();
    if (queue.length === 0) {
      // demand 优先。
      for (const [slot, hint] of demand) {
        if (queue.length >= budget) break;
        if (!options.registry.slot(slot)) { demand.delete(slot); continue; }
        // 已经在读的 slot：这次 demand 由在途读取结算，不再排第二份。
        if (refreshing.has(slot)) { demand.delete(slot); continue; }
        demand.delete(slot);
        if (hint.workspace !== undefined) lastWorkspace.set(slot, hint.workspace);
        queue.push({
          slot,
          ...(hint.workspace === undefined ? {} : { workspace: hint.workspace }),
          force: hint.force,
          lane: 'demand',
        });
      }
      // 到期。
      if (queue.length < budget) {
        for (const state of options.store.due(now())) {
          if (queue.length >= budget) break;
          if (refreshing.has(state.id)) continue;
          if (queue.some((job) => job.slot === state.id)) continue;
          const workspace = lastWorkspace.get(state.id);
          queue.push({
            slot: state.id,
            ...(workspace === undefined ? {} : { workspace }),
            force: false,
            lane: 'due',
          });
        }
      }
      // 首装/首次发现：只在完全空闲时跑一个。
      if (queue.length === 0 && active === 0 && warm.length > 0 && now() >= warmNextAt) {
        const slot = warm.shift()!;
        warmSet.delete(slot);
        queue.push({ slot, force: false, lane: 'warm' });
        warmNextAt = now() + warmSpacingMs;
      }
    }
    pump();
    lastTickMs = now() - startedAt;
    schedule();
  };

  const schedule = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (stopped) return;
    let delay: number;
    if (demand.size > 0) {
      delay = 0;
    } else if (queue.length > 0) {
      // 有排队但没通道：完成回调会继续泵；只有被分组间隔挡住时才需要定时唤醒。
      if (active >= concurrency) return;
      delay = 250;
    } else {
      const dueAt = options.store.nextDueAt();
      const warmAt = warm.length > 0 ? warmNextAt : undefined;
      const candidates = [dueAt, warmAt].filter((at): at is number => at !== undefined);
      delay = candidates.length === 0 ? IDLE_MS : Math.max(0, Math.min(...candidates) - now());
      delay = Math.min(delay, IDLE_MS);
    }
    timer = setTimeout(() => { run(); }, delay);
    timer.unref?.();
  };

  const maintenance = (): void => {
    maintenanceTimer = undefined;
    if (stopped) return;
    try {
      options.store.gc(now());
    } catch (error) {
      warn(`[catalog] 维护失败:${String(error)}`);
    }
    maintenanceTimer = setTimeout(maintenance, MAINTENANCE_MS);
    maintenanceTimer.unref?.();
  };

  return {
    start() {
      if (started || stopped) return;
      started = true;
      for (const decl of options.registry.slots()) {
        if (decl.cadence.kind === 'demand') continue;
        const state = options.store.slot(decl.id);
        if (state === undefined) {
          enqueueWarm(decl.id);
          continue;
        }
        // 静态种子落过一次就不再排期（`nextRefreshAt` / `hardDeadlineAt` 一直是 null）。
        if (decl.cadence.kind === 'static') continue;
        // 配置/权限类错误：启动时不重排，等配置变化或手动刷新。
        if (state.blocked === true) continue;
        // 旧行没有排期：排一次，提交后由时钟接管。
        if (state.nextRefreshAt === undefined) demand.set(decl.id, { force: true });
      }
      maintenanceTimer = setTimeout(maintenance, MAINTENANCE_FIRST_MS);
      maintenanceTimer.unref?.();
      schedule();
    },
    async stop() {
      stopped = true;
      queue.length = 0;
      warm.length = 0;
      warmSet.clear();
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      if (revisionTimer !== undefined) clearTimeout(revisionTimer);
      revisionTimer = undefined;
      if (maintenanceTimer !== undefined) clearTimeout(maintenanceTimer);
      maintenanceTimer = undefined;
      for (const controller of controllers) controller.abort();
      for (const slot of [...waiters.keys()]) settle(slot, undefined);
      await Promise.all([...running].map((promise) => promise.catch(() => undefined)));
    },
    warm(slots) {
      for (const slot of slots) {
        if (options.registry.slot(slot) === undefined) continue;
        if (options.store.slot(slot) !== undefined) continue;
        enqueueWarm(slot);
      }
      if (started && !stopped && warm.length > 0) schedule();
    },
    refresh(slots, opts = {}) {
      const accepted: string[] = [];
      const skipped: { slot: string; reason: string }[] = [];
      for (const slot of new Set(slots)) {
        if (options.registry.slot(slot) === undefined) {
          skipped.push({ slot, reason: 'unknown-slot' });
          continue;
        }
        demand.set(slot, {
          force: opts.force !== false,
          ...(opts.workspace === undefined ? {} : { workspace: opts.workspace }),
        });
        if (opts.workspace !== undefined) lastWorkspace.set(slot, opts.workspace);
        accepted.push(slot);
      }
      if (accepted.length > 0 && started && !stopped) schedule();
      return { accepted, skipped };
    },
    async ensureFresh(slot, opts) {
      const current = options.store.snapshot(slot);
      if (current !== undefined && now() - current.asOf <= opts.maxAgeMs && current.stale !== true) return current;
      const pending = ensureInflight.get(slot);
      if (pending !== undefined) return pending;
      const promise = (async (): Promise<CatalogSnapshot> => {
        const waiter = waitFor(slot);
        demand.set(slot, {
          force: true,
          ...(opts.workspace === undefined ? {} : { workspace: opts.workspace }),
        });
        if (opts.workspace !== undefined) lastWorkspace.set(slot, opts.workspace);
        if (!stopped) schedule();
        const abort = (): void => settle(slot, undefined);
        if (opts.signal !== undefined) {
          if (opts.signal.aborted) abort();
          else opts.signal.addEventListener('abort', abort, { once: true });
        }
        const timeout = new Promise<undefined>((resolve) => {
          const timer = setTimeout(() => resolve(undefined), 120_000);
          timer.unref?.();
        });
        try {
          const snapshot = await Promise.race([waiter.promise, timeout]);
          if (snapshot === undefined) throw new Error(`catalog-stale: ${slot}`);
          return snapshot;
        } finally {
          waiter.cancel();
          opts.signal?.removeEventListener('abort', abort);
        }
      })().finally(() => { ensureInflight.delete(slot); });
      ensureInflight.set(slot, promise);
      return promise;
    },
    status() {
      const dueAt = options.store.nextDueAt();
      return {
        running: started && !stopped,
        pending: demand.size + queue.length + warm.length,
        active,
        queued: queue.length,
        inflight: refreshing.size,
        ...(dueAt === undefined ? {} : { nextDueAt: dueAt }),
        lastTickMs,
        ...(lastError === undefined ? {} : { lastError }),
      };
    },
  };
}
