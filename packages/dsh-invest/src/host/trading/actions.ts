// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 交易动作：`account.*` / `strategy.*` / `portfolio.*` / `allocation.*` / `risk.*`。
 * 执行会话与下单走 `executor.*`（见 `executor-actions.ts`）。
 *
 * 全部动作进同一个 `invest_action` 工具，**没有人类专属动作**：界面能做的，agent
 * 都能做。唯一保留的边界是「谁的所有物」——会话只对自己创建的 Executor Session 有写权限
 * （`operatorFailure`），那是防跨会话串扰，不是防 agent。
 *
 * @module dsh-invest/host/trading/actions
 */

import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { ActionRunContext } from '../../shared/actions.ts';
import type { ActionRegistry } from '../../shared/actions/registry.ts';
import { optionalEnum, optionalInteger, optionalText } from '../actions/inputs.ts';
import {
  parseAccount,
  parseAllocation,
  parseStrategy,
  slugOf,
  type Allocation,
  type RiskApprovalRequest,
  type ApprovalOutcome,
  type Strategy,
  type PortfolioView,
} from '../../shared/trading/index.ts';
import { probeEgressIp } from './egress.ts';
import { StrategyInUseError, type TradingRuntime } from './runtime.ts';
import { RECONCILE_POLICIES } from './reconcile-policy.ts';
import { executorSessionViewOf } from './reveal.ts';
import type { CredentialValues } from './credentials.ts';

/**
 * 工具参数里的凭据对象收窄成 `CredentialValues`。
 *
 * 只收字符串值：数字/对象混进来会被执行器当成"有这个字段但值不对"，
 * 与其让它在 fetch 里变成一个 `[object Object]`，不如在这里丢掉。
 * @param raw - 工具参数里的 `credentials`。
 * @returns 凭据字典；没有或形状不对时 undefined。
 */
function secretValuesOf(raw: unknown): CredentialValues | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string' && value !== '') values[key] = value;
  }
  return Object.keys(values).length === 0 ? undefined : values;
}

/** 策略/账户 slug 的合法形状（与 `parseStrategy` 同一条规则）。 */
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{2,48}$/;

/**
 * 白名单一项的结构化字段。
 *
 * 不收 `VENUE:TICKER` / `MARKET:TICKER` 这类拼好的串：比较与落盘都按 venue、
 * market、ticker 三个字段走。
 */
const INSTRUMENT_ARGS = {
  type: 'object', required: ['venue', 'ticker'],
  properties: {
    venue: { type: 'string', description: '交易场馆（数据源 / 交易所 id），如 binance' },
    ticker: { type: 'string', description: '源侧代码，不含场馆或市场前缀' },
    market: { type: 'string', description: '规范市场键（spot / linear-usdt / …）；单市场场馆可省略' },
  },
} as const;

/** 策略的 `riskRuleConfig.limits` 入参；白名单必须给结构化的标的。 */
const RISK_RULE_CONFIG_ARGS = {
  type: 'object',
  properties: {
    limits: {
      type: 'object',
      properties: {
        maxOrderNotional: { type: 'number' },
        maxDailyNotional: { type: 'number' },
        maxDailyOrders: { type: 'number' },
        maxPositionNotional: { type: 'number' },
        maxLeverage: { type: 'number' },
        reduceOnlyWhenStale: { type: 'boolean' },
        maxDailyLoss: { type: 'number' },
        maxDrawdownPct: { type: 'number' },
        pauseAfterConsecutiveLosses: { type: 'number' },
        maxSlippageBps: { type: 'number' },
        symbolAllowlist: {
          type: 'array',
          description: '允许交易的标的；空表 = 不限制。每项用结构化字段，不要拼 venue:ticker。',
          items: INSTRUMENT_ARGS,
        },
      },
    },
  },
} as const;

/**
 * 从名字生成 slug；生成不出来返回 undefined（不抛）。
 *
 * `slugOf` 对「全是中文/emoji」的名字会抛 `slug is empty` —— 在动作层那会变成一条
 * 看不出哪里错的 `script-error`。这里把「转写不出来」与「slug 不合法」分开表达。
 * @param name - 名字。
 * @returns 合法 slug 或 undefined。
 */
function safeSlug(name: string): string | undefined {
  try {
    const slug = slugOf(name);
    return SLUG_PATTERN.test(slug) ? slug : undefined;
  } catch {
    return undefined;
  }
}

/** 运行时解析器。 */
export type RuntimeFor = (context?: ActionRunContext) => TradingRuntime | Promise<TradingRuntime>;

export type ApprovalBroker = (
  request: RiskApprovalRequest,
  context?: ActionRunContext,
) => Promise<ApprovalOutcome>;

/** 注册选项。 */
export interface TradingActionOptions {
  /** 出口 IP 探测用的出站实现（测试注入；缺省全局 fetch）。 */
  readonly fetchImpl?: typeof fetch;
  /**
   * 一个会话是否还活着（宿主 `ctx.sessions` 能回答）。
   *
   * 只用来决定「策略被占」这条失败该说成哪一种：会话已经结束 → 可以问人要不要接管；
   * 还开着 → 不要抢。省略（或返回 undefined）时如实说「无法判断」，**不猜**。
   */
  readonly sessionAlive?: (sessionId: string) => boolean | undefined;
}

/**
 * 策略摘要行:够模型认出是哪条、挂在哪;风控配置与白名单走 `strategy.status`。
 * @param strategy - 完整策略。
 * @returns 可序列化的一行。
 */
