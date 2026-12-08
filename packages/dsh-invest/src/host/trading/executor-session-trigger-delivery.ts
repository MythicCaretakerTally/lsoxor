// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * trigger/fired 之后把信号交给订阅者。
 *
 * 定义里点名了 `subscriptionKind` / `subscriptionKey` 就投到那里；没点名就是这条
 * 会话的信号通道（dataset `session-signals`）—— agent 订了才收得到，不订 = 不推。
 * 一个 agent 都没连 = no-agent，仍要留痕。
 *
 * 投给 agent 的正文要说人话：哪条会话、哪个标的、穿到哪、触发价多少。
 */

import { SESSION_SIGNALS_DATASET_ID } from '../../shared/invest/session.ts';
import { isKindId, type KindId } from '../../shared/mux/wire.ts';
import type { PublishFrame } from '../mux/session-subscriptions.ts';
import type { TriggerDefinition, TriggerFire, TriggerOutcome } from './executor-session-triggers.ts';

export interface TriggerDeliveryInput {
  readonly sessionId: string;
  readonly definition: TriggerDefinition;
  readonly fire: TriggerFire;
  /** 该执行会话当前连着的 agent。 */
  readonly agents: readonly string[];
  readonly publish: (frame: PublishFrame) => Promise<number>;
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function closeOf(fire: TriggerFire): number | undefined {
  const close = fire.evidence?.['close'];
  return typeof close === 'number' && Number.isFinite(close) ? close : undefined;
}

/** 投递目标：定义点名的 kind+key，或这条会话的信号通道；点名了却写坏 = 不投。 */
function targetOf(input: TriggerDeliveryInput): { kind: KindId; key: unknown } | undefined {
  const kind = input.definition.params['subscriptionKind'];
  const key = input.definition.params['subscriptionKey'];
  if (kind === undefined && key === undefined) {
    // 与 agent 订阅时的 key 形状一致：sessionId 在 params 里，不是顶层。
    return { kind: 'dataset', key: { dataset: SESSION_SIGNALS_DATASET_ID, params: { sessionId: input.sessionId } } };
  }
  if (typeof kind !== 'string' || !isKindId(kind) || key === undefined) return undefined;
  return { kind, key };
}

/** market.pine 的正文：脚本、状态、值与 bar；不带参数矩阵。 */
function pineTextOf(input: TriggerDeliveryInput): string {
  const params = input.definition.params;
  const evidence = input.fire.evidence ?? {};
  const script = textOf(params['scriptId']) ?? 'pine';
  const revision = typeof evidence['scriptRevision'] === 'number' ? ` rev ${String(evidence['scriptRevision'])}` : '';
  const state = evidence['state'] === 'long' ? '多' : evidence['state'] === 'short' ? '空' : '平';
  const value = typeof evidence['value'] === 'number' ? `值 ${String(evidence['value'])}` : undefined;
  const close = typeof evidence['close'] === 'number' ? `收盘 ${String(evidence['close'])}` : undefined;
  const barTime = typeof evidence['barTime'] === 'number' ? `bar ${new Date(evidence['barTime']).toISOString()}` : undefined;
  const detail = [value, close, barTime].filter((one): one is string => one !== undefined).join('，');
  const venue = textOf(params['venue']);
  const ticker = textOf(params['ticker']) ?? '(ticker 未声明)';
  const market = textOf(params['market']);
  const timeframe = textOf(params['timeframe']) ?? '?';
  const where = [venue, ticker, market, timeframe].filter((one): one is string => one !== undefined).join(' ');
  return [
    `${where} · 脚本 ${script}${revision} 转为 ${state}${detail === '' ? '' : `（${detail}）`}`,
    `执行会话 ${input.sessionId} · 触发器 ${input.fire.triggerId} · fire ${input.fire.fireId} · ${new Date(input.fire.at).toISOString()}`,
  ].join('\n');
}

/** 一行结论 + 一行出处：agent 读完就知道该不该动手。 */
function textFor(input: TriggerDeliveryInput): string {
  const params = input.definition.params;
  const instrument = textOf(params['instrument']) ?? '(instrument 未声明)';
  const level = typeof params['level'] === 'number' ? String(params['level']) : undefined;
  const direction = params['direction'] === 'below' ? '下破' : '上破';
  const close = closeOf(input.fire);
  const head = level === undefined ? `${instrument} ${direction}` : `${instrument} ${direction} ${level}`;
  const line = close === undefined ? head : `${head} · 触发价 ${String(close)}`;
  const where = [
    textOf(params['venue']),
    textOf(params['market']),
    textOf(params['timeframe']) === undefined ? undefined : `timeframe=${String(params['timeframe'])}`,
  ].filter((one): one is string => one !== undefined).join(' ');
  return [
    `${line}${where === '' ? '' : `（${where}）`}`,
    `执行会话 ${input.sessionId} · 触发器 ${input.fire.triggerId} · fire ${input.fire.fireId} · ${new Date(input.fire.at).toISOString()}`,
  ].join('\n');
}

export async function deliverTriggerFire(input: TriggerDeliveryInput): Promise<TriggerOutcome> {
  const target = targetOf(input);
  if (target === undefined) return 'held';
  if (input.agents.length === 0) return 'no-agent';
  const params = input.definition.params;
  const evidence = input.fire.evidence ?? {};
  const pine = input.definition.kind === 'market.pine';
  const delivered = await input.publish({
    kind: target.kind,
    key: target.key,
    payload: {
      sessionId: input.sessionId,
      triggerId: input.fire.triggerId,
      fireId: input.fire.fireId,
      at: new Date(input.fire.at).toISOString(),
      channel: params['channel'],
      venue: params['venue'],
      market: params['market'],
      instrument: params['instrument'],
      timeframe: params['timeframe'],
      direction: params['direction'],
      level: params['level'],
      close: closeOf(input.fire),
      ...(pine ? {
        scriptId: params['scriptId'],
        scriptRevision: evidence['scriptRevision'],
        title: params['title'],
        plot: evidence['plot'] ?? params['plot'],
        state: evidence['state'],
        value: evidence['value'],
        barTime: evidence['barTime'],
        ticker: params['ticker'],
      } : {}),
    },
    text: pine ? pineTextOf(input) : textFor(input),
    meta: { asOf: input.fire.at },
    agentSessionIds: input.agents,
  });
  return delivered > 0 ? 'injected' : 'no-agent';
}
