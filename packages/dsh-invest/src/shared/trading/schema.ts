// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 交易对象的规整与轻量校验。缺字段时给默认值，非法枚举/空 id 直接拒绝。
 * @module dsh-invest/shared/trading/schema
 */

import {
  DEFAULT_RISK_LIMITS,
  ORDER_ENTRY_TYPES,
  TIME_IN_FORCES,
  type AccountState,
  type ExecutionMode,
  type OrderClass,
  type OrderEntryType,
  type OrderInstrumentRef,
  type OrderIntent,
  type Strategy,
  type RiskLimits,
  type CreateExecutorSessionExecution,
  type ExecutorSessionExecution,
  type ExecutorSessionStatus,
  type SymbolLeverage,
  type TradingAccount,
  type ExecutorSession,
} from './types.ts';

/** 解析结果。 */
export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string };

const EXECUTION_MODES: readonly ExecutionMode[] = ['paper', 'testnet', 'live'];
const RUN_STATUSES: readonly ExecutorSessionStatus[] = ['created', 'running', 'stopped', 'failed'];
const ACCOUNT_STATES: readonly AccountState[] = ['connected', 'unauthorized', 'unreachable', 'read-only'];
const MARGIN_MODES: readonly TradingAccount['marginMode'][] = ['cross', 'isolated'];
const POSITION_MODES: readonly TradingAccount['positionMode'][] = ['one-way', 'hedge'];

/** 非空字符串。 */
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 非负有限数。 */
function amount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** 枚举收窄。 */
function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value) ? value as T : undefined;
}

/** 字符串数组。 */
function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map((item) => item.trim()) : [];
}

/** 白名单的一项：形状不对时 undefined。 */
function allowlistEntry(value: unknown): OrderInstrumentRef | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  const venue = text(row.venue);
  const ticker = text(row.ticker);
  if (venue === undefined || ticker === undefined) return undefined;
  const market = text(row.market);
  return { venue, ticker, ...(market === undefined ? {} : { market }) };
}

/** 规整白名单：非法项丢弃。用于读已冻结的会话策略，那里的坏数据不该把整条会话压死。 */
function symbolAllowlistOf(value: unknown): OrderInstrumentRef[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const instrument = allowlistEntry(entry);
    return instrument === undefined ? [] : [instrument];
  });
}

/**
 * 解析白名单：非法项拒绝。
 *
 * 空表是「不限制」，悄悄丢掉一项就等于放宽限制。
 * @param value - `limits.symbolAllowlist` 原文。
 * @returns 结构化标的白名单，或第一个非法项的错误。
 */
function parseSymbolAllowlist(value: unknown): Parsed<readonly OrderInstrumentRef[]> {
  if (value === undefined) return { ok: true, value: [] };
  if (!Array.isArray(value)) return { ok: false, message: 'limits.symbolAllowlist must be an array' };
  const instruments: OrderInstrumentRef[] = [];
  for (const [index, entry] of value.entries()) {
    const instrument = allowlistEntry(entry);
    if (instrument === undefined) {
      return { ok: false, message: `limits.symbolAllowlist[${index}] must be { venue, ticker, market? }` };
    }
    instruments.push(instrument);
  }
  return { ok: true, value: instruments };
}

/** 模拟盘没有写起始现金时的纸面默认值。 */
export const DEFAULT_PAPER_INITIAL_CASH = 10_000;

/**
 * 模拟盘没有策略、也没有显式风险策略时的上限。
 *
 * 默认值按币圈尺度写死（单笔 100、持仓 300），A 股一手 100 股、股价过 3 元就
 * 撞持仓上限；现金账户的 paper 至少要让「一手」下得去，所以按起始现金推导。
 * testnet/live 不套用：真实资金仍走保守默认值。
 * @param initialCash - 起始现金；缺省或非正数时用纸面默认值。
 * @returns 一条可直接冻结进会话的完整上限。
 */
