// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import type { ActionCall, ActionDescriptor, OwnAction, PendingExecutorEvent } from 'dsh-invest-executor';
import type { ExecutorEvent } from 'dsh-invest-executor-session-format';
import { canonicalTimeframe } from '../../shared/market/time.ts';

/** 规格里的四种世界源；未知 kind 在 action 层拒绝，不写 defined。 */
export const TRIGGER_KINDS = ['market.pine', 'market.watch', 'financial.event', 'external.webhook'] as const;
export type TriggerKind = (typeof TRIGGER_KINDS)[number];

/** 触发器的定义与预算/冷却都放在 params 里，和世界源自己的参数同处。 */
export interface TriggerDefinition {
  readonly kind: TriggerKind;
  readonly params: Readonly<Record<string, unknown>>;
}

/** `market.pine` 规整后的参数；timeframe/plot 已在 define 时固定。 */
export interface PineTriggerParams {
  readonly scriptId: string;
  readonly title?: string;
  readonly venue: string;
  readonly ticker: string;
  readonly market?: string;
  readonly timeframe: string;
  readonly plot: string;
  readonly session?: 'regular' | 'extended';
  readonly subscriptionKind?: string;
  readonly subscriptionKey?: unknown;
  readonly cooldownMs?: number;
  readonly maxFiresPerDay?: number;
}

export type PineParamsResult =
  | { readonly ok: true; readonly params: PineTriggerParams }
  | { readonly ok: false; readonly code: 'bad-args' | 'bad-timeframe' | 'bad-plot'; readonly message: string };

function nonEmpty(value: unknown, max = 200): string | undefined {
  return typeof value === 'string' && value !== '' && value.length <= max ? value : undefined;
}

function optionalNumber(value: unknown, name: string): { ok: true; value?: number } | { ok: false; message: string } {
  if (value === undefined) return { ok: true };
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return { ok: false, message: `${name} must be a non-negative number` };
  }
  return { ok: true, value };
}

/**
 * 规整 market.pine 的 params：必填身份、周期/plot 默认值、冷却/预算。
 *
 * 脚本存在性由 host 先查；这里只处理形状与默认值，不碰日志。
 * @param raw - action 给的 params。
 * @param script - 被引用的脚本（取 timeframe/plot 默认值）。
 * @returns 规整后的参数或可读的失败码。
 */
export function normalizePineParams(
  raw: Readonly<Record<string, unknown>>,
  script: { readonly timeframe: string; readonly plot: string; readonly title?: string },
): PineParamsResult {
  const scriptId = nonEmpty(raw['scriptId'], 64);
  const venue = nonEmpty(raw['venue']);
  const ticker = nonEmpty(raw['ticker']);
  if (scriptId === undefined || venue === undefined || ticker === undefined) {
    return { ok: false, code: 'bad-args', message: 'market.pine requires scriptId, venue and ticker' };
  }
  const marketRaw = raw['market'];
  const market = marketRaw === undefined ? undefined : nonEmpty(marketRaw);
  if (marketRaw !== undefined && market === undefined) {
    return { ok: false, code: 'bad-args', message: 'market must be a non-empty string' };
  }
  const timeframe = raw['timeframe'] === undefined ? script.timeframe : nonEmpty(raw['timeframe'], 16);
  const normalizedTimeframe = timeframe === undefined ? undefined : canonicalTimeframe(timeframe);
  if (normalizedTimeframe === undefined) {
    return { ok: false, code: 'bad-timeframe', message: 'timeframe 不是合法的契约周期（例如 1m / 5m / 1h / 1d / 1y）' };
  }
  const plot = raw['plot'] === undefined ? script.plot : nonEmpty(raw['plot'], 64);
  if (plot === undefined) return { ok: false, code: 'bad-plot', message: 'plot must be a non-empty string of at most 64 characters' };
  const sessionRaw = raw['session'];
  if (sessionRaw !== undefined && sessionRaw !== 'regular' && sessionRaw !== 'extended') {
    return { ok: false, code: 'bad-args', message: 'session 只能是 regular 或 extended' };
  }
  const subscriptionKindRaw = raw['subscriptionKind'];
  const subscriptionKind = subscriptionKindRaw === undefined ? undefined : nonEmpty(subscriptionKindRaw);
  if (subscriptionKindRaw !== undefined && subscriptionKind === undefined) {
    return { ok: false, code: 'bad-args', message: 'subscriptionKind must be a non-empty string' };
  }
  const cooldown = optionalNumber(raw['cooldownMs'], 'cooldownMs');
  if (!cooldown.ok) return { ok: false, code: 'bad-args', message: cooldown.message };
  const budget = optionalNumber(raw['maxFiresPerDay'], 'maxFiresPerDay');
  if (!budget.ok) return { ok: false, code: 'bad-args', message: budget.message };
  return {
    ok: true,
    params: {
      scriptId,
      ...(script.title === undefined ? {} : { title: script.title }),
      venue,
      ticker,
      ...(market === undefined ? {} : { market }),
      timeframe: normalizedTimeframe,
      plot,
      ...(sessionRaw === undefined ? {} : { session: sessionRaw as 'regular' | 'extended' }),
      ...(subscriptionKind === undefined ? {} : { subscriptionKind }),
      ...(raw['subscriptionKey'] === undefined ? {} : { subscriptionKey: raw['subscriptionKey'] }),
      ...(cooldown.value === undefined ? {} : { cooldownMs: cooldown.value }),
      ...(budget.value === undefined ? {} : { maxFiresPerDay: budget.value }),
    },
  };
}

