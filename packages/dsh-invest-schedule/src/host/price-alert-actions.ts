// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 价格预警的 `me.schedule.price-alert.*` 动作。
 *
 * 与界面共用同一份 `priceAlertSpecSchema`（由服务校验）与同一套结果码；动作失败
 * 折成核心认识的 `bad-args` / `stale-revision` / `data-unavailable`。
 *
 * @module dsh-invest-schedule/host/price-alert-actions
 */

import type { ActionRegistry, ActionRunContext, InvestAction } from 'dsh-invest';
import type { PriceAlertErrorCode, PriceAlertResult, PriceAlertService } from './price-alerts/service.ts';
import type { CreatePriceAlertInput, PriceAlertFilter, PriceAlertRule } from '../shared/price-alert.ts';

type ActionCode = 'bad-args' | 'stale-revision' | 'data-unavailable' | 'not-implemented';

class PriceAlertActionError extends Error {
  constructor(readonly code: ActionCode, message: string) {
    super(message);
    this.name = 'PriceAlertActionError';
  }
}

function codeOf(code: PriceAlertErrorCode): ActionCode {
  switch (code) {
    case 'not-found':
    case 'invalid-input':
    case 'workspace-missing':
      return 'bad-args';
    case 'schedule_conflict':
      return 'stale-revision';
    case 'storage-unavailable':
    case 'market-watch-unavailable':
      return 'data-unavailable';
    default:
      return 'not-implemented';
  }
}