export function paperRiskLimitsOf(initialCash: number | undefined): RiskLimits {
  const cash = typeof initialCash === 'number' && Number.isFinite(initialCash) && initialCash > 0
    ? initialCash
    : DEFAULT_PAPER_INITIAL_CASH;
  const order = Math.max(100, Math.round(cash * 0.2));
  return {
    ...DEFAULT_RISK_LIMITS,
    maxOrderNotional: order,
    maxPositionNotional: Math.max(order, Math.round(cash)),
    maxDailyNotional: Math.max(order, Math.round(cash)),
    maxDailyLoss: Math.max(100, Math.round(cash * 0.05)),
    symbolAllowlist: [],
  };
}

/**
 * 让单笔、持仓、每日三个名义上限不再互相矛盾。
 *
 * 现金账户一手就是一笔整额：单笔放得下、持仓放不下的配置会让 A 股买单永远撞
 * 持仓上限。只按单笔抬高，不调低用户显式写下的值。
 * @param limits - 已规整的完整上限。
 * @returns 持仓/每日不低于单笔的上限。
 */
export function coherentRiskLimits(limits: RiskLimits): RiskLimits {
  return {
    ...limits,
    maxPositionNotional: Math.max(limits.maxPositionNotional, limits.maxOrderNotional),
    maxDailyNotional: Math.max(limits.maxDailyNotional, limits.maxOrderNotional),
  };
}

/** 规整硬上限。 */
export function normalizeRiskLimits(raw: unknown): RiskLimits {
  const value = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {};
  return {
    maxOrderNotional: amount(value.maxOrderNotional) ?? DEFAULT_RISK_LIMITS.maxOrderNotional,
    maxDailyNotional: amount(value.maxDailyNotional) ?? DEFAULT_RISK_LIMITS.maxDailyNotional,
    maxDailyOrders: amount(value.maxDailyOrders) ?? DEFAULT_RISK_LIMITS.maxDailyOrders,
    maxPositionNotional: amount(value.maxPositionNotional) ?? DEFAULT_RISK_LIMITS.maxPositionNotional,
    symbolAllowlist: symbolAllowlistOf(value.symbolAllowlist),
    ...(amount(value.maxLeverage) === undefined ? {} : { maxLeverage: amount(value.maxLeverage) }),
    reduceOnlyWhenStale: value.reduceOnlyWhenStale !== false,
    maxDailyLoss: amount(value.maxDailyLoss) ?? DEFAULT_RISK_LIMITS.maxDailyLoss,
    maxDrawdownPct: amount(value.maxDrawdownPct) ?? DEFAULT_RISK_LIMITS.maxDrawdownPct,
    pauseAfterConsecutiveLosses: amount(value.pauseAfterConsecutiveLosses) ?? DEFAULT_RISK_LIMITS.pauseAfterConsecutiveLosses,
    maxSlippageBps: amount(value.maxSlippageBps) ?? DEFAULT_RISK_LIMITS.maxSlippageBps,
  };
}

/** 规整规则配置：保留插件字段，只把 limits 补成完整形状。 */
function normalizeRiskRuleConfig(value: unknown): import('./types.ts').RiskRuleConfig | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  return { ...raw, limits: normalizeRiskLimits(raw.limits) };
}

/**
 * 解析策略的规则配置：白名单逐项校验，不接受拼好的标的名。
 * @param value - `strategy.riskRuleConfig` 原文。
 * @returns 规则配置；非对象按未写处理。
 */
function parseRiskRuleConfig(value: unknown): Parsed<import('./types.ts').RiskRuleConfig | undefined> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: true, value: undefined };
  }
  const raw = value as Record<string, unknown>;
  const limits = typeof raw.limits === 'object' && raw.limits !== null && !Array.isArray(raw.limits)
    ? raw.limits as Record<string, unknown>
    : {};
  const allowlist = parseSymbolAllowlist(limits.symbolAllowlist);
  if (!allowlist.ok) return { ok: false, message: allowlist.message };
  return {
    ok: true,
    value: {
      ...raw,
      limits: coherentRiskLimits({ ...normalizeRiskLimits(limits), symbolAllowlist: allowlist.value }),
    },
  };
}

/**
 * 规整对账策略配置。
 *
 * 只认已知字段：未知 target 丢掉、不做透传，避免界面上「选了后台会话」
 * 却因为一个拼写错误退化成当前会话。
 */
