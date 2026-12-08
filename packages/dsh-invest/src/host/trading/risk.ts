/**
 * 风控链：核心硬前置 + 这条 Executor Session 选中的单个规则。
 *
 * 三个安全语义写死在这里：
 *  - 规则返回 allow/deny/ask；`ask` 由规则自己收口；
 *  - 任一策略抛错/超时 → deny（fail closed）；
 *  - `autonomous` 下 ask 转 deny，不会偷偷升级成人审。
 *
 * @module dsh-invest/host/trading/risk
 */

import { instrumentKeyOf, instrumentLabelOf, orderPrice } from '../../shared/trading/index.ts';
import type {
  ApprovalOutcome,
  OrderIntent,
  RiskApprovalRequest,
  RiskDecision,
  RiskLimits,
  RiskRuleConfig,
  ExecutorSessionStatus,
} from '../../shared/trading/index.ts';

/** 一次判定。 */
export interface RiskVerdict {
  readonly decision: RiskDecision;
  readonly code: string;
  readonly detail: string;
  readonly clamp?: { readonly reduceOnly?: true; readonly maxNotional?: number };
}

/** 风控看到的只读快照。 */
export interface RiskInput {
  readonly at: number;
  readonly account: {
    readonly id: string;
    readonly state: 'connected' | 'unauthorized' | 'unreachable' | 'read-only';
    /** 人读的账户名;审批卡片用。旧调用方可以不给。 */
    readonly label?: string;
  };
  readonly executorSession: {
    readonly id: string;
    readonly status: ExecutorSessionStatus;
    /** 人读的 Executor Session 名;审批卡片用。旧调用方可以不给。 */
    readonly name?: string;
    /** 冻结在这条 Executor Session 上的规则 id;审批卡片用。 */
    readonly riskRuleId?: string;
    /** 执行模式;审批卡片用。 */
    readonly execution?: string;
  };
  readonly intent: OrderIntent;
  readonly exposure: {
    readonly positions: ReadonlyArray<{ readonly instrument: import('../../shared/trading/types.ts').OrderInstrumentRef; readonly notional: number }>;
    readonly drawdownPct: number;
    readonly consecutiveLosses: number;
    /** 账户权益；衍生品才有意义。缺省时杠杆上限这条不生效。 */
    readonly equity?: number;
  };
  readonly day: {
    readonly filledNotional: number;
    /** 还挂在交易所、尚未成交的名义；与 filledNotional 一起计入日上限。 */
    readonly openNotional?: number;
    readonly acceptedOrders: number;
    readonly pnl: number;
  };
  readonly market: {
    readonly sourceState: 'ready' | 'degraded' | 'gapped';
    readonly slippageBps: number;
  };
  readonly killSwitch: boolean;
}

/** 插件策略。 */
export interface RiskRule {
  readonly id: string;
  readonly version?: string;
  /** 人读名字；缺省时界面退回 id。 */
  readonly label?: string;
  readonly description?: string;
  /** 内置规则不可被插件覆盖；界面会标出来。 */
  readonly builtin?: true;
  /** 单次判定超时；缺省用订单门的 50ms，插件规则可声明更长的 LLM 预算。 */
  readonly timeoutMs?: number;
  /**
   * 这条规则是否允许无人下单；缺省 true（fail closed）。订单门/界面只读它，
   * 不用规则 id 猜。
   */
  readonly requiresHuman?: boolean;
  evaluate(input: RiskInput, config: RiskRuleConfig): RiskVerdict | Promise<RiskVerdict>;
  /**
   * `evaluate` 返回 `ask` 后由规则自己收口：它可以问人、问审查器或直接拒绝。
   * 返回最终的 allow/deny；没有这个方法的规则 ask 一律 fail closed。
   */
  resolveAsk?(
    input: RiskInput,
    config: RiskRuleConfig,
    context: RiskRuleContext,
  ): RiskVerdict | Promise<RiskVerdict>;
}

/** 规则收口 ask 时可用的宿主能力；由订单门注入，规则不直接 import 服务。 */
export interface RiskRuleContext {
  /** HTTP/UI 队列已经给出的结论；有值时规则不应再问。 */
  readonly approval?: ApprovalOutcome;
  /** agent 回合内请求一次人批。 */
  readonly approve?: (request: RiskApprovalRequest) => Promise<ApprovalOutcome>;
}

/** 完全权限：硬上限仍由这条规则执行，只是不再加人批。 */
/** 注册表。 */
export interface RiskRuleRegistry {
  register(rule: RiskRule): () => void;
  list(): readonly RiskRule[];
}

/** 判定依赖。 */
export interface EvaluateRiskOptions {
  readonly rules: readonly RiskRule[];
  readonly input: RiskInput;
  /** 规则的配置（含硬上限）。 */
  readonly config: RiskRuleConfig;
  readonly timeoutMs?: number;
}

