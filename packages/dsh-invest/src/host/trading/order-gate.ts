/**
 * 订单门：Executor Session 前置 → 风控 → 审批 → intent 落盘 → 执行器 → 成交落盘。
 *
 * 它不关心执行器是 paper 还是 testnet/live，只认 `place(intent, account)`。
 * 只有批准的 intent 才落盘，随后才允许执行器看到它。
 *
 * @module dsh-invest/host/trading/order-gate
 */

import type {
  OrderEntryType,
  OrderFill,
  OrderIntent,
  OrderType,
  RestingOrder,
  RiskRuleConfig,
  TimeInForce,
  TradingAccount,
  ExecutorSession,
} from '../../shared/trading/index.ts';
import { orderEntryTypeOf } from '../../shared/trading/index.ts';
import { DEFAULT_RISK_RULE_CONFIG } from '../../shared/trading/index.ts';
import type { ExecutorSessionJournal } from './journal.ts';
import { aggregateFill, restingOrderOf, type OrderRecord } from './order-state.ts';
import { evaluateRisk, type RiskInput, type RiskRule, type RiskRuleContext, type RiskVerdict } from './risk.ts';

/** 执行器最小面。 */
export interface OrderExecutor {
  place(intent: OrderIntent, account: TradingAccount): Promise<unknown>;
  /** 执行语义上的订单类型；缺省只有 limit。 */
  readonly orderTypes?: readonly OrderType[];
  /** 人读的下单类型；缺省回落到 orderTypes。 */
  readonly orderEntryTypes?: readonly OrderEntryType[];
  readonly timeInForces?: readonly TimeInForce[];
  readonly postOnly?: boolean;
}

/** 审批结论。 */
export type ApprovalOutcome = 'allowed-once' | 'rejected' | 'unavailable';

/** 下单输入。 */
export interface PlaceOrderInput {
  readonly account: TradingAccount;
  readonly executorSession: ExecutorSession;
  /** 这条 Executor Session 的规则配置（含硬上限）；Rule 自己决定怎么用。 */
  readonly config?: RiskRuleConfig;
  readonly intent: OrderIntent;
  /** 规则收口 ask 时可用的宿主能力。 */
  readonly riskContext?: RiskRuleContext;
  /** 兼容旧调用/测试的预置结论；新调用由规则自己问。 */
  readonly approval?: ApprovalOutcome;
  readonly requestApproval?: () => Promise<ApprovalOutcome>;
  readonly dryRun?: boolean;
  readonly killSwitch?: boolean;
  readonly exposure?: Partial<RiskInput['exposure']>;
  readonly day?: Partial<RiskInput['day']>;
  readonly market?: Partial<RiskInput['market']>;
}

/** 结果：成交、受理为挂单、或失败。 */
export type OrderResult =
  | { readonly ok: true; readonly fill: unknown; readonly duplicate: boolean; readonly dryRun?: true; readonly verdict?: RiskVerdict }
  | { readonly ok: true; readonly order: RestingOrder; readonly duplicate: boolean; readonly verdict?: RiskVerdict }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** 依赖。 */
export interface OrderGateDeps {
  /** 这条 Executor Session 选中的规则；订单门只跑它，不再附加隐式规则。 */
  readonly rule: RiskRule;
  readonly executor: OrderExecutor;
  readonly journal: ExecutorSessionJournal;
  readonly timeoutMs?: number;
  readonly now?: () => number;
  /** 从 journal 重建的订单状态；同一 clientOrderId 不会二次下单。 */
  readonly orders?: ReadonlyMap<string, OrderRecord>;
}

/** 失败。 */
const EXECUTION_ERROR_CODES: ReadonlySet<string> = new Set([
  'unauthorized', 'not-covered', 'rejected', 'venue-error', 'unknown',
]);

function failure(code: string, message: string): OrderResult {
  return { ok: false, code, message };
}

/**
 * 造一个订单门。
 * @param deps - 策略、执行器、journal。
 * @returns 订单门。
 */