function normalizeReconcilePolicyConfig(value: unknown): import('./types.ts').ReconcilePolicyConfig | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const target = raw.target === 'current' || raw.target === 'new' ? raw.target : undefined;
  const timeoutMs = amount(raw.timeoutMs);
  return {
    ...(target === undefined ? {} : { target }),
    ...(timeoutMs === undefined || timeoutMs <= 0 ? {} : { timeoutMs: Math.floor(timeoutMs) }),
  };
}

/**
 * 规整逐标的杠杆表。
 *
 * 任何一项不合法就整份拒绝，而不是丢掉那一项：杠杆是风险参数，静默降级成
 * 「没有设置」会让人以为自己设的上限生效了。
 */
function parseSymbolLeverage(raw: unknown): { readonly ok: true; readonly value: Record<string, SymbolLeverage> } | { readonly ok: false; readonly message: string } {
  if (raw === undefined) return { ok: true, value: {} };
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, message: 'strategy.symbolLeverage must be an object' };
  }
  const value: Record<string, SymbolLeverage> = {};
  for (const [instrumentId, entry] of Object.entries(raw as Record<string, unknown>)) {
    const key = instrumentId.trim();
    if (key === '') return { ok: false, message: 'strategy.symbolLeverage key is empty' };
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return { ok: false, message: `strategy.symbolLeverage.${key} must be an object` };
    }
    const row = entry as Record<string, unknown>;
    const leverage = amount(row.leverage);
    const maxLeverage = amount(row.maxLeverage);
    for (const [name, number] of [['leverage', leverage], ['maxLeverage', maxLeverage]] as const) {
      if (number !== undefined && (number < 1 || number > 125)) {
        return { ok: false, message: `strategy.symbolLeverage.${key}.${name} must be between 1 and 125` };
      }
    }
    if (leverage !== undefined && maxLeverage !== undefined && leverage > maxLeverage) {
      return { ok: false, message: `strategy.symbolLeverage.${key}.leverage must not exceed maxLeverage` };
    }
    if (leverage === undefined && maxLeverage === undefined) {
      return { ok: false, message: `strategy.symbolLeverage.${key} needs leverage or maxLeverage` };
    }
    value[key] = { ...(leverage === undefined ? {} : { leverage }), ...(maxLeverage === undefined ? {} : { maxLeverage }) };
  }
  return { ok: true, value };
}

/** 规整账户。 */
export function parseAccount(raw: unknown): Parsed<TradingAccount> {
  if (typeof raw !== 'object' || raw === null) return { ok: false, message: 'account must be an object' };
  const value = raw as Record<string, unknown>;
  const id = text(value.id);
  const label = text(value.label);
  const executorId = text(value.executorId);
  const mode = oneOf(value.mode, EXECUTION_MODES);
  if (id === undefined) return { ok: false, message: 'account.id is required' };
  if (label === undefined) return { ok: false, message: 'account.label is required' };
  if (executorId === undefined) return { ok: false, message: 'account.executorId is required' };
  if (mode === undefined) return { ok: false, message: 'account.mode is invalid' };
  const state = oneOf(value.state, ACCOUNT_STATES);
  const leverage = amount(value.leverage);
  if (leverage !== undefined && (leverage < 1 || leverage > 125)) {
    return { ok: false, message: 'account.leverage must be between 1 and 125' };
  }
  const marginMode = oneOf<'cross' | 'isolated'>(value.marginMode, MARGIN_MODES as readonly ('cross' | 'isolated')[]);
  const positionMode = oneOf<'one-way' | 'hedge'>(value.positionMode, POSITION_MODES as readonly ('one-way' | 'hedge')[]);
  const connectionId = text(value.connectionId);
  // 市场由交易所适配器定义,核心不维护白名单;空的/非字符串按缺省处理。
  const market = text(value.market);
  return {
    ok: true,
    value: {
      id,
      label,
      executorId,
      mode,
      defaultRiskRuleId: text(value.defaultRiskRuleId) ?? (mode === 'live' ? 'human-approval' : 'full-access'),
      createdAt: amount(value.createdAt) ?? 0,
      updatedAt: amount(value.updatedAt) ?? 0,
      ...(typeof value.credentialRef === 'object' && value.credentialRef !== null ? { credentialRef: value.credentialRef as TradingAccount['credentialRef'] } : {}),
      ...(leverage === undefined ? {} : { leverage }),
      ...(marginMode === undefined ? {} : { marginMode }),
      ...(positionMode === undefined ? {} : { positionMode }),
      ...(amount(value.balance) === undefined ? {} : { balance: amount(value.balance) }),
      ...(state === undefined ? {} : { state }),
      ...(connectionId === undefined ? {} : { connectionId }),
      ...(market === undefined ? {} : { market }),
    },
  };
}