export interface TriggerFire {
  readonly triggerId: string;
  readonly fireId: string;
  readonly occurrenceKey: string;
  readonly at: number;
  readonly generation: number;
  /** 世界说过什么（穿价时的收盘价等）；投递要把它带给 agent。 */
  readonly evidence?: Readonly<Record<string, unknown>>;
}

export interface TriggerState {
  readonly triggerId: string;
  readonly definition?: TriggerDefinition;
  readonly armed: boolean;
  /** rebased 次数；fireId 的 generation 部分，换脚本/重启都换新号。 */
  readonly generation: number;
  readonly fired: readonly TriggerFire[];
  readonly lastFiredAt?: number;
  readonly closed: boolean;
}

export interface TriggerPort {
  define(input: { triggerId?: string; kind: TriggerKind; params: Readonly<Record<string, unknown>> }): Promise<{ triggerId: string }>;
  arm(triggerId: string): Promise<boolean>;
  disarm(triggerId: string): Promise<boolean>;
}

function dataOf(event: { readonly data: unknown }): Record<string, unknown> | undefined {
  const data = event.data;
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return undefined;
  return data as Record<string, unknown>;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function plain(value: unknown): Readonly<Record<string, unknown>> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null
    ? value as Record<string, unknown>
    : undefined;
}

/** FNV-1a 32 位；只要求确定性、跨进程一致，不是密码学哈希。 */
function hash(textValue: string): string {
  let hashValue = 0x811c9dc5;
  for (let index = 0; index < textValue.length; index += 1) {
    hashValue ^= textValue.charCodeAt(index);
    hashValue = Math.imul(hashValue, 0x01000193) >>> 0;
  }
  return hashValue.toString(16).padStart(8, '0');
}

/** `fireId = hash(triggerId, occurrenceKey, generation)`；同一次行情重放得到同一号。 */
export function fireIdOf(triggerId: string, occurrenceKey: string, generation: number): string {
  return `tf_${hash(`${triggerId}\u0000${occurrenceKey}\u0000${String(generation)}`)}`;
}

/** 从日志折叠触发器状态；没有 defined 的 triggerId 不会凭空出现。 */
export function foldTriggers(events: readonly ExecutorEvent[]): Map<string, TriggerState> {
  const states = new Map<string, TriggerState>();
  for (const event of events) {
    const data = dataOf(event);
    if (data === undefined) continue;
    if (event.type === 'trigger/rejected') continue;
    const triggerId = text(data['triggerId']);
    if (event.type === 'trigger/defined') {
      const definition = plain(data['definition']);
      const kind = definition === undefined ? undefined : text(definition['kind']);
      const params = definition === undefined ? undefined : plain(definition['params']);
      if (triggerId === undefined || kind === undefined || !(TRIGGER_KINDS as readonly string[]).includes(kind) || params === undefined) continue;
      states.set(triggerId, {
        triggerId,
        definition: { kind: kind as TriggerKind, params },
        armed: false,
        generation: 0,
        fired: [],
        closed: false,
      });
      continue;
    }
    if (triggerId === undefined) continue;
    const current = states.get(triggerId);
    if (current === undefined) continue;
    if (event.type === 'trigger/armed') {
      states.set(triggerId, { ...current, armed: true });
    } else if (event.type === 'trigger/disarmed') {
      states.set(triggerId, { ...current, armed: false });
    } else if (event.type === 'trigger/rebased') {
      states.set(triggerId, { ...current, generation: current.generation + 1 });
    } else if (event.type === 'trigger/closed') {
      // closed 是「这一次 fired 的终局」，不是触发器终态；armed 保持不变。
      continue;
    } else if (event.type === 'trigger/fired') {
      const fireId = text(data['fireId']);
      const occurrenceKey = text(data['occurrenceKey']);
      if (fireId === undefined || occurrenceKey === undefined) continue;
      states.set(triggerId, {
        ...current,
        fired: [...current.fired, {
          triggerId, fireId, occurrenceKey, at: event.at, generation: current.generation,
        }],
        lastFiredAt: event.at,
      });
    }
  }
  return states;
}

function paramNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function dayOf(at: number): number {
  return Math.floor(at / 86_400_000);
}

/**
 * 冷却/预算/未 armed 的拒绝理由；undefined = 可以 fire。
 * 预算与冷却都从日志的 fired 行重新算，重启后不用内存 Map。
 */
export function suppressionOf(state: TriggerState, at: number): string | undefined {
  if (state.closed) return 'closed';
  if (!state.armed) return 'disarmed';
  const params = state.definition?.params ?? {};
  const cooldown = paramNumber(params['cooldownMs']);
  if (cooldown !== undefined && cooldown > 0 && state.lastFiredAt !== undefined
    && at < state.lastFiredAt + cooldown) {
    return 'cooldown';
  }
  const budget = paramNumber(params['maxFiresPerDay']);
  if (budget !== undefined && budget > 0) {
    const day = dayOf(at);
    const count = state.fired.filter((fire) => dayOf(fire.at) === day).length;
    if (count >= budget) return 'budget';
  }
  return undefined;
}

function rejected(code: string, message: string): { status: 'rejected'; data: unknown } {
  return { status: 'rejected', data: { code, message } };
}

function argsOf(call: ActionCall): Record<string, unknown> | undefined {
  return plain(call.args);
}

/**
 * 一条触发器的参数契约。世界里每种 kind 的 params 都不一样，动作面必须点名，
 * 否则 agent 只能读代码或先犯错再改。
 */
const DEFINE_SCHEMA: ActionDescriptor['inputSchema'] = Object.freeze({
  type: 'object',
  required: ['kind', 'params'],
  properties: {
    triggerId: { type: 'string', minLength: 1 },
    kind: { type: 'string', enum: [...TRIGGER_KINDS], description: '触发器种类；params 的形状由它决定' },
    params: {
      description: '按 kind 选择对应的参数；market.watch 与 market.pine 有固定契约',
      oneOf: [
        {
          type: 'object',
          description: 'market.watch：收盘价穿过 level 时 fire',
          required: ['channel', 'venue', 'instrument', 'level', 'direction'],
          properties: {
            channel: { type: 'string', enum: ['price-cross'] },
            venue: { type: 'string', description: '数据源 id，例如 binance' },
            instrument: { type: 'string', description: '行情面标的 key，例如 binance:linear-usdt:NVDA/USDT:USDT' },
            timeframe: { type: 'string', description: '只在这一档频率上判，接受 N+单位（例如 1h / 15m / 1d）与 Vela 写法（例如 60 / D）；缺省不筛' },
            level: { type: 'number' },
            direction: { type: 'string', enum: ['above', 'below'] },
            subscriptionKind: { type: 'string', description: '投递到哪条通道；缺省用会话信号通道' },
            subscriptionKey: { description: '与 subscriptionKind 配套的 key' },
          },
          examples: [{
            channel: 'price-cross',
            venue: 'binance',
            instrument: 'binance:linear-usdt:NVDA/USDT:USDT',
            timeframe: '1h',
            level: 142.8,
            direction: 'above',
          }],
        },
        {
          type: 'object',
          description: 'market.pine：在收盘 bar 上跑会话脚本，状态切换时 fire',
          required: ['scriptId', 'venue', 'ticker'],
          properties: {
            scriptId: { type: 'string', description: '会话内脚本 id；先用 script.list 查' },
            venue: { type: 'string', description: '数据源 id，例如 binance' },
            ticker: { type: 'string', description: '行情面的 ticker，例如 BTC/USDT；不是交易所代码' },
            market: { type: 'string', description: '多市场 venue 必填，例如 linear-usdt' },
            timeframe: { type: 'string', description: '周期，接受 N+单位（例如 1h / 1d）与 Vela 写法（例如 60 / D）；缺省用脚本的默认周期' },
            plot: { type: 'string', description: '取哪条 plot；缺省用脚本的默认 plot' },
            session: { type: 'string', enum: ['regular', 'extended'] },
            subscriptionKind: { type: 'string', description: '投递到哪条通道；缺省用会话信号通道' },
            subscriptionKey: { description: '与 subscriptionKind 配套的 key' },
            cooldownMs: { type: 'number', description: '两次 fire 的最小间隔（毫秒）' },
            maxFiresPerDay: { type: 'number', description: '每天最多 fire 几次' },
          },
          examples: [{
            scriptId: 'btc-breakout', venue: 'binance', ticker: 'BTC/USDT',
            market: 'linear-usdt', timeframe: '1h', plot: 'signal',
          }],
        },
        { type: 'object', description: 'financial.event / external.webhook：参数由对应世界源自己定义' },
      ],
    },
  },
});