function settled<T>(result: PriceAlertResult<T>): T {
  if (result.ok) return result.value;
  throw new PriceAlertActionError(codeOf(result.code), result.message);
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function idOf(args: unknown): string {
  const id = recordOf(args)?.['id'];
  if (typeof id !== 'string' || id.trim() === '') {
    throw new PriceAlertActionError('bad-args', 'id must be a non-empty string');
  }
  return id.trim();
}

function expectedOf(args: unknown): string | undefined {
  const value = recordOf(args)?.['expectedUpdatedAt'];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function ruleOf(value: unknown): PriceAlertRule | undefined {
  const record = recordOf(value);
  if (record === undefined) return undefined;
  const venueLabel = recordOf(record['venueLabel']);
  return {
    venue: String(record['venue'] ?? ''),
    ticker: String(record['ticker'] ?? ''),
    timeframe: String(record['timeframe'] ?? '1m') as PriceAlertRule['timeframe'],
    direction: (record['direction'] === 'below' ? 'below' : 'above'),
    level: typeof record['level'] === 'number' ? record['level'] : Number.NaN,
    ...(typeof record['assetClass'] === 'string' ? { assetClass: record['assetClass'] } : {}),
    ...(typeof record['marketType'] === 'string' ? { marketType: record['marketType'] } : {}),
    ...(venueLabel !== undefined && typeof venueLabel['zh'] === 'string' && typeof venueLabel['en'] === 'string'
      ? { venueLabel: { zh: venueLabel['zh'], en: venueLabel['en'] } }
      : {}),
  };
}

function targetsOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((one): one is string => typeof one === 'string' && one.trim() !== '').map((one) => one.trim());
}

function createInputOf(args: unknown, context: ActionRunContext | undefined): CreatePriceAlertInput {
  const source = recordOf(args);
  if (source === undefined) throw new PriceAlertActionError('bad-args', 'args must be an object');
  const rule = ruleOf(source['rule']);
  if (rule === undefined) throw new PriceAlertActionError('bad-args', 'rule is required');
  /*
   * 省略 agentSessionIds 时用调用方会话作默认目标；显式空数组表示只记录命中。
   * 没有调用方会话也留空。
   */
  const targets = targetsOf(source['agentSessionIds'])
    ?? (context?.sessionId === undefined ? undefined : [context.sessionId]);
  return {
    title: typeof source['title'] === 'string' ? source['title'] : '',
    rule,
    ...(typeof source['workspace'] === 'string' && source['workspace'].trim() !== '' ? { workspace: source['workspace'] } : {}),
    ...(targets === undefined ? {} : { agentSessionIds: targets }),
    ...(source['locale'] === 'zh' || source['locale'] === 'en' ? { locale: source['locale'] } : {}),
  };
}

function patchOf(args: unknown): {
  readonly id: string;
  readonly expectedUpdatedAt?: string;
  readonly patch: {
    readonly title?: string;
    readonly rule?: PriceAlertRule;
    readonly agentSessionIds?: readonly string[] | null;
    readonly workspace?: string | null;
    readonly locale?: 'zh' | 'en' | null;
  };
} {
  const source = recordOf(args);
  if (source === undefined) throw new PriceAlertActionError('bad-args', 'args must be an object');
  const rule = source['rule'] === undefined ? undefined : ruleOf(source['rule']);
  return {
    id: idOf(args),
    ...(expectedOf(args) === undefined ? {} : { expectedUpdatedAt: expectedOf(args) }),
    patch: {
      ...(typeof source['title'] === 'string' ? { title: source['title'] } : {}),
      ...(rule === undefined ? {} : { rule }),
      ...(source['agentSessionIds'] === null
        ? { agentSessionIds: null }
        : targetsOf(source['agentSessionIds']) === undefined
          ? {}
          : { agentSessionIds: targetsOf(source['agentSessionIds']) }),
      ...(source['workspace'] === null ? { workspace: null } : typeof source['workspace'] === 'string' ? { workspace: source['workspace'] } : {}),
      ...(source['locale'] === null ? { locale: null } : source['locale'] === 'zh' || source['locale'] === 'en' ? { locale: source['locale'] } : {}),
    },
  };
}

function actionMeta(name: string, title: string, idempotency: 'pure' | 'mutable'): Pick<InvestAction, 'name' | 'side' | 'class' | 'title' | 'idempotency'> {
  return { name, side: 'host', class: 'headless', title, idempotency };
}

/**
 * 注册 `me.schedule.price-alert.*`。
 * @param registry - 核心动作注册表。
 * @param service - 价格预警服务。
 * @returns 撤销器。
 */
export function registerPriceAlertActions(registry: ActionRegistry, service: PriceAlertService): () => void {
  const disposers: Array<() => void> = [];
  const face = registry as { describe?: (id: string, text: string) => () => void };
  if (typeof face.describe === 'function') {
    disposers.push(face.describe('me.schedule.price-alert', '价格预警:me.schedule.price-alert.*;规则是已收盘 K 线 close 穿线;命中直接写进绑定的 agent 会话(agentSessionIds,空数组只记录);都会写 hits 并发布 mux 事件。收命中用 executor.subscribe {kind:"alerts", key:{alertId?}}(或 executor session 的 subscribe action),不是轮询。'));
  }
  const add = (action: InvestAction): void => { disposers.push(registry.register(action)); };

  add({
    ...actionMeta('me.schedule.price-alert.list', 'List price alerts', 'pure'),
    args: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['active', 'paused', 'error', 'all'] },
        search: { type: 'string' },
      },
      required: [],
    },
    async run(args: unknown): Promise<unknown> {
      const source = recordOf(args) ?? {};
      const status = source['status'];
      const filter: PriceAlertFilter = status === 'active' || status === 'paused' || status === 'error' ? status : 'all';
      return { alerts: service.list(filter, typeof source['search'] === 'string' ? source['search'] : '') };
    },
  });

  add({
    ...actionMeta('me.schedule.price-alert.create', 'Create a price alert', 'mutable'),
    args: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Alert title (1..120 chars)' },
        rule: {
          type: 'object',
          description: '{ venue, ticker, timeframe: 1m|5m|15m|30m|1h（也接受 1/5/15/30/60）, direction: above|below, level }',
        },
        agentSessionIds: { type: 'array', items: { type: 'string' }, description: 'Agent session ids to deliver to; omit → caller session, [] → record only' },
        workspace: { type: 'string' },
        locale: { type: 'string', enum: ['zh', 'en'] },
      },
      required: ['title', 'rule'],
    },
    async run(args: unknown, context?: ActionRunContext): Promise<unknown> {
      return settled(await service.create(createInputOf(args, context)));
    },
  });

  add({
    ...actionMeta('me.schedule.price-alert.update', 'Update a price alert', 'mutable'),
    args: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        expectedUpdatedAt: { type: 'string' },
        title: { type: 'string' },
        rule: { type: 'object' },
        agentSessionIds: { type: ['array', 'null'], items: { type: 'string' }, description: 'Agent session ids; null or [] clears to record only' },
        workspace: { type: ['string', 'null'] },
        locale: { type: ['string', 'null'] },
      },
      required: ['id'],
    },
    async run(args: unknown): Promise<unknown> {
      const { id, expectedUpdatedAt, patch } = patchOf(args);
      return settled(await service.update(id, patch, expectedUpdatedAt));
    },
  });

  add({
    ...actionMeta('me.schedule.price-alert.pause', 'Pause a price alert', 'mutable'),
    args: { type: 'object', properties: { id: { type: 'string' }, expectedUpdatedAt: { type: 'string' } }, required: ['id'] },
    async run(args: unknown): Promise<unknown> {
      return settled(await service.pause(idOf(args), expectedOf(args)));
    },
  });

  add({
    ...actionMeta('me.schedule.price-alert.resume', 'Resume a price alert', 'mutable'),
    args: { type: 'object', properties: { id: { type: 'string' }, expectedUpdatedAt: { type: 'string' } }, required: ['id'] },
    async run(args: unknown): Promise<unknown> {
      return settled(await service.resume(idOf(args), expectedOf(args)));
    },
  });

  add({
    ...actionMeta('me.schedule.price-alert.remove', 'Delete a price alert', 'mutable'),
    args: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    async run(args: unknown): Promise<unknown> {
      return settled(await service.remove(idOf(args)));
    },
  });

  add({
    ...actionMeta('me.schedule.price-alert.lastEvent', 'Read a price alert and its latest hits', 'pure'),
    args: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    async run(args: unknown): Promise<unknown> {
      const id = idOf(args);
      const detail = service.view(id);
      if (detail === undefined) throw new PriceAlertActionError('bad-args', `没有预警 ${id}`);
      return detail;
    },
  });

  return () => {
    for (const dispose of disposers.splice(0).reverse()) {
      try {
        dispose();
      } catch {
        /* 已清理 */
      }
    }
  };
}