/** slug 规则：小写、数字、短横线；空结果拒绝。 */
export function slugOf(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  if (slug === '') throw new Error('slug is empty');
  return slug;
}

/** 规整 Strategy。 */
export function parseStrategy(raw: unknown): Parsed<Strategy> {
  if (typeof raw !== 'object' || raw === null) return { ok: false, message: 'strategy must be an object' };
  const value = raw as Record<string, unknown>;
  const id = text(value.id);
  const name = text(value.name);
  const slug = text(value.slug);
  if (id === undefined) return { ok: false, message: 'strategy.id is required' };
  if (name === undefined) return { ok: false, message: 'strategy.name is required' };
  if (slug === undefined || !/^[a-z0-9][a-z0-9-]{2,48}$/.test(slug)) {
    return { ok: false, message: 'strategy.slug is invalid' };
  }
  const description = text(value.description);
  const tags = strings(value.tags);
  const sourceIds = strings(value.sourceIds);
  // 同一条会话可能被先后记两次（并发创建的 CAS 重试），去重但保持创建顺序。
  const executorSessionIds = [...new Set(strings(value.executorSessionIds))];
  const riskRuleId = text(value.riskRuleId);
  // 只有真的写了对象才规整:缺省不该被默认配置「补全」成一份用户没填过的配置。
  const riskRuleConfig = parseRiskRuleConfig(value.riskRuleConfig);
  if (!riskRuleConfig.ok) return { ok: false, message: `strategy.riskRuleConfig.${riskRuleConfig.message}` };
  const reconcilePolicyId = text(value.reconcilePolicyId);
  const reconcilePolicyConfig = normalizeReconcilePolicyConfig(value.reconcilePolicyConfig);
  const symbolLeverage = parseSymbolLeverage(value.symbolLeverage);
  if (!symbolLeverage.ok) return { ok: false, message: symbolLeverage.message };
  return {
    ok: true,
    value: {
      id,
      slug,
      name,
      createdAt: amount(value.createdAt) ?? 0,
      updatedAt: amount(value.updatedAt) ?? 0,
      // 三个可选字段都「有才带上」:空标签与空说明在详情页会变成空块,
      // 而缺省才是「没写」。
      ...(description === undefined ? {} : { description }),
      ...(tags.length === 0 ? {} : { tags }),
      ...(sourceIds.length === 0 ? {} : { sourceIds }),
      ...(riskRuleId === undefined ? {} : { riskRuleId }),
      ...(riskRuleConfig.value === undefined ? {} : { riskRuleConfig: riskRuleConfig.value }),
      ...(reconcilePolicyId === undefined ? {} : { reconcilePolicyId }),
      ...(reconcilePolicyConfig === undefined ? {} : { reconcilePolicyConfig }),
      ...(Object.keys(symbolLeverage.value).length === 0 ? {} : { symbolLeverage: symbolLeverage.value }),
      ...(text(value.attachedSessionId) === undefined ? {} : { attachedSessionId: text(value.attachedSessionId) }),
      ...(executorSessionIds.length === 0 ? {} : { executorSessionIds }),
    },
  };
}

/**
 * 规整执行目标。
 *
 * 回测没有账户；实盘类必须有一个账户。这里刻意不接受「三个平行字段」
 * （kind + accountId + executionMode）—— 它们可以互相矛盾。
 * @param raw - 执行目标原文。
 * @returns 收窄后的执行目标。
 */