function strategySummaryOf(strategy: Strategy): Record<string, unknown> {
  return {
    id: strategy.id,
    slug: strategy.slug,
    name: strategy.name,
    ...(strategy.riskRuleId === undefined ? {} : { riskRuleId: strategy.riskRuleId }),
    ...(strategy.attachedSessionId === undefined ? {} : { attachedSessionId: strategy.attachedSessionId }),
    updatedAt: strategy.updatedAt,
    symbolCount: strategy.riskRuleConfig?.limits.symbolAllowlist?.length ?? 0,
  };
}

/** 执行器注册表里的一行。 */
type ExecutorInfo = ReturnType<TradingRuntime['executors']['list']>[number];

/** 执行器摘要行。 */
function executorSummaryOf(executor: ExecutorInfo): Record<string, unknown> {
  return {
    id: executor.id,
    modes: [...executor.modes],
    ...(executor.venue === undefined ? {} : { venue: executor.venue }),
    ...(executor.marketType === undefined ? {} : { marketType: executor.marketType }),
    ...(executor.accountKind === undefined ? {} : { accountKind: executor.accountKind }),
  };
}

/** 执行器完整行（建账户时要照它问凭据字段）。 */
function executorFullOf(executor: ExecutorInfo): Record<string, unknown> {
  return {
    id: executor.id,
    modes: [...executor.modes],
    orderTypes: [...(executor.orderTypes ?? ['limit'])],
    orderEntryTypes: [...(executor.orderEntryTypes ?? executor.orderTypes ?? ['limit'])],
    timeInForces: [...(executor.timeInForces ?? ['GTC'])],
    postOnly: executor.postOnly === true,
    ...(executor.market === undefined ? {} : { market: executor.market }),
    ...(executor.venue === undefined ? {} : { venue: executor.venue }),
    ...(executor.marketType === undefined ? {} : { marketType: executor.marketType }),
    ...(executor.timeframe === undefined ? {} : { timeframe: executor.timeframe }),
    ...(executor.settleCurrency === undefined ? {} : { settleCurrency: executor.settleCurrency }),
    ...(executor.accountKind === undefined ? {} : { accountKind: executor.accountKind }),
    ...(executor.supportsLeverage === undefined ? {} : { supportsLeverage: executor.supportsLeverage }),
    ...(executor.maxLeverage === undefined ? {} : { maxLeverage: executor.maxLeverage }),
    ...(executor.supportsShort === undefined ? {} : { supportsShort: executor.supportsShort }),
    ...(executor.fees === undefined ? {} : { fees: executor.fees }),
    ...(executor.lotSize === undefined ? {} : { lotSize: executor.lotSize }),
    ...(executor.settlementDays === undefined ? {} : { settlementDays: executor.settlementDays }),
    ...(executor.description === undefined ? {} : { description: executor.description }),
    ...(executor.credentialFields === undefined ? {} : { credentialFields: executor.credentialFields }),
  };
}

/** 组合切片摘要:持仓明细走 `portfolio.status`。 */
function portfolioSummaryOf(portfolio: PortfolioView): Record<string, unknown> {
  return {
    id: portfolio.id,
    scope: portfolio.scope,
    label: portfolio.label,
    asOf: portfolio.asOf,
    ...(portfolio.cash === undefined ? {} : { cash: portfolio.cash }),
    ...(portfolio.equity === undefined ? {} : { equity: portfolio.equity }),
    exposure: portfolio.exposure,
    realizedPnl: portfolio.realizedPnl,
    unrealizedPnl: portfolio.unrealizedPnl,
    positionCount: portfolio.positions.length,
    ...(portfolio.reconciliation === undefined
      ? {}
      : { reconciliationCount: portfolio.reconciliation.length }),
  };
}

/** 文件内容的字节数与行数。 */
function sizeOf(text: string): { bytes: number; lines: number } {
  return { bytes: new TextEncoder().encode(text).length, lines: text.split('\n').length };
}