const ID_SCHEMA: ActionDescriptor['inputSchema'] = Object.freeze({
  type: 'object',
  required: ['triggerId'],
  properties: { triggerId: { type: 'string', minLength: 1 } },
});

/** 三个 compose 自有动作；世界源的求值不在这里，它只维护定义与开关。 */
export function createTriggerActions(port: TriggerPort): OwnAction[] {
  return [
    {
      descriptor: {
        name: 'trigger.define', owner: 'compose', riskClass: 'write', inputSchema: DEFINE_SCHEMA,
        examples: [{
          kind: 'market.watch',
          params: {
            channel: 'price-cross', venue: 'binance',
            instrument: 'binance:linear-usdt:NVDA/USDT:USDT',
            timeframe: '1h', level: 142.8, direction: 'above',
          },
        }, {
          kind: 'market.pine',
          params: {
            scriptId: 'btc-breakout', venue: 'binance', ticker: 'BTC/USDT',
            market: 'linear-usdt', timeframe: '1h', plot: 'signal',
          },
        }],
        returns: { type: 'object', properties: { triggerId: { type: 'string' } } },
        errors: ['bad-args', 'bad-kind', 'duplicate-trigger', 'script-missing', 'bad-timeframe', 'bad-plot'],
      },
      async execute(call) {
        const args = argsOf(call);
        if (args === undefined) return rejected('bad-args', 'trigger.define args must be a plain object');
        const kind = args['kind'];
        if (typeof kind !== 'string' || !(TRIGGER_KINDS as readonly string[]).includes(kind)) {
          return rejected('bad-kind', TRIGGER_KINDS.join('|'));
        }
        const params = plain(args['params']);
        if (params === undefined) return rejected('bad-args', 'params must be a plain object');
        const triggerId = args['triggerId'];
        if (triggerId !== undefined && (typeof triggerId !== 'string' || triggerId === '')) {
          return rejected('bad-args', 'triggerId must be a non-empty string');
        }
        const defined = await port.define({
          ...(triggerId === undefined ? {} : { triggerId }),
          kind: kind as TriggerKind,
          params,
        });
        return { status: 'accepted', data: defined };
      },
    },
    {
      descriptor: {
        name: 'trigger.arm', owner: 'compose', riskClass: 'write', inputSchema: ID_SCHEMA,
        examples: [{ triggerId: 'trg_xxx' }],
        returns: { type: 'object', properties: { triggerId: { type: 'string' }, armed: { type: 'boolean' } } },
        errors: ['bad-args', 'unknown-trigger', 'script-missing'],
      },
      async execute(call) {
        const args = argsOf(call);
        const triggerId = args?.['triggerId'];
        if (typeof triggerId !== 'string' || triggerId === '') return rejected('bad-args', 'triggerId is required');
        const ok = await port.arm(triggerId);
        return ok ? { status: 'accepted', data: { triggerId } } : rejected('unknown-trigger', triggerId);
      },
    },
    {
      descriptor: {
        name: 'trigger.disarm', owner: 'compose', riskClass: 'write', inputSchema: ID_SCHEMA,
        examples: [{ triggerId: 'trg_xxx' }],
        returns: { type: 'object', properties: { triggerId: { type: 'string' }, armed: { type: 'boolean' } } },
        errors: ['bad-args', 'unknown-trigger'],
      },
      async execute(call) {
        const args = argsOf(call);
        const triggerId = args?.['triggerId'];
        if (typeof triggerId !== 'string' || triggerId === '') return rejected('bad-args', 'triggerId is required');
        const ok = await port.disarm(triggerId);
        return ok ? { status: 'accepted', data: { triggerId } } : rejected('unknown-trigger', triggerId);
      },
    },
  ];
}

