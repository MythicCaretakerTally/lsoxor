/**
 * 价格预警运行时：长驻行情订阅、收盘穿线、命中落盘与直接投递。
 *
 * 与 `ScheduleService` 并列，不占用 tasks/runs：定义与 `enabled` 落 `alerts`，
 * 命中落 `price_hits`，`lastBarAt/lastClose/lastError/attempts/retryAt/transport`
 * 只在内存（变化时推到 mux）。`arm` 是事务性的：先读一根已收盘 bar 播种，
 * 没有就不订阅。
 *
 * @module dsh-invest-schedule/host/price-alerts/service
 */

import { randomUUID } from 'node:crypto';
import type { Domain, KvTable } from '@deepseek-ai/dsh-storage-domain';
import type { InvestAlertEventType, InvestAlertStream, InvestMarketWatch, InvestMarketWatchBar, InvestMarketWatchEvent, InvestMarketWatchSubject, InvestOutboxService } from 'dsh-invest';
import type { ScheduleDomain } from '../domain.ts';
import { deliverToAgentSessions, type SessionDeliveryDeps } from '../session-delivery.ts';
import { normalizeAgentSessionIds } from '../../shared/delivery.ts';
import type { ScheduleTimers } from '../service.ts';
import {
  priceAlertSpecSchema,
  priceHitSchema,
  priceTargetsOf,
  type CreatePriceAlertInput,
  type PriceAlertDetail,
  type PriceAlertFilter,
  type PriceAlertRecord,
  type PriceAlertRule,
  type PriceAlertSpec,
  type PriceAlertStatusView,
  type PriceAlertView,
  type PriceHit,
  type UpdatePriceAlertPatch,
} from '../../shared/price-alert.ts';

/** 单条预警的命中保留数。 */
export const PRICE_HIT_RETENTION = 200;

/** 失败退避的上限。 */
const MAX_RETRY_MS = 6 * 60 * 60_000;

/** 首次退避。 */
const RETRY_BASE_MS = 30_000;

/** 错误码。 */
export type PriceAlertErrorCode =
  | 'not-found'
  | 'invalid-input'
  | 'schedule_conflict'
  | 'storage-unavailable'
  | 'workspace-missing'
  | 'market-watch-unavailable';

/** 一次操作结果。 */
export type PriceAlertResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: PriceAlertErrorCode; readonly message: string };

/** 服务选项。 */
export interface PriceAlertServiceOptions {
  readonly domain: Domain<ScheduleDomain>;
  readonly marketWatch: () => InvestMarketWatch | undefined;
  /** 直接投递面；惰性服务，晚到时不用重建服务。 */
  readonly delivery: SessionDeliveryDeps;
  readonly now?: () => number;
  readonly timers?: ScheduleTimers;
  readonly randomId?: () => string;
  readonly warn?: (message: string) => void;
  readonly isWorkspaceAvailable?: (workspace: string) => boolean | undefined;
  /** 预警事件流；缺席时界面只有首读。 */
  readonly alertStream?: () => InvestAlertStream | undefined;
  /** 消息中心；缺席时命中只落 price_hits，界面靠轮询历史。 */
  readonly outbox?: () => InvestOutboxService | undefined;
}

/** 运行时状态。 */
interface Runtime {
  state: 'starting' | 'active' | 'error' | 'disabled';
  transport?: 'websocket' | 'polling' | 'connecting';
  lastBarAt?: string;
  lastClose?: number;
  lastError?: string;
  attempts: number;
  retryAt?: string;
  previousClose?: number;
  lastEvaluatedBarTime?: number;
  pending?: InvestMarketWatchBar;
  closeTimer?: unknown;
  retryTimer?: unknown;
  lastEvent?: PriceHit;
}

/** 一条订阅。 */
interface Live {
  readonly handle: { stop(): void; transport(): 'websocket' | 'polling' | 'connecting' };
  readonly controller: AbortController;
}