export function createOrderGate(deps: OrderGateDeps) {
  const now = deps.now ?? (() => Date.now());
  const orders = deps.orders ?? new Map<string, OrderRecord>();
  /** 这次门实例里已经问过交易所的单：挂单/成交/未知都以它为准，覆盖 journal 快照。 */
  const outcomes = new Map<string, { fill?: OrderFill; order?: RestingOrder }>();
  const unknowns = new Set<string>();
  const resolved = new Set<string>();

  /**
   * 交易所已受理的部分成交先记成一笔 `fill`，剩下的再记成挂单 —— 这样组合只读
   * `fill` 的那条约定不用改，而挂单里也不会重复计入已成交的数量。
   */
  function fillOfResting(order: RestingOrder): OrderFill | undefined {
    if (order.filledQty <= 0 || (order.filledNotional ?? 0) <= 0) return undefined;
    return {
      clientOrderId: order.clientOrderId,
      ...(order.venueOrderId === undefined ? {} : { venueOrderId: order.venueOrderId }),
      accountId: order.accountId,
      instrument: order.instrument,
      side: order.side,
      qty: order.filledQty,
      price: order.filledPrice ?? order.filledNotional! / order.filledQty,
      notional: order.filledNotional!,
      ...(order.feeNotional === undefined ? {} : { feeNotional: order.feeNotional }),
      at: order.createdAt,
    };
  }

  function riskInput(input: PlaceOrderInput): RiskInput {
    return {
      at: now(),
      account: {
        id: input.account.id,
        state: input.account.state ?? 'connected',
        label: input.account.label,
      },
      executorSession: { id: input.executorSession.id, status: input.executorSession.status, name: input.executorSession.name, riskRuleId: input.executorSession.riskRuleId, execution: input.executorSession.execution.kind },
      intent: input.intent,
      exposure: {
        positions: input.exposure?.positions ?? [],
        drawdownPct: input.exposure?.drawdownPct ?? 0,
        consecutiveLosses: input.exposure?.consecutiveLosses ?? 0,
        ...(input.exposure?.equity === undefined ? {} : { equity: input.exposure.equity }),
      },
      day: {
        filledNotional: input.day?.filledNotional ?? 0,
        ...(input.day?.openNotional === undefined ? {} : { openNotional: input.day.openNotional }),
        acceptedOrders: input.day?.acceptedOrders ?? 0,
        pnl: input.day?.pnl ?? 0,
      },
      market: {
        sourceState: input.market?.sourceState ?? 'ready',
        slippageBps: input.market?.slippageBps ?? 0,
      },
      killSwitch: input.killSwitch ?? false,
    };
  }

  return {
    resolveUnknown(clientOrderId: string): boolean {
      if (resolved.has(clientOrderId)) return false;
      const record = orders.get(clientOrderId);
      if (record !== undefined && (record.status === 'unknown' || record.status === 'intent')) {
        resolved.add(clientOrderId);
        unknowns.delete(clientOrderId);
        return true;
      }
      return unknowns.delete(clientOrderId);
    },

    async place(input: PlaceOrderInput): Promise<OrderResult> {
      if (input.executorSession.status !== 'running') {
        return failure('session-not-running', `executor session is ${input.executorSession.status}`);
      }
      if (input.intent.executorSessionId !== input.executorSession.id || input.intent.accountId !== input.account.id) {
        return failure('bad-args', 'intent does not belong to this executor session/account');
      }
      const local = outcomes.get(input.intent.clientOrderId);
      if (local?.fill !== undefined) return { ok: true, fill: local.fill, duplicate: true };
      if (local?.order !== undefined) return { ok: true, order: local.order, duplicate: true };
      if (unknowns.has(input.intent.clientOrderId)) {
        return failure('order-unknown', 'previous attempt has no outcome; reconcile before retrying');
      }
      const previous = orders.get(input.intent.clientOrderId);
      if (previous !== undefined && !resolved.has(previous.clientOrderId)) {
        if (previous.status === 'filled') {
          return { ok: true, fill: aggregateFill(previous) ?? null, duplicate: true };
        }
        if (previous.status === 'resting' || previous.status === 'partial') {
          const order = previous.resting;
          if (order !== undefined) return { ok: true, order, duplicate: true };
        }
        if (previous.status === 'unknown' || previous.status === 'intent') {
          return failure('order-unknown', 'previous attempt has no outcome; reconcile before retrying');
        }
        // resolved 是人确认过「没成交」的单，允许用同一个 id 重下；其余终态不允许复用。
        if (previous.status !== 'resolved') return failure('order-closed', `order is ${previous.status}`);
      }

      const entryType = orderEntryTypeOf(input.intent);
      const declaredTypes = deps.executor.orderTypes ?? ['limit'];
      const entryTypes = deps.executor.orderEntryTypes ?? [
        ...declaredTypes,
        ...(declaredTypes.includes('limit') ? ['stop-limit', 'take-profit-limit'] as const : []),
      ];
      const marketEntry = entryType === 'market' || entryType === 'notional'
        || ((entryType === 'bracket' || entryType === 'oto') && input.intent.type === 'market');
      if (marketEntry) {
        if (input.executorSession.execution.kind === 'live' || input.account.mode === 'live') {
          return failure('market-not-allowed-live', 'live accounts only accept limit orders');
        }
        if (!entryTypes.includes(entryType)) {
          return entryType === 'market'
            ? failure('market-not-supported', 'executor does not advertise market orders')
            : failure('order-type-not-supported', `executor does not advertise ${entryType} orders`);
        }
      } else if (!entryTypes.includes(entryType)) {
        return failure('order-type-not-supported', `executor does not advertise ${entryType}`);
      }
      if (input.intent.postOnly === true && deps.executor.postOnly !== true) {
        return failure('post-only-not-supported', 'executor does not advertise post-only');
      }
      if (input.intent.postOnly === true && (input.intent.type !== 'limit' || (input.intent.stopPrice ?? 0) > 0 || input.intent.trailingStop !== undefined)) {
        return failure('post-only-requires-limit', 'post-only is only valid on plain limit orders');
      }
      const timeInForce = input.intent.timeInForce;
      if (timeInForce !== undefined && !(deps.executor.timeInForces ?? ['GTC']).includes(timeInForce)) {
        return failure('tif-not-supported', `executor does not advertise ${timeInForce}`);
      }

      const snapshot = riskInput(input);
      const config = input.config ?? DEFAULT_RISK_RULE_CONFIG;
      const riskContext: RiskRuleContext = input.riskContext ?? {
        ...(input.approval === undefined ? {} : { approval: input.approval }),
        ...(input.requestApproval === undefined ? {} : { approve: async () => await input.requestApproval!() }),
      };
      let verdict = await evaluateRisk({
        rules: [deps.rule],
        input: snapshot,
        config,
        ...(deps.timeoutMs === undefined ? {} : { timeoutMs: deps.timeoutMs }),
      });
      if (verdict.decision === 'deny') {
        return failure(verdict.code, verdict.detail);
      }
      if (input.dryRun === true) {
        return { ok: true, fill: null, duplicate: false, dryRun: true, verdict };
      }
      /*
       * ask 由规则自己收口：它可以问人、问审查器、直接拒。门不知道规则 id，
       * 也不替规则决定审批通道；没有 resolveAsk 的 ask 一律 fail closed。
       */
      if (verdict.decision === 'ask') {
        if (deps.rule.resolveAsk === undefined) {
          const legacy = input.approval ?? 'unavailable';
          if (legacy === 'allowed-once') {
            verdict = { decision: 'allow', code: 'ok', detail: 'legacy approval' };
          } else {
            const code = legacy === 'rejected' ? 'approval-rejected' : 'approval-unavailable';
            return failure(code, `approval is ${legacy}`);
          }
        } else try {
          const resolved = await deps.rule.resolveAsk(snapshot, config, riskContext);
          if (resolved.decision === 'allow') {
            verdict = resolved;
          } else {
            return failure(resolved.code, resolved.detail);
          }
        } catch (error) {
          return failure('approval-unavailable', error instanceof Error ? error.message : 'approval failed');
        }
      }

      await deps.journal.append('transactions', { type: 'intent', intent: input.intent, verdict });
      let outcome: unknown;
      try {
        outcome = await deps.executor.place(input.intent, input.account);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'execution-failed';
        /*
         * 执行面错误码是封闭集合（unauthorized / not-covered / rejected /
         * venue-error / unknown）。provider 把私有串放在 message 里、封闭码放在
         * `error.code`；这里优先读 code，不能拿 message 当码 —— 否则客户端会
         * 收到 `binance-credentials-missing` 这种第二套码表。
         */
        const raw = (error as { readonly code?: unknown } | null)?.code;
        const closed = typeof raw === 'string' && EXECUTION_ERROR_CODES.has(raw) ? raw : undefined;
        /*
         * 网络层失败不等于交易所拒绝：请求可能已经到了交易所。把它记成 unknown，
         * 保留 clientOrderId，重启/重试时先对账，绝不自动重发。
         */
        if (/fetch failed|network|timeout|timed out|econn|etimedout|aborted|socket/i.test(message)) {
          await deps.journal.append('transactions', { type: 'order-unknown', intent: input.intent, error: message });
          unknowns.add(input.intent.clientOrderId);
          return failure('order-unknown', message);
        }
        return failure(closed ?? message, message);
      }
      const resting = restingOrderOf(outcome);
      if (resting !== undefined) {
        const partial = fillOfResting(resting);
        if (partial !== undefined) await deps.journal.append('transactions', { type: 'fill', fill: partial });
        await deps.journal.append('transactions', { type: 'order-accepted', intent: input.intent, order: resting });
        outcomes.set(resting.clientOrderId, { order: resting });
        return { ok: true, order: resting, duplicate: false };
      }
      await deps.journal.append('transactions', { type: 'fill', fill: outcome });
      outcomes.set(input.intent.clientOrderId, { fill: outcome as OrderFill });
      return { ok: true, fill: outcome, duplicate: false };
    },
  };
}