export function parseExecution(raw: unknown): Parsed<ExecutorSessionExecution> {
  if (typeof raw !== 'object' || raw === null) return { ok: false, message: 'session.execution is required' };
  const value = raw as Record<string, unknown>;
  if (value.kind === 'backtest') {
    const initialCash = amount(value.initialCash);
    if (initialCash === undefined || initialCash <= 0) return { ok: false, message: 'session.execution.initialCash must be positive' };
    const engineId = text(value.engineId);
    return { ok: true, value: { kind: 'backtest', initialCash, ...(engineId === undefined ? {} : { engineId }) } };
  }
  const kind = oneOf(value.kind, EXECUTION_MODES);
  const accountId = text(value.accountId);
  if (kind === undefined) return { ok: false, message: 'session.execution.kind is invalid' };
  if (kind === 'paper') {
    if (!Array.isArray(value.accounts)) return { ok: false, message: 'session.execution.accounts is required' };
    const accounts: Array<{ accountId: string; executorId: string; initialCash: number; leverage?: number; label?: string }> = [];
    for (const rawAccount of value.accounts) {
      if (typeof rawAccount !== 'object' || rawAccount === null) return { ok: false, message: 'session.execution.accounts item is invalid' };
      const row = rawAccount as Record<string, unknown>;
      const account = text(row.accountId);
      const executorId = text(row.executorId);
      const initialCash = amount(row.initialCash);
      const leverage = amount(row.leverage);
      const label = text(row.label);
      if (account === undefined) return { ok: false, message: 'session.execution.accounts[].accountId is required' };
      if (executorId === undefined || !executorId.startsWith('paper:')) return { ok: false, message: 'session.execution.accounts[].executorId must be a paper executor' };
      if (initialCash === undefined || initialCash <= 0) return { ok: false, message: 'session.execution.accounts[].initialCash must be positive' };
      if (row.leverage !== undefined && (leverage === undefined || leverage < 1 || leverage > 125)) return { ok: false, message: 'session.execution.accounts[].leverage must be 1..125' };
      accounts.push({ accountId: account, executorId, initialCash, ...(leverage === undefined ? {} : { leverage }), ...(label === undefined ? {} : { label }) });
    }
    if (accounts.length === 0) return { ok: false, message: 'session.execution.accounts must not be empty' };
    return { ok: true, value: { kind: 'paper', accounts } };
  }
  if (accountId === undefined) return { ok: false, message: 'session.execution.accountId is required' };
  return { ok: true, value: { kind, accountId } };
}

/**
 * 解析「新建 Executor Session」的执行目标：paper 允许只带执行器与起始资金，不带账户。
 *
 * 落盘的 `ExecutorSessionExecution` 仍然只有 `accountId` 形状；per-Executor Session 纸面账户由 runtime
 * 在创建时生成，这里只是把 API 入参收窄。
 */
export function parseExecutionInput(raw: unknown): Parsed<CreateExecutorSessionExecution> {
  if (typeof raw === 'object' && raw !== null) {
    const value = raw as Record<string, unknown>;
    if (value.kind === 'paper') {
      if (!Array.isArray(value.accounts)) return { ok: false, message: 'session.execution.accounts is required' };
      const accounts: Array<{ executorId: string; initialCash: number; leverage?: number; venue?: string; kind?: string; pluginId?: string }> = [];
      for (const rawAccount of value.accounts) {
        if (typeof rawAccount !== 'object' || rawAccount === null) return { ok: false, message: 'session.execution.accounts item is invalid' };
        const row = rawAccount as Record<string, unknown>;
        const executorId = text(row.executorId);
        if (executorId === undefined || !executorId.startsWith('paper:')) return { ok: false, message: 'session.execution.accounts[].executorId must be a paper executor' };
        const initialCash = amount(row.initialCash);
        if (initialCash === undefined || initialCash <= 0) return { ok: false, message: 'session.execution.accounts[].initialCash must be positive' };
        const leverage = amount(row.leverage);
        if (row.leverage !== undefined && (leverage === undefined || leverage < 1 || leverage > 125)) return { ok: false, message: 'session.execution.accounts[].leverage must be 1..125' };
        const venue = text(row.venue);
        const kind = text(row.kind);
        const pluginId = text(row.pluginId);
        accounts.push({
          executorId,
          initialCash,
          ...(leverage === undefined ? {} : { leverage }),
          ...(venue === undefined ? {} : { venue }),
          ...(kind === undefined ? {} : { kind }),
          ...(pluginId === undefined ? {} : { pluginId }),
        });
      }
      if (accounts.length === 0) return { ok: false, message: 'session.execution.accounts must not be empty' };
      return { ok: true, value: { kind: 'paper', accounts } };
    }
  }
  return parseExecution(raw);
}