/** 注册结果：撤销全部动作。 */
export function registerTradingActions(registry: ActionRegistry, runtimeFor: RuntimeFor, options: TradingActionOptions = {}): () => void {
  const disposers: Array<() => void> = [];
  disposers.push(registry.describe(
    'trading',
    '交易:account.* / strategy.* / order.* / portfolio.* / allocation.* / risk.* / reconcile.* / network.egress_ip;先读账户、策略与风控再下单。',
  ));
  const add = (
    action: Parameters<ActionRegistry['register']>[0],
  ): void => {
    disposers.push(registry.register(action));
  };
  const runtime = (context?: ActionRunContext): Promise<TradingRuntime> => Promise.resolve(runtimeFor(context));
    /**
   * 把「策略被别人占着」翻译成 agent 能照着做的一条说明。
   *
   * 三种情况必须分开说，含糊成一句 `strategy-in-use` 的后果是 agent 去新建一条
   * 策略绕开 —— 用户原来的 Executor Session 与成交历史就断在那里了：
   *  · 占着它的会话已经结束（宿主重启/进程退出）→ 问人要不要接管；
   *  · 那个会话还开着 → 不要抢，回那个会话继续，或新建；
   *  · 拿不到会话服务 → 只说不知道，让 agent 去问人。
   * @param error - 运行时抛出的值。
   * @param strategyId - 要挂的策略。
   * @param context - 本次调用的上下文（用来写清「当前会话」）。
   * @returns 带码与新消息的错误；不是「被占用」时 undefined。
   */
  const guideStrategyInUse = (
    error: unknown,
    strategyId: string,
    context?: ActionRunContext,
  ): Error | undefined => {
    if (!(error instanceof StrategyInUseError)) return undefined;
    const holder = error.attachedSessionId;
    const alive = options.sessionAlive?.(holder);
    const state = alive === true
      ? `持有它的会话 ${holder} 还开着`
      : alive === false
        ? `持有它的会话 ${holder} 已经结束（宿主重启或进程退出）`
        : `持有它的会话是 ${holder}，但拿不到会话服务，无法确认它是否还在`;
    const ask = alive === true
      ? '用 ask_user_question 告诉用户这条策略正被另一个会话使用，问是在那个会话里继续，还是新建一条策略；不要自己抢。'
      : '用 ask_user_question 问用户：「要不要把这条策略（和它的执行会话）绑到当前会话？」';
    const takeover = alive === true
      ? '只有用户明确要求接管时，才 strategy.detach → strategy.attach。'
      : '同意后依次：strategy.detach → strategy.attach；再用 executor.sessions 找出这条策略的执行会话，必要时 executor.stop 旧会话后新建。';
    const guided = new Error(
      `strategy-in-use:策略 ${strategyId} 已挂在另一个会话上（${state}）。`
      + `${context?.sessionId === undefined ? '' : `当前会话是 ${context.sessionId}。`}`
      + `${ask}${takeover}不要新建一条同名策略来绕开：那个执行会话的成交与日志都挂在原策略下。`,
    );
    guided.name = 'StrategyInUseError';
    return Object.assign(guided, { code: 'strategy-in-use' });
  };

  /**
   * 挂载策略，并在「被占用」时给出上面那段指引。
   *
   * 两个调用点（`strategy.create` 的自动挂载、`strategy.attach`）都走这里：一个地方漏了，agent 就会在其中一条路径上重新
   * 看到不带指引的 `strategy-in-use`。
   * @param rt - 运行时。
   * @param strategyId - 策略 id。
   * @param sessionId - 目标会话。
   * @param context - 本次调用的上下文。
   * @returns 挂载结果。
   */
  const attachStrategy = async (
    rt: TradingRuntime,
    strategyId: string,
    sessionId: string,
    context?: ActionRunContext,
  ): Promise<{ value: Strategy; revision: number }> => {
    try {
      return await rt.attachStrategy(strategyId, sessionId);
    } catch (error) {
      throw guideStrategyInUse(error, strategyId, context) ?? error;
    }
  };

  add({
    name: 'account.list', side: 'host', title: '列出交易账户', args: { type: 'object' },
    idempotency: 'pure',
    run: async (_args, context) => {
      const snapshot = await (await runtime(context)).accounts.read();
      // paper 是每条 Executor Session 的内部账，不出现在账户列表/动作里。
      return { ...snapshot, items: snapshot.items.filter((account) => account.mode !== 'paper') };
    },
  });
  add({
    name: 'account.status', side: 'host', title: '读一个交易账户', idempotency: 'pure',
    args: { type: 'object', required: ['accountId'], properties: { accountId: { type: 'string' } } },
    run: async (args, context) => {
      const rt = await runtime(context);
      const snapshot = await rt.accounts.read();
      const account = snapshot.items.find((item) => item.id === (args as { accountId: string }).accountId);
      // per-Executor Session 纸面账户不属于可查询的账户面；Executor Session 自己的视图走 accountSummary(accountId, executorSessionId)。
      if (account === undefined || account.mode === 'paper') return null;
      return { ...account, summary: await rt.accountSummary(account.id), positions: await rt.accountPositions(account.id) };
    },
  });
  add({
    name: 'account.create', side: 'host', title: '创建交易账户',
    idempotency: 'mutable', class: 'display',
    args: {
      type: 'object', required: ['label', 'mode'],
      properties: {
        /** 省略时按 label 生成（agent 不需要自己编 id）。 */
        id: { type: 'string' }, label: { type: 'string' }, executorId: { type: 'string' },
        mode: { type: 'string', enum: ['paper', 'testnet', 'live'] },
        /** 省略时读当前集合的 revision：创建仍是 CAS，只是不必先读一遍。 */
        baseRevision: { type: 'number' },
        balance: { type: 'number' }, defaultRiskRuleId: { type: 'string' },
        /* 衍生品账户的执行设置；创建时给全，之后用 account.update 改。 */
        leverage: { type: 'number' }, marginMode: { type: 'string', enum: ['cross', 'isolated'] },
        positionMode: { type: 'string', enum: ['one-way', 'hedge'] },
        /** 执行器声明的凭据字段。**值会留在会话记录里**，见 §15 的告知义务。 */
        credentials: { type: 'object' },
      },
    },
    run: async (args, context) => {
      const value = args as Record<string, unknown>;
      const rt = await runtime(context);
      const snapshot = await rt.accounts.read();
      const label = typeof value.label === 'string' ? value.label.trim() : '';
      if (label === '') throw new Error('account.label is required');
      const mode = value.mode;
      // 全局 paper 账户已移除：paper 只在 Executor Session 创建时生成。
      if (mode === 'paper') throw new Error('paper-account-removed');
      const executorId = typeof value.executorId === 'string' && value.executorId !== ''
        ? value.executorId
        : undefined;
      // paper 已按 venue 拆分；不再有通用的 paper 可回落（用 executor.list 查）。
      if (executorId === undefined) throw new Error('account.executorId is required (paper uses paper:<venue>)');
      // paper 执行器只服务 Executor Session 自己的纸面账户，不能挂在用户账户上。
      if (executorId.startsWith('paper:')) throw new Error('paper-account-removed');
      /*
       * 中文/emoji 名字转写不出 slug（`slugOf` 会抛），但账户 id 只是文件名与
       * 外键，不值得为它挡住一次创建：回落到 `<mode>-<短随机>`，之后仍可改 label。
       */
      const slug = safeSlug(label) ?? `${String(mode)}-${randomUUID().replaceAll('-', '').slice(0, 8)}`;
      const parsed = parseAccount({
        ...value,
        id: typeof value.id === 'string' && value.id !== '' ? value.id : `acct_${slug}`,
        executorId,
      });
      if (!parsed.ok) throw new Error(parsed.message);
      const baseRevision = typeof value.baseRevision === 'number' ? value.baseRevision : snapshot.revision;
      return rt.createAccount(parsed.value, baseRevision, secretValuesOf(value.credentials));
    },
  });
  add({
    name: 'strategy.list', side: 'host', title: '列出策略:默认只给摘要;完整配置用 strategy.status', idempotency: 'pure',
    args: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '按 id / slug / name 子串过滤' },
        limit: { type: 'integer', minimum: 1, description: '每页条数,默认 50,最大 200' },
        offset: { type: 'integer', minimum: 0 },
        detail: { type: 'string', enum: ['compact', 'full'], description: 'full = 完整策略(风控配置、白名单)' },
      },
    },
    returns: {
      type: 'object',
      required: ['revision', 'total', 'items'],
      properties: {
        revision: { type: 'integer' },
        total: { type: 'integer', description: '过滤后的策略数' },
        offset: { type: 'integer' },
        limit: { type: 'integer' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              slug: { type: 'string' },
              name: { type: 'string' },
              riskRuleId: { type: 'string' },
              attachedSessionId: { type: 'string' },
              updatedAt: { type: 'integer' },
              symbolCount: { type: 'integer', description: '风控白名单里的标的数' },
            },
          },
        },
      },
    },
    examples: [{}, { query: 'btc' }, { detail: 'full' }],
    run: async (args, context) => {
      const query = optionalText(args, 'query')?.toLowerCase();
      const limit = optionalInteger(args, 'limit', 1, 200) ?? 50;
      const offset = optionalInteger(args, 'offset', 0, 100_000) ?? 0;
      const detail = optionalEnum(args, 'detail', ['compact', 'full'] as const);
      const snapshot = await (await runtime(context)).strategies.read();
      const filtered = query === undefined || query === ''
        ? snapshot.items
        : snapshot.items.filter((strategy) => [strategy.id, strategy.slug, strategy.name]
          .some((value) => value.toLowerCase().includes(query)));
      const page = filtered.slice(offset, offset + limit);
      return {
        revision: snapshot.revision,
        total: filtered.length,
        offset,
        limit,
        items: detail === 'full' ? page : page.map(strategySummaryOf),
      };
    },
  });
  add({
    name: 'strategy.status', side: 'host', title: '读一个策略', idempotency: 'pure',
    args: { type: 'object', required: ['strategyId'], properties: { strategyId: { type: 'string' } } },
    run: async (args, context) => {
      const rt = await runtime(context);
      const snapshot = await rt.strategies.read();
      const strategy = snapshot.items.find((item) => item.id === (args as { strategyId: string }).strategyId);
      if (strategy === undefined) return null;
      return strategy;
    },
  });
  add({
    name: 'strategy.create', side: 'host', title: '创建策略',
    idempotency: 'mutable', class: 'display',
    args: {
      type: 'object', required: ['name'],
      properties: {
        name: { type: 'string' },
        /** 省略时按 name 生成。 */
        id: { type: 'string' }, slug: { type: 'string' },
        description: { type: 'string' }, tags: { type: 'array' }, sourceIds: { type: 'array' },
        /** 单选的风控规则 id（内置或插件注册）。 */
        riskRuleId: { type: 'string' }, riskRuleConfig: RISK_RULE_CONFIG_ARGS,
        /** 单选的对账策略 id（`record` / `auto-review` / `halt`）。 */
        reconcilePolicyId: { type: 'string' }, reconcilePolicyConfig: { type: 'object' },
        /** 逐标的杠杆：`{ "BTC/USDT": { "leverage": 20, "maxLeverage": 50 } }`。 */
        symbolLeverage: { type: 'object' },
        /** 省略时读当前集合的 revision（创建仍是 CAS）。 */
        baseRevision: { type: 'number' },
        /** 策略正文（`strategies/<slug>/strategy.md`）。一次调用就写完，免得再补一次。 */
        document: { type: 'string' },
        /** 建完直接挂到调用方会话；缺省 true —— 建了策略却不挂载，下单会被拒。 */
        attach: { type: 'boolean' },
      },
    },
    run: async (args, context) => {
      const value = args as Record<string, unknown>;
      const rt = await runtime(context);
      const snapshot = await rt.strategies.read();
      const name = typeof value.name === 'string' ? value.name.trim() : '';
      if (name === '') throw new Error('strategy.name is required');
      /*
       * slug 是目录名，规则比「名字」严：中文名转写出来可能是空的、短名可能不足
       * 3 位。这两种都只有调用方知道该用什么 slug，所以把话说清楚，而不是替它猜。
       */
      const slug = typeof value.slug === 'string' && value.slug !== '' ? value.slug : safeSlug(name);
      if (slug === undefined) {
        throw new Error(`strategy.slug is invalid: 名称「${name}」生成不出合法 slug（3-48 位小写字母/数字/短横线），请显式传 slug`);
      }
      const parsed = parseStrategy({
        ...value,
        id: typeof value.id === 'string' && value.id !== '' ? value.id : `strat_${slug}`,
        slug,
      });
      if (!parsed.ok) throw new Error(parsed.message);
      if (typeof value.reconcilePolicyId === 'string' && value.reconcilePolicyId !== ''
        && !RECONCILE_POLICIES.some((policy) => policy.id === value.reconcilePolicyId)) {
        throw new Error(`reconcile-policy-missing: ${value.reconcilePolicyId}`);
      }
      const baseRevision = typeof value.baseRevision === 'number' ? value.baseRevision : snapshot.revision;
      const created = await rt.createStrategy(parsed.value, baseRevision);
      if (typeof value.document === 'string' && value.document.trim() !== '') {
        await rt.writeStrategyDocument(created.value.id, value.document);
      }
      /*
       * 默认挂到调用方会话。这不是「顺手帮你做一步」：`placeOrder` 与 `emitSignal`
       * 都用 `attachedSessionId === executorSession.sessionId` 判断操作权，不挂载的话 agent
       * 建出来的 Executor Session 既下不了单也收不到叫醒。
       */
      if (value.attach !== false && context?.sessionId !== undefined && context.sessionId !== '') {
        await attachStrategy(rt, created.value.id, context.sessionId, context);
      }
      return created;
    },
  });
  add({
    name: 'network.egress_ip', side: 'host', title: '探测宿主出口 IP（填交易所白名单用）', idempotency: 'pure',
    args: { type: 'object' },
    run: async () => {
      // 探测地址写死在 egress.ts 里：这个能力不能被参数化成「替我访问任意 URL」。
      const found = await probeEgressIp(options.fetchImpl ?? fetch);
      if (found === undefined) throw new Error('egress-ip-unavailable: 无法探测当前出口 IP');
      return {
        ip: found.ip,
        ...(found.ipv4 === undefined ? {} : { ipv4: found.ipv4 }),
        ...(found.ipv6 === undefined ? {} : { ipv6: found.ipv6 }),
        source: found.source,
        at: Date.now(),
      };
    },
  });
  add({
    name: 'executor.list', side: 'host', title: '列出已注册执行器:默认只给摘要,建账户要的凭据字段用 id 或 detail:"full"', idempotency: 'pure',
    args: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '只看这一个执行器(完整字段,含 credentialFields)' },
        query: { type: 'string', description: '按 id / venue / marketType 子串过滤' },
        limit: { type: 'integer', minimum: 1, description: '每页条数,默认 20,最大 100' },
        offset: { type: 'integer', minimum: 0 },
        detail: { type: 'string', enum: ['compact', 'full'], description: 'full = 整页完整字段(费用/手数/凭据字段)' },
      },
    },
    returns: {
      type: 'object',
      required: ['executors', 'total'],
      properties: {
        executors: { type: 'array', items: { type: 'object' } },
        total: { type: 'integer' },
        offset: { type: 'integer' },
        limit: { type: 'integer' },
      },
    },
    examples: [{}, { id: 'paper:binance:spot' }, { query: 'paper:tencent' }],
    run: async (args, context) => {
      const id = optionalText(args, 'id');
      const query = optionalText(args, 'query')?.toLowerCase();
      const limit = optionalInteger(args, 'limit', 1, 100) ?? 20;
      const offset = optionalInteger(args, 'offset', 0, 100_000) ?? 0;
      const detail = optionalEnum(args, 'detail', ['compact', 'full'] as const);
      const all = (await runtime(context)).executors.list();
      if (id !== undefined) {
        const found = all.filter((executor) => executor.id === id);
        if (found.length === 0) throw new Error(`executor-not-found: ${id}`);
        return { executors: found.map(executorFullOf), total: found.length, offset: 0, limit: found.length };
      }
      const filtered = query === undefined || query === ''
        ? all
        : all.filter((executor) => [executor.id, executor.venue, executor.marketType]
          .some((value) => value !== undefined && value.toLowerCase().includes(query)));
      const page = filtered.slice(offset, offset + limit);
      return {
        executors: page.map(detail === 'full' ? executorFullOf : executorSummaryOf),
        total: filtered.length,
        offset,
        limit,
      };
    },
  });
  add({
    name: 'risk.list', side: 'host', title: '列出已注册风控规则', idempotency: 'pure', args: { type: 'object' },
    /*
     * 带 label：agent 要把「这条规则会拦什么」讲给用户听，只有 id 它只能照念一串标识符。
     * 缺省 label 由消费方退回 id（与界面同一条规则）。
     */
    run: async (_args, context) => (await runtime(context)).riskRules.list().map((rule) => ({
      id: rule.id,
      ...(rule.version === undefined ? {} : { version: rule.version }),
      ...(rule.label === undefined ? {} : { label: rule.label }),
      ...(rule.description === undefined ? {} : { description: rule.description }),
      ...(rule.builtin === true ? { builtin: true } : {}),
    })),
  });
  add({
    name: 'reconcile.list', side: 'host', title: '列出对账解决策略', idempotency: 'pure', args: { type: 'object' },
    // 与 risk.list 同一形状：id + label + description，agent 才能把「差异交给谁」
    // 讲清楚，而不是念一串标识符。
    run: async () => RECONCILE_POLICIES.map((policy) => ({
      id: policy.id,
      label: policy.label,
      description: policy.description,
      builtin: true,
    })),
  });
  /*
   * ── 策略的「改 / 删 / 正文 / 文件 / 挂载」──────────────────────────────
   * 这些以前只存在于 HTTP 路由与界面按钮里。agent 建完策略必然要能改它、
   * 写 `strategy.md`、挂到自己的会话上，否则「创建」只是一个存不进去的空壳。
   */
  add({
    name: 'strategy.update', side: 'host', title: '改一个策略的元数据', idempotency: 'mutable', class: 'display',
    args: {
      type: 'object', required: ['strategyId'],
      properties: {
        strategyId: { type: 'string' }, baseRevision: { type: 'number' },
        name: { type: 'string' }, description: { type: 'string' }, tags: { type: 'array' },
        sourceIds: { type: 'array' }, riskRuleId: { type: 'string' },
        riskRuleConfig: RISK_RULE_CONFIG_ARGS,
        reconcilePolicyId: { type: 'string' }, reconcilePolicyConfig: { type: 'object' },
        /** 整份替换，不做深合并：删掉某个标的就把它从这份表里去掉。 */
        symbolLeverage: { type: 'object' },
      },
    },
    run: async (args, context) => {
      const value = args as Record<string, unknown>;
      const rt = await runtime(context);
      const snapshot = await rt.strategies.read();
      const current = snapshot.items.find((item) => item.id === value.strategyId);
      if (current === undefined) throw new Error('strategy-not-found');
      const patch: Record<string, unknown> = {};
      for (const key of ['name', 'description', 'tags', 'sourceIds', 'riskRuleId', 'riskRuleConfig', 'reconcilePolicyId', 'reconcilePolicyConfig', 'symbolLeverage'] as const) {
        if (Object.hasOwn(value, key)) patch[key] = value[key];
      }
      const next = { ...current, ...patch };
      const parsed = parseStrategy(next);
      if (!parsed.ok) throw new Error(parsed.message);
      /*
       * 只在这次真的改规则时校验:旧数据里可能躺着一条已卸载的规则,改名/改标签
       * 不该被它挡住(那样连修数据都做不到)。写规则本身仍然 fail closed。
       */
      if (Object.hasOwn(value, 'riskRuleId')
        && parsed.value.riskRuleId !== undefined
        && !rt.riskRules.list().some((rule) => rule.id === parsed.value.riskRuleId)) {
        throw new Error('risk-rule-missing');
      }
      if (Object.hasOwn(value, 'reconcilePolicyId')
        && parsed.value.reconcilePolicyId !== undefined
        && !RECONCILE_POLICIES.some((policy) => policy.id === parsed.value.reconcilePolicyId)) {
        throw new Error('reconcile-policy-missing');
      }
      const baseRevision = typeof value.baseRevision === 'number' ? value.baseRevision : snapshot.revision;
      return rt.strategies.update(current.id, patch as Partial<typeof current>, baseRevision);
    },
  });
  add({
    name: 'strategy.remove', side: 'host', title: '删一个还没有执行会话的策略', idempotency: 'mutable', class: 'display',
    args: {
      type: 'object', required: ['strategyId'],
      properties: { strategyId: { type: 'string' }, baseRevision: { type: 'number' } },
    },
    run: async (args, context) => {
      const value = args as { strategyId: string; baseRevision?: number };
      const rt = await runtime(context);
      const snapshot = await rt.strategies.read();
      const baseRevision = typeof value.baseRevision === 'number' ? value.baseRevision : snapshot.revision;
      return rt.removeStrategy(value.strategyId, baseRevision);
    },
  });
  add({
    name: 'strategy.document.get', side: 'host', title: '读 strategy.md 的路径与大小;正文直接读文件', idempotency: 'pure',
    args: { type: 'object', required: ['strategyId'], properties: { strategyId: { type: 'string' } } },
    returns: {
      type: 'object',
      required: ['strategyId', 'path', 'absolutePath', 'bytes', 'lines'],
      properties: {
        strategyId: { type: 'string' },
        path: { type: 'string', description: '相对工作区' },
        absolutePath: { type: 'string', description: '直接交给文件工具读' },
        bytes: { type: 'integer' },
        lines: { type: 'integer' },
      },
    },
    examples: [{ strategyId: 'strat_xxx' }],
    run: async (args, context) => {
      const strategyId = (args as { strategyId: string }).strategyId;
      const rt = await runtime(context);
      const doc = await rt.readStrategyDocument(strategyId);
      return {
        strategyId,
        path: doc.path,
        absolutePath: resolve(rt.workspaceRoot, doc.path),
        ...sizeOf(doc.markdown),
      };
    },
  });
  add({
    name: 'strategy.document.set', side: 'host', title: '写 strategy.md（交易的决策依据）', idempotency: 'mutable', class: 'display',
    args: {
      type: 'object', required: ['strategyId', 'markdown'],
      properties: { strategyId: { type: 'string' }, markdown: { type: 'string' } },
    },
    run: async (args, context) => {
      const value = args as { strategyId: string; markdown: string };
      const rt = await runtime(context);
      const doc = await rt.writeStrategyDocument(value.strategyId, value.markdown);
      return {
        strategyId: value.strategyId,
        path: doc.path,
        absolutePath: resolve(rt.workspaceRoot, doc.path),
      };
    },
  });
  /*
   * 信号脚本:策略自己把行情折成信号的那段 Pine。宿主每根新收盘的 K 线跑一次,
   * 状态切换时进准入门叫醒 agent。脚本与配置落在策略目录里(与 strategy.md 同级),
   * 改脚本不会推进 strategies.json 的 revision。
   */
  add({
    name: 'strategy.signal.get', side: 'host', title: '读策略的 Pine 信号脚本', idempotency: 'pure',
    args: { type: 'object', required: ['strategyId'], properties: { strategyId: { type: 'string' } } },
    run: async (args, context) => {
      const value = args as { strategyId: string };
      const rt = await runtime(context);
      const script = await rt.readSignalScript(value.strategyId);
      if (script === undefined) return { strategyId: value.strategyId, configured: false };
      return {
        strategyId: value.strategyId,
        configured: true,
        path: script.path,
        absolutePath: resolve(rt.workspaceRoot, script.path),
        config: script.config,
        ...sizeOf(script.script),
      };
    },
  });
  add({
    name: 'strategy.signal.set', side: 'host', title: '写策略模板的 Pine 信号脚本（只影响新建执行会话）', idempotency: 'mutable', class: 'display',
    args: {
      type: 'object', required: ['strategyId', 'script'],
      properties: {
        strategyId: { type: 'string' }, script: { type: 'string' },
        timeframe: { type: 'string' }, plot: { type: 'string' },
      },
    },
    run: async (args, context) => {
      const value = args as { strategyId: string; script: string; timeframe?: string; plot?: string };
      const rt = await runtime(context);
      const written = await rt.writeSignalScript(value.strategyId, {
        script: value.script,
        ...(value.timeframe === undefined ? {} : { timeframe: value.timeframe }),
        ...(value.plot === undefined ? {} : { plot: value.plot }),
      });
      return {
        strategyId: value.strategyId,
        path: written.path,
        absolutePath: resolve(rt.workspaceRoot, written.path),
        config: written.config,
        chars: written.script.length,
      };
    },
  });
  add({
    name: 'strategy.signal.remove', side: 'host', title: '删策略的 Pine 信号脚本', idempotency: 'mutable', class: 'display',
    args: { type: 'object', required: ['strategyId'], properties: { strategyId: { type: 'string' } } },
    run: async (args, context) => ({
      removed: await (await runtime(context)).removeSignalScript((args as { strategyId: string }).strategyId),
    }),
  });
  add({
    name: 'strategy.files', side: 'host', title: '列策略目录里的文件', idempotency: 'pure',
    args: { type: 'object', required: ['strategyId'], properties: { strategyId: { type: 'string' } } },
    run: async (args, context) => (await runtime(context)).listStrategyFiles((args as { strategyId: string }).strategyId),
  });
  add({
    name: 'strategy.attach', side: 'host', title: '把策略挂到一个会话（默认调用方会话）', idempotency: 'mutable', class: 'display',
    args: {
      type: 'object', required: ['strategyId'],
      properties: { strategyId: { type: 'string' }, sessionId: { type: 'string' } },
    },
    run: async (args, context) => {
      const value = args as { strategyId: string; sessionId?: string };
      /*
       * 有会话线索时永远用调用方自己的：挂载=授权，允许传别人的 sessionId
       * 就等于允许替别人授权。只有非会话调用（旧客户端）才接受显式 id。
       */
      const sessionId = context?.sessionId ?? value.sessionId;
      if (sessionId === undefined || sessionId === '') throw new Error('sessionId is required');
      return attachStrategy(await runtime(context), value.strategyId, sessionId, context);
    },
  });
  add({
    name: 'strategy.detach', side: 'host', title: '把策略从会话上摘下来', idempotency: 'mutable', class: 'display',
    args: { type: 'object', required: ['strategyId'], properties: { strategyId: { type: 'string' } } },
    run: async (args, context) => (await runtime(context)).detachStrategy((args as { strategyId: string }).strategyId),
  });
  add({
    name: 'strategy.nav', side: 'host', title: '策略切片的净值序列(默认降采样到 30 点;detail:"full" 到 1000)', idempotency: 'pure',
    args: {
      type: 'object', required: ['strategyId'],
      properties: {
        strategyId: { type: 'string' },
        from: { type: 'number', description: '起点(epoch 毫秒)' },
        to: { type: 'number', description: '终点(epoch 毫秒)' },
        maxPoints: { type: 'number', description: '最多几个点(2–1000);缺省 30' },
        detail: { type: 'string', enum: ['compact', 'full'], description: 'full = 最多 1000 点' },
      },
    },
    returns: {
      type: 'object',
      required: ['strategyId', 'maxPoints', 'points'],
      properties: {
        strategyId: { type: 'string' },
        maxPoints: { type: 'integer' },
        points: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              at: { type: 'integer' },
              net: { type: 'number' },
              gross: { type: 'number' },
              realizedPnl: { type: 'number' },
              unrealizedPnl: { type: 'number' },
            },
          },
        },
      },
    },
    examples: [{ strategyId: 'strat_xxx' }, { strategyId: 'strat_xxx', detail: 'full' }],
    run: async (args, context) => {
      const value = args as { strategyId: string; from?: number; to?: number; maxPoints?: number };
      const detail = optionalEnum(args, 'detail', ['compact', 'full'] as const);
      const maxPoints = value.maxPoints === undefined
        ? (detail === 'full' ? 1000 : 30)
        : Math.min(1000, Math.max(2, value.maxPoints));
      const result = await (await runtime(context)).strategyNav(value.strategyId, {
        ...(value.from === undefined ? {} : { from: value.from }),
        ...(value.to === undefined ? {} : { to: value.to }),
        maxPoints,
      });
      return { ...result, maxPoints };
    },
  });

  /*
   * ── 账户的「改 / 删 / 测 / 持仓」──────────────────────────────────────
   * 创建之后账户还会变：换模式、换执行器、改上限、测连接、移除。这些以前
   * 只有设置对话框能做，agent 只能看着一个建错的账户。
   */
  add({
    name: 'account.update', side: 'host', title: '改一个交易账户', idempotency: 'mutable', class: 'display',
    args: {
      type: 'object', required: ['accountId'],
      properties: {
        accountId: { type: 'string' }, label: { type: 'string' },
        mode: { type: 'string', enum: ['paper', 'testnet', 'live'] }, executorId: { type: 'string' },
        defaultRiskRuleId: { type: 'string' },
        balance: { type: 'number' },
        leverage: { type: 'number' }, marginMode: { type: 'string', enum: ['cross', 'isolated'] },
        positionMode: { type: 'string', enum: ['one-way', 'hedge'] },
        credentials: { type: 'object' },
      },
    },
    run: async (args, context) => {
      const value = args as Record<string, unknown>;
      const accountId = value.accountId as string;
      const patch: Record<string, unknown> = {};
      for (const key of ['label', 'mode', 'executorId', 'defaultRiskRuleId', 'balance', 'leverage', 'marginMode', 'positionMode'] as const) {
        if (Object.hasOwn(value, key)) patch[key] = value[key];
      }
      if (Object.keys(patch).length === 0 && value.credentials === undefined) {
        throw new Error('nothing to update');
      }
      return (await runtime(context)).updateAccount(accountId, patch, secretValuesOf(value.credentials));
    },
  });
  add({
    name: 'account.remove', side: 'host', title: '移除一个交易账户（连它的密钥）', idempotency: 'mutable', class: 'display',
    args: { type: 'object', required: ['accountId'], properties: { accountId: { type: 'string' } } },
    run: async (args, context) => (await runtime(context)).removeAccount((args as { accountId: string }).accountId),
  });
  add({
    name: 'account.test', side: 'host', title: '测一个账户的连接', idempotency: 'pure', class: 'display',
    args: { type: 'object', required: ['accountId'], properties: { accountId: { type: 'string' } } },
    run: async (args, context) => (await runtime(context)).testAccount((args as { accountId: string }).accountId),
  });
  add({
    name: 'account.positions', side: 'host', title: '一个账户的持仓(分页;默认 20 条)', idempotency: 'pure',
    args: {
      type: 'object', required: ['accountId'],
      properties: {
        accountId: { type: 'string' },
        limit: { type: 'integer', minimum: 1, description: '每页条数,默认 20,最大 200' },
        offset: { type: 'integer', minimum: 0 },
      },
    },
    returns: {
      type: 'object',
      required: ['accountId', 'positions', 'total'],
      properties: {
        accountId: { type: 'string' },
        total: { type: 'integer' },
        offset: { type: 'integer' },
        limit: { type: 'integer' },
        hasMore: { type: 'boolean' },
        positions: { type: 'array', items: { type: 'object' } },
      },
    },
    examples: [{ accountId: 'binance-live-xxxx-spot' }],
    run: async (args, context) => {
      const accountId = (args as { accountId: string }).accountId;
      const limit = optionalInteger(args, 'limit', 1, 200) ?? 20;
      const offset = optionalInteger(args, 'offset', 0, 100_000) ?? 0;
      const all = await (await runtime(context)).accountPositions(accountId);
      const page = all.slice(offset, offset + limit);
      return {
        accountId,
        total: all.length,
        offset,
        limit,
        hasMore: offset + page.length < all.length,
        positions: page,
      };
    },
  });
  add({
    name: 'account.summary', side: 'host', title: '一个账户的余额与权益摘要', idempotency: 'pure',
    args: { type: 'object', required: ['accountId'], properties: { accountId: { type: 'string' } } },
    run: async (args, context) => (await runtime(context)).accountSummary((args as { accountId: string }).accountId),
  });

  /*
   * ── Executor Session 的「总闸 / 文件 / journal / 汇总 / 未知单」────────────────────
   * 总闸以前只有界面上那个开关。agent 是最需要能自己停手的一方（它比人更早
   * 看到失控），所以它必须能拉闸，也必须能读到拉闸后的事实。
   */

  /*
   * ── 审批：能看、能撤，不能批。
   *
   * 批准/拒绝**刻意不是动作**。风控配置要求人类审批时，结论只能由人在 `ctx.approval`
   * 的对话里给；把 decide 开成动作，等于让 agent 自己盖章，这道门就不再是门。
   * 撤销（cancel）方向相反：它只会让一张单不发生，撤不回任何已经给出的同意。
   */

  /* ── 保护单 ───────────────────────────────────────────────────────── */

  /* ── 组合（只读视图） / 归因 ───────────────────────────────────────── */
  add({
    name: 'portfolio.list', side: 'host', title: '列出组合切片(摘要;持仓明细用 portfolio.status)', idempotency: 'pure',
    args: {
      type: 'object',
      properties: {
        detail: { type: 'string', enum: ['compact', 'full'], description: 'full = 每个切片都带持仓与对账明细' },
      },
    },
    returns: {
      type: 'object',
      required: ['portfolios'],
      properties: {
        portfolios: { type: 'array', items: { type: 'object' } },
        failures: { type: 'array', items: { type: 'object' } },
      },
    },
    examples: [{}, { detail: 'full' }],
    run: async (args, context) => {
      const detail = optionalEnum(args, 'detail', ['compact', 'full'] as const);
      const view = await (await runtime(context)).portfolioViews();
      if (detail === 'full') return view;
      return { portfolios: view.portfolios.map(portfolioSummaryOf), failures: view.failures };
    },
  });
  add({
    name: 'portfolio.status', side: 'host', title: '读一个组合切片', idempotency: 'pure',
    args: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
    run: async (args, context) => {
      const view = await (await runtime(context)).portfolioViews();
      const found = view.portfolios.find((item) => item.id === (args as { id: string }).id);
      if (found !== undefined) return found;
      const failureEntry = view.failures.find((item) => item.id === (args as { id: string }).id);
      return failureEntry === undefined ? null : { error: failureEntry.message };
    },
  });
  add({
    name: 'allocation.list', side: 'host', title: '读归因表', idempotency: 'pure', args: { type: 'object' },
    run: async (_args, context) => (await runtime(context)).allocations.read(),
  });
  add({
    name: 'allocation.replace', side: 'host', title: '整表替换归因', idempotency: 'mutable', class: 'display',
    args: {
      type: 'object', required: ['allocations', 'baseRevision'],
      properties: { allocations: { type: 'array' }, baseRevision: { type: 'number' } },
    },
    run: async (args, context) => {
      const value = args as { allocations: unknown[]; baseRevision: number };
      const items: Allocation[] = [];
      for (const entry of value.allocations) {
        const parsed = parseAllocation(entry);
        if (!parsed.ok) throw new Error(parsed.message);
        items.push(parsed.value);
      }
      const result = await (await runtime(context)).replaceAllocations(items, value.baseRevision);
      return { allocations: result.items, revision: result.revision };
    },
  });
  return () => {
    for (const dispose of disposers) dispose();
  };
}