/** 写事件用的最小形状；port 实现由宿主提供（它才知道 handle 与 append）。 */
export function triggerDefined(triggerId: string, definition: TriggerDefinition): PendingExecutorEvent {
  return { v: 2, type: 'trigger/defined', data: { triggerId, definition } };
}

export type TriggerOutcome = 'injected' | 'held' | 'no-agent' | 'expired';

export interface TriggerFireResult {
  readonly fired: boolean;
  readonly fireId?: string;
  readonly outcome?: TriggerOutcome;
  readonly reason?: string;
}

export type FireDecision =
  | { readonly kind: 'rejected'; readonly reason: string }
  | { readonly kind: 'suppressed'; readonly reason: string }
  | { readonly kind: 'duplicate'; readonly fireId: string }
  | { readonly kind: 'fired'; readonly fire: TriggerFire };

/**
 * 一次 fire 的准入：未定义/未 armed/冷却/预算/重复都给出明确理由，
 * 只有 `fired` 才允许写 `trigger/fired`。
 */
export function decideFire(
  state: TriggerState | undefined,
  input: { readonly triggerId: string; readonly occurrenceKey: string; readonly at: number },
): FireDecision {
  if (state === undefined || state.definition === undefined) {
    return { kind: 'rejected', reason: 'unknown-trigger' };
  }
  const suppressed = suppressionOf(state, input.at);
  if (suppressed !== undefined) return { kind: 'suppressed', reason: suppressed };
  const fireId = fireIdOf(input.triggerId, input.occurrenceKey, state.generation);
  if (state.fired.some((fire) => fire.fireId === fireId)) return { kind: 'duplicate', fireId };
  return {
    kind: 'fired',
    fire: { triggerId: input.triggerId, fireId, occurrenceKey: input.occurrenceKey, at: input.at, generation: state.generation },
  };
}

export interface WatchBar {
  readonly venue: string;
  readonly instrument: string;
  readonly timeframe: string;
  readonly close: number;
  readonly toTime: number;
}

export interface WatchFire {
  readonly triggerId: string;
  readonly occurrenceKey: string;
  readonly evidence: Readonly<Record<string, unknown>>;
}

/**
 * market.watch 的 price-cross：只在 close 穿过 level 的那一根 bar 上 fire。
 * previous 由调用方跨 tick 保留；第一根只播种。
 */
export function marketWatchFires(
  states: Iterable<TriggerState>,
  bars: readonly WatchBar[],
  previous: Map<string, number>,
): readonly WatchFire[] {
  const fires: WatchFire[] = [];
  for (const bar of bars) {
    const key = `${bar.venue}\u0000${bar.instrument}\u0000${bar.timeframe}`;
    const prior = previous.get(key);
    previous.set(key, bar.close);
    if (prior === undefined) continue;
    for (const state of states) {
      if (!state.armed || state.definition?.kind !== 'market.watch') continue;
      const params = state.definition.params;
      if (params['channel'] !== 'price-cross') continue;
      if (params['venue'] !== bar.venue || params['instrument'] !== bar.instrument) continue;
      const wanted = params['timeframe'];
      if (wanted !== undefined) {
        if (typeof wanted !== 'string') continue;
        const wantedCanonical = canonicalTimeframe(wanted);
        if (wantedCanonical === undefined || wantedCanonical !== canonicalTimeframe(bar.timeframe)) continue;
      }
      const level = params['level'];
      const direction = params['direction'];
      if (typeof level !== 'number' || !Number.isFinite(level)) continue;
      if (direction !== 'above' && direction !== 'below') continue;
      const crossed = direction === 'above'
        ? prior < level && bar.close >= level
        : prior > level && bar.close <= level;
      if (!crossed) continue;
      fires.push({
        triggerId: state.triggerId,
        occurrenceKey: `${bar.instrument}:${String(bar.toTime)}`,
        evidence: { close: bar.close, level, direction },
      });
    }
  }
  return fires;
}