const defaultTimers: ScheduleTimers = {
  set: (run, delayMs) => {
    const handle = setTimeout(run, delayMs);
    (handle as { unref?: () => void }).unref?.();
    return handle;
  },
  clear: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

function isoOf(ms: number): string {
  return new Date(ms).toISOString();
}

function nextUpdatedAt(previous: string, at: number): string {
  const next = isoOf(at);
  return next > previous ? next : previous;
}

function timeframeMs(timeframe: string): number {
  const match = /^(\d+)([smhdwM])$/.exec(timeframe);
  if (match === null) return 60_000;
  const count = Number(match[1]);
  const unit = match[2]!;
  if (!Number.isSafeInteger(count) || count <= 0) return 60_000;
  if (unit === 'M') return count * 30 * 86_400_000;
  if (unit === 's') return count * 1_000;
  if (unit === 'm') return count * 60_000;
  if (unit === 'h') return count * 3_600_000;
  if (unit === 'd') return count * 86_400_000;
  return count * 604_800_000;
}

/** 只保留新字段的记录；旧记录的 delivery/sessionId 归一成 agentSessionIds。 */
function cleanRecordOf(record: PriceAlertRecord): PriceAlertRecord {
  const { delivery: _delivery, sessionId: _sessionId, ...rest } = record;
  return { ...rest, agentSessionIds: priceTargetsOf(record) };
}

function specOf(record: PriceAlertRecord): PriceAlertSpec {
  return {
    title: record.title,
    rule: record.rule,
    agentSessionIds: priceTargetsOf(record),
    ...(record.workspace === undefined ? {} : { workspace: record.workspace }),
    ...(record.locale === undefined ? {} : { locale: record.locale }),
  };
}

function subjectOf(rule: PriceAlertRule): InvestMarketWatchSubject {
  return {
    venue: rule.venue,
    ...(rule.marketType === undefined ? {} : { market: rule.marketType }),
    ticker: rule.ticker,
    timeframe: rule.timeframe,
  };
}

/** 出错时的标的身份：`binance/linear-usdt NVDAUSDT (1h)`。 */
function identityOf(rule: PriceAlertRule): string {
  return `${rule.venue}${rule.marketType === undefined ? '' : `/${rule.marketType}`} ${rule.ticker} (${rule.timeframe})`;
}

function promptOf(record: PriceAlertRecord, bar: InvestMarketWatchBar): string {
  const direction = record.rule.direction === 'above' ? '上破' : '下破';
  return [
    `[价格预警] ${record.title}`,
    `${record.rule.venue}:${record.rule.ticker} ${direction} ${record.rule.level}`,
    `收盘 ${bar.close} · ${isoOf(bar.time)} · ${record.rule.timeframe}`,
    `已收盘 ${record.rule.timeframe} K 线穿线`,
  ].join('\n');
}

function errorOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 价格预警服务。
 */
export class PriceAlertService {
  private readonly alerts: KvTable<string, PriceAlertRecord>;
  private readonly hits: KvTable<string, PriceHit>;
  private readonly now: () => number;
  private readonly timers: ScheduleTimers;
  private readonly randomId: () => string;
  private readonly warn: (message: string) => void;
  private readonly runtime = new Map<string, Runtime>();
  private readonly live = new Map<string, Live>();
  private readonly tokens = new Map<string, number>();
  private started = false;
  private disposed = false;

  constructor(private readonly options: PriceAlertServiceOptions) {
    this.alerts = options.domain.table('alerts');
    this.hits = options.domain.table('price_hits');
    this.now = options.now ?? (() => Date.now());
    this.timers = options.timers ?? defaultTimers;
    this.randomId = options.randomId ?? (() => randomUUID());
    this.warn = options.warn ?? (() => {});
  }

  /** 启动：加载定义并 arm enabled 的预警。 */
  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    for (const [id, record] of this.alerts.entries()) {
      this.runtime.set(id, { state: 'starting', attempts: 0 });
      if (record.enabled) void this.arm(id);
    }
  }

  /** 行情订阅面到达后重新 arm（服务可能晚到）。 */
  rearmAll(): void {
    if (this.disposed) return;
    for (const [id, record] of this.alerts.entries()) {
      if (!record.enabled) continue;
      const current = this.runtime.get(id);
      if (current === undefined) this.runtime.set(id, { state: 'starting', attempts: 0 });
      void this.arm(id);
    }
  }

  /** 列出预警。 */
  list(filter: PriceAlertFilter = 'all', search = ''): readonly PriceAlertView[] {
    const needle = search.trim().toLowerCase();
    const views: PriceAlertView[] = [];
    for (const [id, record] of this.alerts.entries()) {
      const view = this.viewOf(record, id);
      if (filter === 'paused' && record.enabled) continue;
      if (filter === 'active' && (!record.enabled || view.status.state === 'error' || view.status.state === 'disabled')) continue;
      if (filter === 'error' && (!record.enabled || (view.status.state !== 'error' && view.status.state !== 'disabled'))) continue;
      if (needle !== '') {
        const hay = `${record.title}\n${record.rule.venue}:${record.rule.ticker}`.toLowerCase();
        if (!hay.includes(needle)) continue;
      }
      views.push(view);
    }
    return views.sort((left, right) => right.record.createdAt.localeCompare(left.record.createdAt));
  }

  /** 单条详情（含最近命中）。 */
  view(id: string): PriceAlertDetail | undefined {
    const record = this.alerts.get(id);
    if (record === undefined) return undefined;
    return { view: this.viewOf(record, id), hits: this.hitsOf(id) };
  }

  /** 新建。 */
  async create(input: CreatePriceAlertInput): Promise<PriceAlertResult<PriceAlertView>> {
    const { enabled = true, ...raw } = input;
    const parsed = priceAlertSpecSchema.safeParse(raw);
    if (!parsed.success) return invalidOf(parsed.error);
    const { delivery: _legacyDelivery, sessionId: _legacySession, ...newSpec } = parsed.data;
    const spec: PriceAlertSpec = {
      ...newSpec,
      agentSessionIds: normalizeAgentSessionIds(parsed.data.agentSessionIds),
    };
    const problem = this.validate(spec);
    if (problem !== undefined) return problem;
    const id = `alert-${this.randomId()}`;
    const at = isoOf(this.now());
    const record: PriceAlertRecord = { ...spec, id, enabled, createdAt: at, updatedAt: at };
    try {
      await this.alerts.put(id, record);
    } catch (error) {
      return { ok: false, code: 'storage-unavailable', message: errorOf(error) };
    }
    this.runtime.set(id, { state: 'starting', attempts: 0 });
    this.publish('changed', id, { reason: 'created', enabled, view: this.viewOf(record, id) });
    if (enabled) await this.arm(id);
    return { ok: true, value: this.viewOf(record, id) };
  }

  /** 编辑；保留 enabled（暂停的仍是暂停）。 */
  async update(
    id: string,
    patch: UpdatePriceAlertPatch,
    expectedUpdatedAt?: string,
  ): Promise<PriceAlertResult<PriceAlertView>> {
    const current = this.alerts.get(id);
    if (current === undefined) return { ok: false, code: 'not-found', message: `没有预警 ${id}` };
    if (expectedUpdatedAt !== undefined && current.updatedAt !== expectedUpdatedAt) {
      return { ok: false, code: 'schedule_conflict', message: '预警已在别处更新' };
    }
    const merged: PriceAlertRecord = {
      ...cleanRecordOf(current),
      ...(patch.title === undefined ? {} : { title: patch.title }),
      ...(patch.rule === undefined ? {} : { rule: patch.rule }),
      ...(patch.agentSessionIds === undefined
        ? {}
        : { agentSessionIds: normalizeAgentSessionIds(patch.agentSessionIds ?? []) }),
      ...(patch.workspace === undefined ? {} : { workspace: patch.workspace ?? undefined }),
      ...(patch.locale === undefined ? {} : { locale: patch.locale ?? undefined }),
    };
    const parsed = priceAlertSpecSchema.safeParse(specOf(merged));
    if (!parsed.success) return invalidOf(parsed.error);
    const problem = this.validate(parsed.data);
    if (problem !== undefined) return problem;
    const normalized: PriceAlertRecord = { ...merged, ...parsed.data };
    let next: PriceAlertRecord;
    try {
      next = await this.alerts.update(id, (stored) => {
        if (expectedUpdatedAt !== undefined && stored.updatedAt !== expectedUpdatedAt) throw new ConflictError();
        return { ...normalized, updatedAt: nextUpdatedAt(stored.updatedAt, this.now()) };
      });
    } catch (error) {
      if (error instanceof ConflictError) {
        return { ok: false, code: 'schedule_conflict', message: '预警已在别处更新' };
      }
      return { ok: false, code: 'storage-unavailable', message: errorOf(error) };
    }
    this.publish('changed', id, { reason: 'updated', enabled: next.enabled, view: this.viewOf(next, id) });
    if (next.enabled) await this.arm(id);
    else this.disarm(id);
    return { ok: true, value: this.viewOf(next, id) };
  }

  /** 暂停。 */
  async pause(id: string, expectedUpdatedAt?: string): Promise<PriceAlertResult<PriceAlertView>> {
    return this.setEnabled(id, false, expectedUpdatedAt);
  }

  /** 恢复。 */
  async resume(id: string, expectedUpdatedAt?: string): Promise<PriceAlertResult<PriceAlertView>> {
    return this.setEnabled(id, true, expectedUpdatedAt);
  }

  /** 删除，连同命中。 */
  async remove(id: string): Promise<PriceAlertResult<{ readonly deleted: boolean }>> {
    const record = this.alerts.get(id);
    if (record === undefined) return { ok: false, code: 'not-found', message: `没有预警 ${id}` };
    this.disarm(id);
    try {
      await this.alerts.delete(id);
      const keys = [...this.hits.entries()].filter(([, hit]) => hit.alertId === id).map(([key]) => key);
      if (keys.length > 0) await this.hits.deleteMany(keys);
    } catch (error) {
      return { ok: false, code: 'storage-unavailable', message: errorOf(error) };
    }
    this.runtime.delete(id);
    this.publish('changed', id, { reason: 'removed', enabled: false, deleted: true });
    return { ok: true, value: { deleted: true } };
  }

  /** 停止全部订阅/timer。 */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const id of [...this.live.keys()]) this.stopLive(id);
    for (const rt of this.runtime.values()) {
      if (rt.closeTimer !== undefined) this.timers.clear(rt.closeTimer);
      if (rt.retryTimer !== undefined) this.timers.clear(rt.retryTimer);
      rt.closeTimer = undefined;
      rt.retryTimer = undefined;
      rt.pending = undefined;
    }
    this.live.clear();
    this.runtime.clear();
  }

  /** 当前运行时状态（测试/诊断用）。 */
  statusOf(id: string): PriceAlertStatusView | undefined {
    const record = this.alerts.get(id);
    const rt = this.runtime.get(id);
    if (record === undefined || rt === undefined) return undefined;
    return this.statusView(record, rt);
  }

  private async setEnabled(
    id: string,
    enabled: boolean,
    expectedUpdatedAt?: string,
  ): Promise<PriceAlertResult<PriceAlertView>> {
    const current = this.alerts.get(id);
    if (current === undefined) return { ok: false, code: 'not-found', message: `没有预警 ${id}` };
    if (expectedUpdatedAt !== undefined && current.updatedAt !== expectedUpdatedAt) {
      return { ok: false, code: 'schedule_conflict', message: '预警已在别处更新' };
    }
    if (enabled) {
      const problem = this.validate(specOf(current));
      if (problem !== undefined) return problem;
    }
    let next: PriceAlertRecord;
    try {
      next = await this.alerts.update(id, (stored) => {
        if (expectedUpdatedAt !== undefined && stored.updatedAt !== expectedUpdatedAt) throw new ConflictError();
        return { ...stored, enabled, updatedAt: nextUpdatedAt(stored.updatedAt, this.now()) };
      });
    } catch (error) {
      if (error instanceof ConflictError) {
        return { ok: false, code: 'schedule_conflict', message: '预警已在别处更新' };
      }
      return { ok: false, code: 'storage-unavailable', message: errorOf(error) };
    }
    this.publish('changed', id, { reason: enabled ? 'resumed' : 'paused', enabled, view: this.viewOf(next, id) });
    if (enabled) await this.arm(id);
    else this.disarm(id);
    return { ok: true, value: this.viewOf(next, id) };
  }

  private validate(spec: PriceAlertSpec): { ok: false; code: PriceAlertErrorCode; message: string } | undefined {
    if (spec.workspace !== undefined && this.options.isWorkspaceAvailable?.(spec.workspace) === false) {
      return { ok: false, code: 'workspace-missing', message: `workspace: ${spec.workspace} 不存在` };
    }
    const watch = this.options.marketWatch();
    if (watch !== undefined) {
      const support = watch.supports(subjectOf(spec.rule), spec.workspace === undefined ? {} : { workspace: spec.workspace });
      if (!support.ok) return { ok: false, code: 'invalid-input', message: `rule: ${support.message}` };
    }
    return undefined;
  }

  private viewOf(record: PriceAlertRecord, id: string): PriceAlertView {
    const rt = this.runtime.get(id) ?? { state: 'starting' as const, attempts: 0 };
    const lastEvent = rt.lastEvent ?? this.latestHit(id);
    return {
      record: cleanRecordOf(record),
      status: this.statusView(record, rt),
      ...(lastEvent === undefined ? {} : { lastEvent }),
    };
  }

  private statusView(record: PriceAlertRecord, rt: Runtime): PriceAlertStatusView {
    return {
      alertId: record.id,
      state: record.enabled ? rt.state : 'starting',
      ...(rt.transport === undefined ? {} : { transport: rt.transport }),
      ...(rt.lastBarAt === undefined ? {} : { lastBarAt: rt.lastBarAt }),
      ...(rt.lastClose === undefined ? {} : { lastClose: rt.lastClose }),
      ...(rt.lastError === undefined ? {} : { lastError: rt.lastError }),
      attempts: rt.attempts,
      ...(rt.retryAt === undefined ? {} : { retryAt: rt.retryAt }),
    };
  }

  private hitsOf(id: string): readonly PriceHit[] {
    return [...this.hits.entries()]
      .map(([, hit]) => hit)
      .filter((hit) => hit.alertId === id)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, 50);
  }

  private latestHit(id: string): PriceHit | undefined {
    return this.hitsOf(id)[0];
  }

  private hasHit(id: string, occurrenceKey: string): boolean {
    for (const [, hit] of this.hits.entries()) {
      if (hit.alertId === id && hit.occurrenceKey === occurrenceKey) return true;
    }
    return false;
  }

  /** 建订阅：read 播种 → subscribe；事务性，没有播种就不订。 */
  private async arm(id: string): Promise<void> {
    if (this.disposed) return;
    const record = this.alerts.get(id);
    if (record === undefined || !record.enabled) {
      this.disarm(id);
      return;
    }
    this.stopLive(id);
    this.clearRetry(id);
    const token = (this.tokens.get(id) ?? 0) + 1;
    this.tokens.set(id, token);
    const rt = this.runtime.get(id) ?? { state: 'starting' as const, attempts: 0 };
    this.runtime.set(id, rt);
    rt.state = 'starting';
    rt.lastError = undefined;

    const watch = this.options.marketWatch();
    if (watch === undefined) {
      this.fail(id, record, '行情订阅面未就绪', true);
      return;
    }
    const subject = subjectOf(record.rule);
    const support = watch.supports(subject, record.workspace === undefined ? {} : { workspace: record.workspace });
    if (!support.ok) {
      this.fail(id, record, `rule: ${support.message}`, false);
      return;
    }
    let read;
    try {
      read = await watch.read(subject, {
        ...(record.workspace === undefined ? {} : { workspace: record.workspace }),
        limit: 2,
      });
    } catch (error) {
      if (this.tokens.get(id) !== token) return;
      this.fail(id, record, `${identityOf(record.rule)}: ${errorOf(error)}`, true);
      return;
    }
    if (this.tokens.get(id) !== token) return;
    if (read.stale === true) {
      this.fail(id, record, '播种 bar 来自过期缓存', true);
      return;
    }
    const tfMs = timeframeMs(record.rule.timeframe);
    const now = this.now();
    const closed = [...read.bars]
      .filter((bar) => bar.time + tfMs <= now)
      .sort((left, right) => left.time - right.time);
    const seed = closed[closed.length - 1];
    if (seed === undefined) {
      this.fail(id, record, '还没有已收盘 K 线可播种', true);
      return;
    }
    rt.previousClose = seed.close;
    rt.lastEvaluatedBarTime = seed.time;
    rt.lastBarAt = isoOf(seed.time);
    rt.lastClose = seed.close;
    rt.pending = undefined;
    rt.attempts = 0;

    const controller = new AbortController();
    try {
      const handle = watch.subscribe(
        subject,
        (event) => { this.onEvent(id, event); },
        {
          ...(record.workspace === undefined ? {} : { workspace: record.workspace }),
          signal: controller.signal,
        },
      );
      if (this.tokens.get(id) !== token) {
        handle.stop();
        return;
      }
      this.live.set(id, { handle, controller });
      rt.state = 'active';
      rt.transport = handle.transport();
      this.publish('status', id, this.statusView(record, rt));
    } catch (error) {
      if (this.tokens.get(id) !== token) return;
      this.fail(id, record, errorOf(error), true);
    }
  }

  /** 断开一条件，并把 token 推进（在飞的 arm 会因此作废）。 */
  private disarm(id: string): void {
    this.tokens.set(id, (this.tokens.get(id) ?? 0) + 1);
    this.stopLive(id);
    this.clearRetry(id);
  }

  private stopLive(id: string): void {
    const live = this.live.get(id);
    if (live !== undefined) {
      this.live.delete(id);
      live.controller.abort();
      live.handle.stop();
    }
    const rt = this.runtime.get(id);
    if (rt !== undefined) {
      if (rt.closeTimer !== undefined) this.timers.clear(rt.closeTimer);
      rt.closeTimer = undefined;
      rt.pending = undefined;
    }
  }

  private clearRetry(id: string): void {
    const rt = this.runtime.get(id);
    if (rt?.retryTimer !== undefined) this.timers.clear(rt.retryTimer);
    if (rt !== undefined) {
      rt.retryTimer = undefined;
      rt.retryAt = undefined;
    }
  }

  /** 失败：永久失败 disabled，其余 error + 退避。 */
  private fail(id: string, record: PriceAlertRecord, message: string, retry: boolean): void {
    this.stopLive(id);
    const rt = this.runtime.get(id) ?? { state: 'starting' as const, attempts: 0 };
    this.runtime.set(id, rt);
    rt.lastError = message;
    if (!retry) {
      rt.state = 'disabled';
      this.clearRetry(id);
      this.publish('status', id, this.statusView(record, rt));
      return;
    }
    rt.state = 'error';
    rt.attempts += 1;
    const delay = Math.min(RETRY_BASE_MS * 2 ** Math.max(0, rt.attempts - 1), MAX_RETRY_MS);
    this.clearRetry(id);
    rt.retryAt = isoOf(this.now() + delay);
    this.publish('status', id, this.statusView(record, rt));
    const timer = this.timers.set(() => {
      const current = this.runtime.get(id);
      if (current !== undefined) current.retryTimer = undefined;
      if (this.alerts.get(id)?.enabled === true) void this.arm(id);
    }, delay);
    rt.retryTimer = timer;
    void record;
  }

  /** 一帧：收盘直接判定；进行中缓存 + bar-close timer。 */
  private onEvent(id: string, event: InvestMarketWatchEvent): void {
    const rt = this.runtime.get(id);
    if (rt === undefined) return;
    rt.transport = event.transport;
    const bar = event.bar;
    if (rt.lastEvaluatedBarTime !== undefined && bar.time <= rt.lastEvaluatedBarTime && rt.pending?.time !== bar.time) {
      return;
    }
    if (event.closed) {
      this.clearClose(rt);
      rt.pending = undefined;
      void this.evaluate(id, bar);
      return;
    }
    if (rt.pending !== undefined && bar.time > rt.pending.time) {
      const pending = rt.pending;
      this.clearClose(rt);
      rt.pending = undefined;
      void this.evaluate(id, pending);
    }
    if (rt.pending === undefined || bar.time > rt.pending.time) {
      rt.pending = bar;
      this.scheduleClose(id, rt);
    } else if (rt.pending.time === bar.time) {
      rt.pending = bar;
    }
  }

  private scheduleClose(id: string, rt: Runtime): void {
    if (rt.closeTimer !== undefined) this.timers.clear(rt.closeTimer);
    const pending = rt.pending;
    if (pending === undefined) return;
    const record = this.alerts.get(id);
    if (record === undefined) return;
    const due = pending.time + timeframeMs(record.rule.timeframe);
    const delay = Math.max(0, due - this.now());
    rt.closeTimer = this.timers.set(() => {
      rt.closeTimer = undefined;
      const bar = rt.pending;
      if (bar === undefined || bar.time !== pending.time) return;
      rt.pending = undefined;
      void this.evaluate(id, bar);
    }, delay);
  }

  private clearClose(rt: Runtime): void {
    if (rt.closeTimer !== undefined) this.timers.clear(rt.closeTimer);
    rt.closeTimer = undefined;
  }

  /** 判定一根收盘 bar；previousClose 与水位同步更新。 */
  private async evaluate(id: string, bar: InvestMarketWatchBar): Promise<void> {
    const record = this.alerts.get(id);
    const rt = this.runtime.get(id);
    if (record === undefined || rt === undefined) return;
    if (rt.lastEvaluatedBarTime !== undefined && bar.time <= rt.lastEvaluatedBarTime) return;
    rt.lastEvaluatedBarTime = bar.time;
    rt.lastBarAt = isoOf(bar.time);
    rt.lastClose = bar.close;
    this.publish('status', id, this.statusView(record, rt));
    const previous = rt.previousClose;
    rt.previousClose = bar.close;
    if (previous === undefined) return;
    const level = record.rule.level;
    const crossed = record.rule.direction === 'above'
      ? previous < level && bar.close >= level
      : previous > level && bar.close <= level;
    if (!crossed) return;
    const occurrenceKey = `${record.id}:${bar.time}`;
    if (this.hasHit(id, occurrenceKey)) return;
    const hitId = `hit-${this.randomId()}`;
    const deliveries = await deliverToAgentSessions({
      targets: priceTargetsOf(record),
      message: (_agentSessionId, messageId) => ({
        id: messageId,
        role: 'user',
        content: [{ type: 'text', text: promptOf(record, bar) }],
        source: { kind: 'dsh-invest.price-alert', alertId: id, hitId },
      }),
    }, this.options.delivery);
    const hit: PriceHit = priceHitSchema.parse({
      id: hitId,
      alertId: id,
      occurrenceKey,
      barAt: isoOf(bar.time),
      price: bar.close,
      level,
      direction: record.rule.direction,
      timeframe: record.rule.timeframe,
      deliveries,
      createdAt: isoOf(this.now()),
    });
    try {
      await this.hits.put(hit.id, hit);
      await this.pruneHits(id);
    } catch (error) {
      this.warn(`price alert ${id} hit was not saved: ${errorOf(error)}`);
    }
    rt.lastEvent = hit;
    this.publish('hit', id, { title: record.title, rule: record.rule, hit });
    const outbox = this.options.outbox?.();
    if (outbox !== undefined) {
      const zh = record.locale !== 'en';
      const direction = record.rule.direction === 'above'
        ? (zh ? '上穿' : 'crossed above')
        : (zh ? '下穿' : 'crossed below');
      const sourceName = record.rule.venueLabel === undefined
        ? record.rule.venue
        : (zh ? record.rule.venueLabel.zh : record.rule.venueLabel.en);
      try {
        outbox.push({
          kind: 'price-alert',
          severity: 'warning',
          title: `${record.rule.ticker} ${direction} ${String(level)}`,
          body: [sourceName, `${record.rule.timeframe} ${zh ? '收盘' : 'close'} ${String(bar.close)}`]
            .filter((part) => part !== '')
            .join(' · '),
          at: hit.createdAt,
          source: 'dsh-invest-schedule',
          dedupeKey: `price-hit:${hit.id}`,
          refs: {
            venue: record.rule.venue,
            ticker: record.rule.ticker,
            ...(record.rule.marketType === undefined ? {} : { market: record.rule.marketType }),
            alertId: id,
            hitId: hit.id,
            name: record.title,
          },
        });
      } catch (error) {
        this.warn(`price alert ${id} outbox push failed: ${errorOf(error)}`);
      }
    }
  }

  /** 发一条预警事件；没有事件流时静默。 */
  private publish(type: InvestAlertEventType, alertId: string, payload: unknown): void {
    const stream = this.options.alertStream?.();
    if (stream === undefined) return;
    try {
      stream.publish({ type, alertId, at: isoOf(this.now()), payload });
    } catch (error) {
      this.warn(`price alert ${alertId} event publish failed: ${errorOf(error)}`);
    }
  }

  private async pruneHits(id: string): Promise<void> {
    const keys = [...this.hits.entries()]
      .filter(([, hit]) => hit.alertId === id)
      .map(([key, hit]) => ({ key, at: hit.createdAt }))
      .sort((left, right) => right.at.localeCompare(left.at))
      .slice(PRICE_HIT_RETENTION)
      .map((entry) => entry.key);
    if (keys.length > 0) await this.hits.deleteMany(keys);
  }
}

/** 内部 CAS 冲突。 */
class ConflictError extends Error {}

/** zod 错误 → 字段消息。 */
function invalidOf(error: { issues: readonly { path: readonly (string | number | symbol)[]; message: string }[] }): {
  ok: false;
  code: PriceAlertErrorCode;
  message: string;
} {
  const issue = error.issues[0];
  const field = issue === undefined ? 'payload' : issue.path.map((part) => String(part)).join('.');
  return { ok: false, code: 'invalid-input', message: `${field}: ${issue?.message ?? '参数不合法'}` };
}