const ALLOW: RiskVerdict = { decision: 'allow', code: 'ok', detail: 'within limits' };

/** 失败判定。 */
function deny(code: string, detail: string): RiskVerdict {
  return { decision: 'deny', code, detail };
}

/** 核心硬前置：不是策略，不可注册/移除。 */
function precondition(input: RiskInput): RiskVerdict | undefined {
  if (input.executorSession.status !== 'running') return deny('session-not-running', `executor session is ${input.executorSession.status}`);
  if (input.killSwitch) return deny('kill-switch', 'kill switch is latched');
  if (input.account.state !== 'connected') return deny('account-unavailable', `account is ${input.account.state}`);
  return undefined;
}

/** 带超时的单策略求值。 */
async function evaluateWithTimeout(rule: RiskRule, input: RiskInput, config: RiskRuleConfig, timeoutMs: number): Promise<RiskVerdict> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('risk rule timeout')), timeoutMs);
  });
  try {
    return await Promise.race([Promise.resolve().then(() => rule.evaluate(input, config)), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * 硬上限检查。它是**规则的可复用实现**，不是恒在链上的核心层：规则自己决定
 * 用不用、用哪份配置。
 * @param input - 只读快照。
 * @param limits - 这条规则配置里的硬上限。
 * @returns 超限的 deny；全部通过时 allow。
 */
export function checkRiskLimits(input: RiskInput, limits: RiskLimits): RiskVerdict {
  const { intent } = input;
  const key = instrumentKeyOf(intent.instrument);
  // 只减仓单必须始终能走：否则达到回撤/亏损上限后无法平仓。
  // 但它只能作用于已有仓位，不能成为绕过所有上限开新仓的后门。
  if (intent.reduceOnly === true) {
    const held = input.exposure.positions.find((position) => instrumentKeyOf(position.instrument) === key);
    if (held === undefined || held.notional <= 0) return deny('reduce-only-no-position', `no position in ${instrumentLabelOf(intent.instrument)}`);
    return ALLOW;
  }
  const notional = intent.notional ?? intent.qty * orderPrice(intent);
  /*
   * 空白名单不是「什么都不许」：它是「不限制标的」，与执行会话创建时
   * `instruments` 的缺省一致；其余上限照常生效。旧行为把空表当成全拒，
   * 结果是从策略继承到空 allowlist 的会话一张单都下不了。
   */
  const allowed = limits.symbolAllowlist.length === 0
    || limits.symbolAllowlist.some((entry) => instrumentKeyOf(entry) === key);
  if (!allowed) {
    const allowedTickers = limits.symbolAllowlist.slice(0, 8).map((entry) => entry.ticker).join(', ');
    const rest = limits.symbolAllowlist.length > 8 ? ` (+${limits.symbolAllowlist.length - 8} more)` : '';
    return deny(
      'symbol-not-allowed',
      `${instrumentLabelOf(intent.instrument)} is not in the allowlist; allowed: ${allowedTickers}${rest}`,
    );
  }
  if (notional > limits.maxOrderNotional) {
    return deny('max-order-notional', `${notional} > ${limits.maxOrderNotional}`);
  }
  /*
   * 挂单也必须计入日名义：否则把一张大单拆成若干张挂着不成交的单，就能绕开
   * maxDailyNotional（每张单只看 maxOrderNotional）。撤单后这部分立即释放。
   */
  const committed = input.day.filledNotional + (input.day.openNotional ?? 0);
  if (committed + notional > limits.maxDailyNotional) {
    return deny('max-daily-notional', `${committed + notional} > ${limits.maxDailyNotional}`);
  }
  if (input.day.acceptedOrders >= limits.maxDailyOrders) {
    return deny('max-daily-orders', `${input.day.acceptedOrders} >= ${limits.maxDailyOrders}`);
  }
  const current = input.exposure.positions
    .filter((position) => instrumentKeyOf(position.instrument) === key)
    .reduce((sum, position) => sum + position.notional, 0);
  if (current + notional > limits.maxPositionNotional) {
    return deny('max-position-notional', `${current + notional} > ${limits.maxPositionNotional}`);
  }
  /*
   * 杠杆上限只在拿到权益时生效：paper/回测没有真实权益，拿现金冒充会让
   * 一个 100 元的 paper 账户被 1 倍杠杆直接判死。
   */
  if (limits.maxLeverage !== undefined && input.exposure.equity !== undefined && input.exposure.equity > 0) {
    const gross = input.exposure.positions.reduce((sum, position) => sum + position.notional, 0)
      + (input.day.openNotional ?? 0);
    if ((gross + notional) / input.exposure.equity > limits.maxLeverage) {
      return deny('max-leverage', `gross ${gross + notional} / equity ${input.exposure.equity} > ${limits.maxLeverage}x`);
    }
  }
  if (input.day.pnl <= -limits.maxDailyLoss) {
    return deny('max-daily-loss', `pnl ${input.day.pnl} <= -${limits.maxDailyLoss}`);
  }
  if (input.exposure.drawdownPct >= limits.maxDrawdownPct) {
    return deny('max-drawdown', `${input.exposure.drawdownPct}% >= ${limits.maxDrawdownPct}%`);
  }
  if (input.exposure.consecutiveLosses >= limits.pauseAfterConsecutiveLosses) {
    return deny('consecutive-losses', `${input.exposure.consecutiveLosses} >= ${limits.pauseAfterConsecutiveLosses}`);
  }
  if (input.market.slippageBps > limits.maxSlippageBps) {
    return deny('max-slippage', `${input.market.slippageBps}bps > ${limits.maxSlippageBps}bps`);
  }
  if (input.market.sourceState !== 'ready') {
    return deny('stale-market-data', `source is ${input.market.sourceState}; only reduceOnly is allowed`);
  }
  return ALLOW;
}

/**
 * 完全权限：不额外问人，但硬上限仍由这条规则自己执行。
 * @returns full-access 规则。
 */
export function createFullAccessRule(): RiskRule {
  return {
    id: 'full-access', label: 'Full access', builtin: true, requiresHuman: false,
    evaluate: (input, config) => checkRiskLimits(input, config.limits),
  };
}

/**
 * 人类审批：硬上限通过后每单 ask；ask 的收口由规则决定（默认走宿主问题面板，
 * 没有 answerer 时回退 approval）。
 * @returns human-approval 规则。
 */
export function createHumanApprovalRule(): RiskRule {
  return {
    id: 'human-approval', label: 'Human approval', builtin: true, requiresHuman: true,
    evaluate: (input, config) => {
      const limited = checkRiskLimits(input, config.limits);
      return limited.decision === 'allow'
        ? { decision: 'ask', code: 'human-approval', detail: 'every order needs human approval' }
        : limited;
    },
    async resolveAsk(input, config, context) {
      const custom = config.approval;
      const spec: RiskApprovalRequest = {
        kind: 'order',
        executorSessionId: input.executorSession.id,
        ...(input.executorSession.name === undefined ? {} : { executorSessionName: input.executorSession.name }),
        ...(input.account.label === undefined ? {} : { accountLabel: input.account.label }),
        ...(input.executorSession.riskRuleId === undefined ? {} : { riskRuleId: input.executorSession.riskRuleId }),
        ...(input.executorSession.execution === undefined ? {} : { execution: input.executorSession.execution }),
        instrument: input.intent.instrument,
        side: input.intent.side,
        qty: input.intent.qty,
        ...(input.intent.notional === undefined ? {} : { notional: input.intent.notional }),
        type: input.intent.type,
        ...(input.intent.type === 'market' ? { referencePrice: input.intent.referencePrice } : { limitPrice: input.intent.limitPrice }),
        ...(custom === undefined ? {} : { ...custom }),
        timeoutMs: custom?.timeoutMs ?? 120_000,
      };
      const outcome = context.approval
        ?? (context.approve === undefined ? 'unavailable' : await context.approve(spec));
      if (outcome === 'allowed-once') return ALLOW;
      return deny(outcome === 'rejected' ? 'approval-rejected' : 'approval-unavailable', `approval is ${outcome}`);
    },
  };
}

/**
 * 求值。
 * @param options - 策略、输入、模式与单策略超时。
 * @returns 最严判定。
 */
export async function evaluateRisk(options: EvaluateRiskOptions): Promise<RiskVerdict> {
  const hard = precondition(options.input);
  if (hard !== undefined) return hard;
  let aggregate: RiskVerdict = ALLOW;
  for (const rule of options.rules) {
    let verdict: RiskVerdict;
    try {
      verdict = await evaluateWithTimeout(rule, options.input, options.config, rule.timeoutMs ?? options.timeoutMs ?? 50);
    } catch {
      return deny('risk-rule-error', `rule ${rule.id} failed or timed out`);
    }
    if (verdict.decision === 'deny') return verdict;
    if (verdict.decision === 'ask') aggregate = verdict;
  }
  return aggregate;
}

/**
 * 造一个策略注册表。
 * @returns 注册表。
 */
export function createRiskRuleRegistry(): RiskRuleRegistry {
  const entries = new Map<string, RiskRule>();
  return {
    register(rule) {
      if (rule.id.trim() === '') throw new Error('risk rule id is empty');
      if (entries.has(rule.id)) throw new Error(`risk rule ${rule.id} already registered`);
      entries.set(rule.id, rule);
      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        if (entries.get(rule.id) === rule) entries.delete(rule.id);
      };
    },
    list() {
      return [...entries.values()];
    },
  };
}