/** 数据来源快照；只有 providerId，形状不对就当没写。 */
function provenanceOf(raw: unknown): { providerId?: string } | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const providerId = text((raw as Record<string, unknown>).providerId);
  return providerId === undefined ? undefined : { providerId };
}

/** 规整 Executor Session。 */
export function parseExecutorSession(raw: unknown): Parsed<ExecutorSession> {
  if (typeof raw !== 'object' || raw === null) return { ok: false, message: 'executorSession must be an object' };
  const value = raw as Record<string, unknown>;
  const id = text(value.id);
  const slug = text(value.slug);
  const name = text(value.name);
  const strategyId = text(value.strategyId);
  const execution = parseExecution(value.execution);
  const riskRuleId = text(value.riskRuleId);
  if (id === undefined) return { ok: false, message: 'executorSession.id is required' };
  if (slug === undefined || !/^[a-z0-9][a-z0-9-]{2,48}$/.test(slug)) return { ok: false, message: 'executorSession.slug is invalid' };
  if (name === undefined) return { ok: false, message: 'executorSession.name is required' };
  if (strategyId === undefined) return { ok: false, message: 'executorSession.strategyId is required' };
  if (!execution.ok) return { ok: false, message: execution.message };
  if (riskRuleId === undefined) return { ok: false, message: 'executorSession.riskRuleId is invalid' };
  const provenance = provenanceOf(value.provenance);
  return {
    ok: true,
    value: {
      id,
      slug,
      name,
      strategyId,
      execution: execution.value,
      sessionId: text(value.sessionId) ?? '',
      status: oneOf(value.status, RUN_STATUSES) ?? 'created',
      riskRuleId,
      createdAt: amount(value.createdAt) ?? 0,
      ...(normalizeRiskRuleConfig(value.riskRuleConfigSnapshot) === undefined ? {} : { riskRuleConfigSnapshot: normalizeRiskRuleConfig(value.riskRuleConfigSnapshot) }),
      ...(provenance === undefined ? {} : { provenance }),
      ...(value.killSwitch === true ? { killSwitch: true } : {}),
      ...(amount(value.startedAt) === undefined ? {} : { startedAt: amount(value.startedAt) }),
      ...(amount(value.stoppedAt) === undefined ? {} : { stoppedAt: amount(value.stoppedAt) }),
    },
  };
}


/**
 * 订单标的的结构化身份：venue/ticker 都非空才收，market 可选。
 * @param raw - 事件里的 `instrument` 字段。
 * @returns 规整后的身份；形状不对时 undefined（按旧事件处理）。
 */
function orderInstrumentOf(raw: unknown): OrderInstrumentRef | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const row = raw as Record<string, unknown>;
  const venue = text(row['venue']);
  const ticker = text(row['ticker']);
  if (venue === undefined || ticker === undefined) return undefined;
  const market = text(row['market']);
  return { venue, ticker, ...(market === undefined ? {} : { market }) };
}

