// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 事件提醒运行时：订阅、源注册、取数、判定、命中落盘与直接投递。
 *
 * 它只依赖三个外部面：`ctx.investReads`（取数）、`ctx.llm`（判定）、`ctx.agents`
 * （直接投递）。三者都可缺席；缺席时对应能力降级或明确失败，不假装成功。
 *
 * @module dsh-invest-schedule/host/event/runtime
 */

import type { InvestOutboxService, InvestReadsService } from 'dsh-invest';
import type { ScheduleHandlerInput, ScheduleService } from '../service.ts';
import {
  deliverToAgentSessions,
  type SessionDeliveryDeps,
} from '../session-delivery.ts';
import {
  EVENT_ALERT_HANDLER,
  EVENT_HIT_RETENTION,
  EVENT_JUDGE_TIMEOUT_MS,
  EVENT_MAX_JUDGE_BATCH,
  eventAlertPayloadSchema,
  eventCandidateSchema,
  eventHitSchema,
  eventTargetsOf,
  eventWatchSpecSchema,
  type EventCandidate,
  type EventHit,
  type EventSourceInfo,
  type EventWatchHandle,
  type EventWatchInfo,
  type EventWatchSpec,
  type EventWatchState,
} from '../../shared/event-alert.ts';
import type { ScheduleTaskView } from '../../shared/schedule.ts';
import { normalizeAgentSessionIds } from '../../shared/delivery.ts';
import {
  builtinEventSources,
  sourceInfo,
  type EventSource,
} from './sources.ts';

/** 与核心 outbox 的 title 上限一致；宿主半不能运行期 import 核心，只能自己留一份。 */
const OUTBOX_TITLE_LIMIT = 200;

/** `ctx.llm` 的最小面。 */
export interface EventLlmLike {
  listProviders(): Array<{ readonly id: string; readonly name?: string }>;
  listModels(provider: string): Promise<Array<{ readonly provider?: string; readonly id: string; readonly name?: string }>>;
  stream(options: Record<string, unknown>): AsyncIterable<Record<string, unknown>>;
}

/** 运行时构造参数。 */
export interface EventWatchRuntimeOptions {
  readonly service: ScheduleService;
  readonly reads: () => InvestReadsService | undefined;
  readonly llm: () => EventLlmLike | undefined;
  /** 直接投递面；惰性服务，晚到时不用重建运行时。 */
  readonly delivery: SessionDeliveryDeps;
  readonly now?: () => number;
  readonly randomId?: () => string;
  readonly warn?: (message: string) => void;
  readonly judgeTimeoutMs?: number;
  /** 消息中心；缺席时命中只落 hits，界面靠详情页回看。 */
  readonly outbox?: () => InvestOutboxService | undefined;
  /** 额外的事件源（例如测试替身）；内置三个始终先注册。 */
  readonly sources?: readonly EventSource[];
}

/** 订阅失败。 */
export class EventWatchError extends Error {
  constructor(
    readonly code: 'bad-args' | 'storage-unavailable' | 'conflict',
    message: string,
  ) {
    super(message);
    this.name = 'EventWatchError';
  }
}