/** 规整订单意图。 */
export function parseOrderIntent(raw: unknown): Parsed<OrderIntent> {
  if (typeof raw !== 'object' || raw === null) return { ok: false, message: 'intent must be an object' };
  const value = raw as Record<string, unknown>;
  const clientOrderId = text(value.clientOrderId);
  const executorSessionId = text(value.executorSessionId);
  const accountId = text(value.accountId);
  const instrument = orderInstrumentOf(value.instrument);
  const side: 'buy' | 'sell' | undefined = value.side === 'buy' || value.side === 'sell' ? value.side : undefined;
  const entryType = value.type === undefined
    ? 'limit' as const
    : (ORDER_ENTRY_TYPES as readonly string[]).includes(value.type as string) ? value.type as OrderEntryType : undefined;
  const qty = amount(value.qty);
  const notional = amount(value.notional);
  const limitPrice = amount(value.limitPrice);
  const referencePrice = amount(value.referencePrice);
  if (clientOrderId === undefined) return { ok: false, message: 'intent.clientOrderId is required' };
  if (executorSessionId === undefined) return { ok: false, message: 'intent.executorSessionId is required' };
  if (accountId === undefined) return { ok: false, message: 'intent.accountId is required' };
  if (instrument === undefined) return { ok: false, message: 'intent.instrument is required' };
  if (side === undefined) return { ok: false, message: 'intent.side is invalid' };
  if (entryType === undefined) return { ok: false, message: 'intent.type is invalid' };
  if (qty === undefined || qty <= 0) return { ok: false, message: 'intent.qty must be positive' };
  if (value.notional !== undefined && (notional === undefined || notional <= 0)) {
    return { ok: false, message: 'intent.notional must be positive' };
  }
  const limitLike = entryType === 'limit' || entryType === 'stop-limit' || entryType === 'take-profit-limit';
  const marketLike = entryType === 'market' || entryType === 'stop-market' || entryType === 'take-profit-market'
    || entryType === 'trailing-stop' || entryType === 'notional';
  if (limitLike && (limitPrice === undefined || limitPrice <= 0)) {
    return { ok: false, message: 'intent.limitPrice must be positive' };
  }
  if (marketLike && (referencePrice === undefined || referencePrice <= 0)) {
    return { ok: false, message: 'intent.referencePrice must be positive' };
  }
  const stopPrice = amount(value.stopPrice);
  if (value.stopPrice !== undefined && (stopPrice === undefined || stopPrice <= 0)) {
    return { ok: false, message: 'intent.stopPrice must be positive' };
  }
  const conditional = entryType === 'stop-limit' || entryType === 'stop-market'
    || entryType === 'take-profit-limit' || entryType === 'take-profit-market';
  if (conditional && stopPrice === undefined) return { ok: false, message: 'intent.stopPrice is required for conditional orders' };
  const trailing = typeof value.trailingStop === 'object' && value.trailingStop !== null
    ? value.trailingStop as Record<string, unknown>
    : undefined;
  const trailingPercent = amount(trailing?.['percent']);
  const trailingActivation = amount(trailing?.['activationPrice']);
  if (entryType === 'trailing-stop') {
    if (trailingPercent === undefined || trailingPercent <= 0 || trailingPercent > 20) {
      return { ok: false, message: 'intent.trailingStop.percent must be between 0 and 20' };
    }
    if (trailing?.['activationPrice'] !== undefined && (trailingActivation === undefined || trailingActivation <= 0)) {
      return { ok: false, message: 'intent.trailingStop.activationPrice must be positive' };
    }
  } else if (value.trailingStop !== undefined) {
    return { ok: false, message: 'intent.trailingStop is only valid for trailing-stop' };
  }
  if (stopPrice !== undefined && entryType === 'trailing-stop') {
    return { ok: false, message: 'intent.stopPrice cannot combine with trailingStop' };
  }
  const stopKind: 'stop' | 'take-profit' = entryType === 'take-profit-limit' || entryType === 'take-profit-market'
    ? 'take-profit'
    : 'stop';
  const timeInForce = value.timeInForce === undefined
    ? undefined
    : typeof value.timeInForce === 'string' && (TIME_IN_FORCES as readonly string[]).includes(value.timeInForce)
      ? value.timeInForce as (typeof TIME_IN_FORCES)[number]
      : undefined;
  if (value.timeInForce !== undefined && timeInForce === undefined) return { ok: false, message: 'intent.timeInForce is invalid' };
  if (timeInForce !== undefined && !limitLike) return { ok: false, message: 'intent.timeInForce is only valid on limit orders' };
  if (value.postOnly !== undefined && typeof value.postOnly !== 'boolean') return { ok: false, message: 'intent.postOnly must be boolean' };
  if (value.postOnly === true && !limitLike) return { ok: false, message: 'intent.postOnly is only valid on limit orders' };
  const leverage = amount(value.leverage);
  if (leverage !== undefined && (leverage < 1 || leverage > 125)) {
    return { ok: false, message: 'intent.leverage must be between 1 and 125' };
  }
  const orderClassRaw = value.orderClass;
  const orderClass: OrderClass | undefined = orderClassRaw === 'bracket' || orderClassRaw === 'oco' || orderClassRaw === 'oto'
    ? orderClassRaw : undefined;
  if (orderClassRaw !== undefined && orderClass === undefined) return { ok: false, message: 'intent.orderClass is invalid' };
  const takeProfitRaw = typeof value.takeProfit === 'object' && value.takeProfit !== null
    ? value.takeProfit as Record<string, unknown> : undefined;
  const takeProfitLimit = amount(takeProfitRaw?.['limitPrice']);
  if (value.takeProfit !== undefined && (takeProfitLimit === undefined || takeProfitLimit <= 0)) {
    return { ok: false, message: 'intent.takeProfit.limitPrice must be positive' };
  }
  const stopLossRaw = typeof value.stopLoss === 'object' && value.stopLoss !== null
    ? value.stopLoss as Record<string, unknown> : undefined;
  const stopLossStop = amount(stopLossRaw?.['stopPrice']);
  const stopLossLimit = amount(stopLossRaw?.['limitPrice']);
  if (value.stopLoss !== undefined && (stopLossStop === undefined || stopLossStop <= 0)) {
    return { ok: false, message: 'intent.stopLoss.stopPrice must be positive' };
  }
  if (stopLossRaw?.['limitPrice'] !== undefined && (stopLossLimit === undefined || stopLossLimit <= 0)) {
    return { ok: false, message: 'intent.stopLoss.limitPrice must be positive' };
  }
  if (orderClass === undefined && (value.takeProfit !== undefined || value.stopLoss !== undefined)) {
    return { ok: false, message: 'takeProfit / stopLoss require orderClass' };
  }
  const legCount = Number(takeProfitLimit !== undefined) + Number(stopLossStop !== undefined);
  if (orderClass === 'bracket' && legCount !== 2) return { ok: false, message: 'bracket requires takeProfit and stopLoss' };
  if (orderClass === 'oto' && legCount !== 1) return { ok: false, message: 'oto requires exactly one of takeProfit or stopLoss' };
  if (orderClass === 'oco') {
    if (entryType !== 'limit' || takeProfitLimit === undefined || stopLossStop === undefined) {
      return { ok: false, message: 'oco requires a limit order with takeProfit and stopLoss' };
    }
    if (Math.abs(takeProfitLimit - limitPrice!) > 1e-9) {
      return { ok: false, message: 'oco limitPrice must equal takeProfit.limitPrice' };
    }
  }
  const common = {
    clientOrderId,
    executorSessionId,
    accountId,
    instrument,
    side,
    qty,
    ...(notional === undefined ? {} : { notional }),
    ...(orderClass === undefined ? {} : { orderClass }),
    ...(takeProfitLimit === undefined ? {} : { takeProfit: { limitPrice: takeProfitLimit } }),
    ...(stopLossStop === undefined ? {} : { stopLoss: { stopPrice: stopLossStop, ...(stopLossLimit === undefined ? {} : { limitPrice: stopLossLimit }) } }),
    basis: text(value.basis) ?? '',
    ...(text(value.exitPlan) === undefined ? {} : { exitPlan: text(value.exitPlan) }),
    ...(value.reduceOnly === true ? { reduceOnly: true } : {}),
    ...(leverage === undefined ? {} : { leverage }),
    ...(stopPrice === undefined ? {} : { stopPrice }),
    ...(!conditional ? {} : { stopKind }),
    ...(timeInForce === undefined ? {} : { timeInForce }),
    ...(value.postOnly === true ? { postOnly: true } : {}),
    ...(entryType === 'trailing-stop' ? { trailingStop: { percent: trailingPercent as number, ...(trailingActivation === undefined ? {} : { activationPrice: trailingActivation }) } } : {}),
  };
  return limitLike
    ? { ok: true, value: { ...common, type: 'limit', limitPrice: limitPrice as number } }
    : { ok: true, value: { ...common, type: 'market', referencePrice: referencePrice as number } };
}