function normalizeSpecOf(spec: EventWatchSpec, defaults?: readonly string[]): EventWatchSpec {
  const { delivery: _legacy, ...rest } = spec;
  return { ...rest, agentSessionIds: normalizeAgentSessionIds(spec.agentSessionIds ?? defaults) };
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** zod 错误 → 「`payload.spec.query`: Required」。 */
function fieldMessage(error: { issues: readonly { path: readonly (string | number | symbol)[]; message: string }[] }): string {
  const issue = error.issues[0];
  if (issue === undefined) return '参数不合法';
  const field = issue.path.map((part) => String(part)).join('.');
  return field === '' ? issue.message : `${field}: ${issue.message}`;
}

/** 候选的 `at` 规范成毫秒 UTC 字符串；坏的跳过。 */
function instantOf(value: string): string | undefined {
  const at = Date.parse(value);
  return Number.isFinite(at) ? new Date(at).toISOString() : undefined;
}

/** 一次判定。 */
interface Verdict {
  readonly kind: 'yes' | 'no' | 'unknown';
  readonly reason?: string;
}

/** 一次运行的统计。 */
export interface EventRunSummary {
  readonly processed: number;
  readonly matched: number;
  readonly unknown: number;
  readonly delivered: number;
  readonly notes: readonly string[];
}

/** 一条待判定的候选。 */
interface Collected {
  readonly sourceId: string;
  readonly candidate: EventCandidate;
  readonly occurrenceKey: string;
}

/**
 * 事件提醒运行时。
 */
export class EventWatchRuntime {
  private readonly now: () => number;
  private readonly randomId: () => string;
  private readonly warn: (message: string) => void;
  private readonly judgeTimeoutMs: number;
  private readonly sources = new Map<string, EventSource>();

  constructor(private readonly options: EventWatchRuntimeOptions) {
    this.now = options.now ?? (() => Date.now());
    this.randomId = options.randomId ?? (() => `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`);
    this.warn = options.warn ?? (() => {});
    this.judgeTimeoutMs = options.judgeTimeoutMs ?? EVENT_JUDGE_TIMEOUT_MS;
    for (const source of builtinEventSources(options.reads)) this.register(source);
    for (const source of options.sources ?? []) this.register(source);
  }

  /**
   * 注册一个事件源。
   * @param source - 源。
   * @returns 撤销器。
   */
  register(source: EventSource): () => void {
    const id = source.id.trim();
    if (id === '') throw new Error('event source id must not be empty');
    if (this.sources.has(id)) throw new Error(`event source ${id} is already registered`);
    this.sources.set(id, source);
    return () => {
      if (this.sources.get(id) === source) this.sources.delete(id);
    };
  }

  /** 当前源清单。 */
  sourceInfos(): readonly EventSourceInfo[] {
    return [...this.sources.values()].map(sourceInfo);
  }

  /**
   * 建一条订阅。同步返回句柄（id 立即可用），持久化结果走 `ready`。
   * @param spec - 订阅。
   * @param options - 工作区与调用方给出的默认目标。
   * @returns 句柄。
   */
  subscribe(
    spec: EventWatchSpec,
    options?: { readonly agentSessionIds?: readonly string[]; readonly workspace?: string },
  ): EventWatchHandle {
    const parsed = eventWatchSpecSchema.safeParse(spec);
    if (!parsed.success) throw new EventWatchError('bad-args', fieldMessage(parsed.error));
    const value = normalizeSpecOf(parsed.data, options?.agentSessionIds);
    const id = `task-${this.randomId()}`;
    const pending = this.options.service.create({
      id,
      title: value.title,
      handler: EVENT_ALERT_HANDLER,
      payload: { spec: value } satisfies Record<string, unknown>,
      timing: { kind: 'every', everyMs: value.every, anchor: new Date(this.now()).toISOString() },
      ...(options?.workspace === undefined ? {} : { workspace: options.workspace }),
    });
    const ready = pending.then((result) => {
      if (result.ok) return;
      const code = result.code === 'schedule_conflict'
        ? 'conflict' as const
        : result.code === 'storage-unavailable' ? 'storage-unavailable' as const : 'bad-args' as const;
      throw new EventWatchError(code, result.message);
    });
    // 调用方可以不读 ready；不让它变成未处理拒绝。
    ready.catch(() => {});
    return this.handleOf(id, ready);
  }

  /** 列出全部事件订阅。 */
  list(): readonly EventWatchInfo[] {
    return this.options.service
      .list({ status: 'all' })
      .filter((task) => task.handler === EVENT_ALERT_HANDLER)
      .map((task) => this.infoOf(task));
  }

  /** 处理器入口。 */
  async run(input: ScheduleHandlerInput): Promise<void> {
    const parsed = eventAlertPayloadSchema.safeParse(input.task.payload);
    if (!parsed.success) {
      throw new EventWatchError('bad-args', `event-alert payload: ${fieldMessage(parsed.error)}`);
    }
    const spec = parsed.data.spec;
    const state: EventWatchState = parsed.data.state ?? {};
    await this.execute(input.task.id, spec, state, input, input.signal);
  }

  private handleOf(id: string, ready: Promise<void>): EventWatchHandle {
    const service = this.options.service;
    return {
      id,
      ready,
      async pause() {
        await ready;
        const result = await service.pause(id);
        if (!result.ok) throw new EventWatchError('bad-args', result.message);
      },
      async resume() {
        await ready;
        const result = await service.resume(id);
        if (!result.ok) throw new EventWatchError('bad-args', result.message);
      },
      async dispose() {
        await ready;
        const result = await service.remove(id);
        if (!result.ok) throw new EventWatchError('bad-args', result.message);
      },
    };
  }

  private infoOf(task: ScheduleTaskView): EventWatchInfo {
    const parsed = eventAlertPayloadSchema.safeParse(task.payload);
    const raw: EventWatchSpec = parsed.success
      ? parsed.data.spec
      : { title: task.title, query: '', every: 60_000, lookbackMs: 86_400_000 };
    const spec = normalizeSpecOf(raw, eventTargetsOf(raw, task.sessionId));
    return {
      id: task.id,
      title: task.title,
      spec,
      status: task.status,
      ...(task.nextAt === undefined ? {} : { nextAt: task.nextAt }),
      ...(parsed.success && parsed.data.state?.cursor !== undefined ? { cursor: parsed.data.state.cursor } : {}),
      ...(parsed.success && parsed.data.state?.lastRunAt !== undefined ? { lastRunAt: parsed.data.state.lastRunAt } : {}),
    };
  }

  /** 一次运行：取数 → 关键词过滤 → 模型判定 → 命中/投递 → 写游标。 */
  private async execute(
    taskId: string,
    spec: EventWatchSpec,
    state: EventWatchState,
    input: ScheduleHandlerInput,
    signal: AbortSignal,
  ): Promise<EventRunSummary> {
    const nowMs = this.now();
    const nowIso = new Date(nowMs).toISOString();
    const occurrenceMs = Date.parse(input.occurrenceAt);
    const cursorMs = state.cursor === undefined ? undefined : Date.parse(state.cursor);
    const baseSinceMs = cursorMs !== undefined && Number.isFinite(cursorMs)
      ? cursorMs
      : (Number.isFinite(occurrenceMs) ? occurrenceMs : nowMs) - spec.lookbackMs;

    const notes: string[] = [];
    const note = (message: string): void => {
      if (message.trim() === '') return;
      if (notes.includes(message)) return;
      notes.push(message);
      this.warn(`event-alert ${taskId}: ${message}`);
    };

    const selected = this.selectedSources(spec);
    for (const id of spec.sources ?? []) {
      if (!this.sources.has(id)) note(`not-covered: 源 ${id} 未注册`);
    }
    if (selected.length === 0) {
      note('not-covered: 没有可用的事件源');
      await this.persistState(taskId, state, notes, nowIso, {
        processedAt: 0,
        failed: [],
        cursorMs: cursorMs !== undefined && Number.isFinite(cursorMs) ? cursorMs : undefined,
      }, []);
      return { processed: 0, matched: 0, unknown: 0, delivered: 0, notes };
    }

    const recent = new Set(state.recent ?? []);
    const collected: Collected[] = [];
    const failed: Array<{ readonly sourceId: string; readonly sinceMs: number }> = [];
    for (const source of selected) {
      const sourceWindow = source.windowMs ?? spec.lookbackMs;
      const sinceMs = Math.max(baseSinceMs, nowMs - sourceWindow);
      const since = new Date(sinceMs).toISOString();
      try {
        const found = await source.search({
          spec,
          since,
          signal,
          ...(input.task.workspace === undefined ? {} : { workspace: input.task.workspace }),
          note,
        });
        for (const raw of found) {
          const parsed = eventCandidateSchema.safeParse(raw);
          if (!parsed.success) {
            note(`invalid-candidate: ${source.id} ${fieldMessage(parsed.error)}`);
            continue;
          }
          const candidate = parsed.data;
          const at = instantOf(candidate.at);
          if (at === undefined) continue;
          const occurrenceKey = `${source.id}:${candidate.id}`;
          if (recent.has(occurrenceKey)) continue;
          if (collected.some((one) => one.occurrenceKey === occurrenceKey)) continue;
          collected.push({ sourceId: source.id, candidate: { ...candidate, at }, occurrenceKey });
        }
      } catch (error) {
        failed.push({ sourceId: source.id, sinceMs });
        note(`unavailable: ${source.id} ${describeError(error)}`);
      }
    }

    const sorted = [...collected].sort((left, right) => left.candidate.at.localeCompare(right.candidate.at));

    // 关键词先过滤标题 + 摘要；没有关键词就全量进入判定。
    const keywords = (spec.judge?.keywords ?? []).map((one) => one.trim().toLowerCase()).filter((one) => one !== '');
    const filtered: Array<{ readonly collected: Collected; readonly keyword?: string }> = [];
    const excludedByKeyword: Collected[] = [];
    for (const one of sorted) {
      if (keywords.length === 0) {
        filtered.push({ collected: one });
        continue;
      }
      const haystack = `${one.candidate.title}\n${one.candidate.summary ?? ''}`.toLowerCase();
      const matched = keywords.find((keyword) => haystack.includes(keyword));
      if (matched !== undefined) filtered.push({ collected: one, keyword: matched });
      else excludedByKeyword.push(one);
    }

    // 给了 prompt 才进模型；一次运行最多 20 条，且这批之后的候选不推进 cursor。
    const modelJudged = spec.judge?.prompt !== undefined && spec.judge.prompt.trim() !== '';
    const batch = modelJudged ? filtered.slice(0, EVENT_MAX_JUDGE_BATCH) : filtered;
    /*
     * 模型批之后还有未处理的候选时，cursor 只能停在本批最后一条。关键词已排除的
     * 候选只要不晚于这条边界，也算「处理过」——否则它们的 at 落在 cursor 之后，
     * 每一轮都会被重新取回，cursor 永远推不动。
     */
    const boundaryAt = modelJudged && filtered.length > batch.length
      ? batch[batch.length - 1]?.collected.candidate.at
      : undefined;
    const verdicts = modelJudged
      ? await this.judge(batch.map((one) => one.collected.candidate), spec, signal)
      : undefined;

    const processedKeys: string[] = [];
    let maxProcessedAt = 0;
    let matched = 0;
    let unknown = 0;
    let delivered = 0;

    for (let index = 0; index < batch.length; index += 1) {
      const entry = batch[index]!;
      const { collected: one, keyword } = entry;
      processedKeys.push(one.occurrenceKey);
      const at = Date.parse(one.candidate.at);
      if (Number.isFinite(at)) maxProcessedAt = Math.max(maxProcessedAt, at);
      const verdict: Verdict = verdicts === undefined
        ? { kind: 'yes', ...(keyword === undefined ? {} : { reason: `关键词 ${keyword}` }) }
        : verdicts[index] ?? { kind: 'unknown', reason: '模型没有给出这一条的判定' };
      if (verdict.kind === 'no') continue;
      // 崩溃恢复时 state 可能没落盘，但 hit 已经写了；同一个 occurrenceKey 不再投递。
      if (this.options.service.hasHit(taskId, one.occurrenceKey)) continue;
      if (verdict.kind === 'unknown') unknown += 1;
      if (verdict.kind === 'yes') matched += 1;

      const hit = await this.storeHit(taskId, spec, one, verdict, input.task.sessionId);
      if (hit.deliveries?.some((target) => target.status === 'delivered') === true) delivered += 1;
    }

    // 关键词排除的候选也推进 cursor / 去重窗口，但不写 hit。
    for (const one of excludedByKeyword) {
      if (boundaryAt !== undefined && one.candidate.at > boundaryAt) continue;
      processedKeys.push(one.occurrenceKey);
      const at = Date.parse(one.candidate.at);
      if (Number.isFinite(at)) maxProcessedAt = Math.max(maxProcessedAt, at);
    }

    // 模型批之外的候选没有处理：cursor 停在这批末尾，下一次从这里续。
    await this.persistState(taskId, state, notes, nowIso, {
      processedAt: maxProcessedAt,
      failed,
      cursorMs: cursorMs !== undefined && Number.isFinite(cursorMs) ? cursorMs : undefined,
    }, processedKeys);
    return { processed: processedKeys.length, matched, unknown, delivered, notes };
  }

  /** 判定：一条 prompt 请求把整批候选交给模型，输出 `N: YES/NO/UNKNOWN | 理由`。 */
  private async judge(candidates: readonly EventCandidate[], spec: EventWatchSpec, signal: AbortSignal): Promise<readonly Verdict[]> {
    const unknown = candidates.map(() => ({ kind: 'unknown' as const, reason: '未判定' }));
    if (candidates.length === 0) return [];
    const llm = this.options.llm();
    if (llm === undefined) {
      this.warn('event-alert: ctx.llm 未就绪，本批判定记为 unknown');
      return unknown;
    }
    const model = await this.resolveModel(llm, spec);
    if (model === undefined) {
      this.warn('event-alert: 没有可用的模型，本批判定记为 unknown');
      return unknown;
    }
    const controller = new AbortController();
    const onAbort = (): void => { controller.abort(); };
    signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => { controller.abort(); }, this.judgeTimeoutMs);
    (timer as { unref?: () => void }).unref?.();
    try {
      const system = [
        'You are an event filter for an investment alert.',
        'For each numbered candidate, decide whether it matches the user condition.',
        'Answer YES when it matches, NO when it does not, UNKNOWN when there is not enough information.',
        'Reply with exactly one line per candidate: "<number>: YES|NO|UNKNOWN | <one short reason>".',
        'No preamble, no markdown, no extra lines.',
      ].join(' ');
      const user = `CONDITION:\n${spec.judge?.prompt ?? ''}\n\nCANDIDATES:\n${JSON.stringify(candidates.map((one, index) => ({
        n: index + 1,
        at: one.at,
        title: one.title,
        summary: one.summary ?? '',
      })))}`;
      let text = '';
      for await (const chunk of llm.stream({
        provider: model.provider,
        model: model.id,
        system,
        messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
        temperature: 0,
        maxTokens: 900,
        signal: controller.signal,
      })) {
        if (chunk['type'] === 'text-delta' && typeof chunk['text'] === 'string') text += chunk['text'];
        if (chunk['type'] === 'finish') {
          const reason = chunk['reason'] as { kind?: string; failure?: { message?: string } } | undefined;
          if (reason?.kind === 'error' || reason?.kind === 'aborted') {
            throw new Error(reason.failure?.message ?? `模型结束:${reason.kind}`);
          }
        }
      }
      return parseVerdicts(text, candidates.length);
    } catch (error) {
      this.warn(`event-alert: 判定失败，本批记为 unknown(${describeError(error)})`);
      return candidates.map(() => ({ kind: 'unknown' as const, reason: `判定失败：${describeError(error)}` }));
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    }
  }

  private async resolveModel(llm: EventLlmLike, spec: EventWatchSpec): Promise<{ provider: string; id: string } | undefined> {
    const declared = spec.judge?.model;
    if (declared !== undefined) return { provider: declared.provider, id: declared.model };
    try {
      const provider = llm.listProviders()[0];
      if (provider === undefined) return undefined;
      const models = await llm.listModels(provider.id);
      const model = models[0];
      return model === undefined ? undefined : { provider: model.provider ?? provider.id, id: model.id };
    } catch {
      return undefined;
    }
  }

  /** 落一条命中（含投递回执）。 */
  private async storeHit(
    taskId: string,
    spec: EventWatchSpec,
    one: Collected,
    verdict: Verdict,
    sessionId: string | undefined,
  ): Promise<EventHit> {
    const createdAt = new Date(this.now()).toISOString();
    const base = {
      id: `hit-${this.randomId()}`,
      taskId,
      occurrenceKey: one.occurrenceKey,
      source: one.sourceId,
      candidateId: one.candidate.id,
      at: one.candidate.at,
      title: one.candidate.title,
      ...(one.candidate.summary === undefined ? {} : { summary: one.candidate.summary }),
      ...(one.candidate.url === undefined ? {} : { url: one.candidate.url }),
      verdict: verdict.kind === 'yes'
        ? (spec.judge?.prompt !== undefined && spec.judge.prompt.trim() !== '' ? 'llm' as const : 'keyword' as const)
        : 'unknown' as const,
      ...(verdict.reason === undefined ? {} : { reason: verdict.reason }),
      createdAt,
    };
    const deliveries = verdict.kind === 'yes'
      ? await this.deliver(spec, one.candidate, sessionId, base.id)
      : [];
    const hit: EventHit = eventHitSchema.parse({ ...base, deliveries });
    await this.options.service.recordHit(hit);
    const outbox = this.options.outbox?.();
    if (outbox !== undefined) {
      const zh = spec.locale !== 'en';
      const subject = spec.subjects?.[0];
      const summary = one.candidate.summary?.trim() ?? '';
      try {
        outbox.push({
          kind: 'event-alert',
          severity: 'warning',
          title: one.candidate.title.length > OUTBOX_TITLE_LIMIT
            ? `${one.candidate.title.slice(0, OUTBOX_TITLE_LIMIT - 1)}…`
            : one.candidate.title,
          body: [`${zh ? '订阅' : 'Watch'} ${spec.title}`, summary.length > 120 ? `${summary.slice(0, 119)}…` : summary]
            .filter((part) => part !== '')
            .join(' · '),
          at: hit.at,
          source: 'dsh-invest-schedule',
          dedupeKey: `event-hit:${hit.id}`,
          refs: {
            taskId,
            hitId: hit.id,
            ...(subject === undefined ? {} : {
              venue: subject.venue,
              ticker: subject.ticker,
              ...(subject.market === undefined ? {} : { market: subject.market }),
            }),
            ...(one.candidate.url === undefined ? {} : { url: one.candidate.url }),
          },
        });
      } catch (error) {
        this.warn(`event alert ${taskId} outbox push failed: ${describeError(error)}`);
      }
    }
    return hit;
  }

  /** 投递：逐个目标直接写进 agent 会话；空目标只落命中。 */
  private async deliver(
    spec: EventWatchSpec,
    candidate: EventCandidate,
    sessionId: string | undefined,
    hitId: string,
  ) {
    return deliverToAgentSessions({
      targets: eventTargetsOf(spec, sessionId),
      message: (_agentSessionId, messageId) => {
        return {
          id: messageId,
          role: 'user',
          content: [{ type: 'text', text: this.promptOf(spec, candidate) }],
          source: { kind: 'dsh-invest.event-alert', hitId },
        };
      },
    }, this.options.delivery);
  }

  private promptOf(spec: EventWatchSpec, candidate: EventCandidate): string {
    const lines = [
      `[事件提醒] ${spec.title}`,
      '',
      `命中：${candidate.title}`,
      ...(candidate.summary === undefined ? [] : [candidate.summary]),
      ...(candidate.url === undefined ? [] : [candidate.url]),
      '',
      `订阅：${spec.query}`,
    ];
    return lines.join('\n');
  }

  private selectedSources(spec: EventWatchSpec): readonly EventSource[] {
    if (spec.sources === undefined || spec.sources.length === 0) return [...this.sources.values()];
    return spec.sources.flatMap((id) => {
      const source = this.sources.get(id);
      return source === undefined ? [] : [source];
    });
  }

  /** 写 cursor / 去重窗口 / 诊断；写失败只告警。 */
  private async persistState(
    taskId: string,
    previous: EventWatchState,
    notes: readonly string[],
    lastRunAt: string,
    advance: {
      readonly processedAt: number;
      readonly failed: readonly { readonly sinceMs: number }[];
      readonly cursorMs: number | undefined;
    },
    processedKeys: readonly string[],
  ): Promise<void> {
    const { failed, processedAt, cursorMs: oldCursor } = advance;
    const hasFailure = failed.length > 0;
    let nextCursorMs = processedAt > 0
      ? processedAt
      : hasFailure ? Math.min(...failed.map((one) => one.sinceMs)) : this.now();
    for (const one of failed) nextCursorMs = Math.min(nextCursorMs, one.sinceMs);
    if (oldCursor !== undefined && Number.isFinite(oldCursor)) nextCursorMs = Math.max(nextCursorMs, oldCursor);
    const recent = [...(previous.recent ?? []), ...processedKeys].slice(-EVENT_HIT_RETENTION);
    const next: EventWatchState = {
      cursor: new Date(nextCursorMs).toISOString(),
      recent,
      lastRunAt,
      ...(notes.length === 0 ? {} : { notCovered: notes.slice(-128) }),
    };
    await this.options.service.patchPayload(taskId, { state: next });
  }
}

/** 解析模型输出；缺行/坏行一律 unknown。 */
export function parseVerdicts(text: string, expected: number): readonly Verdict[] {
  const verdicts: Verdict[] = Array.from({ length: expected }, () => ({ kind: 'unknown', reason: '模型没有给这一条的判定' }));
  const seen = new Set<number>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s*[:.)-]?\s*(YES|NO|UNKNOWN)\b\s*[|:,-]?\s*(.*)$/i.exec(line);
    if (match === null) continue;
    const index = Number(match[1]) - 1;
    if (!Number.isInteger(index) || index < 0 || index >= expected || seen.has(index)) continue;
    seen.add(index);
    const kind = (match[2] ?? '').toUpperCase();
    const reason = textOf(match[3]);
    verdicts[index] = {
      kind: kind === 'YES' ? 'yes' : kind === 'NO' ? 'no' : 'unknown',
      ...(reason === undefined ? {} : { reason }),
    };
  }
  return verdicts;
}
