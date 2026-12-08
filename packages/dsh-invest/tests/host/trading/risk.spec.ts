// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  checkRiskLimits,
  createFullAccessRule,
  createHumanApprovalRule,
  createRiskRuleRegistry,
  evaluateRisk,
  type RiskInput,
  type RiskRule,
} from '../../../src/host/trading/risk.ts';
import { DEFAULT_RISK_LIMITS, DEFAULT_RISK_RULE_CONFIG, type OrderInstrumentRef, type RiskLimits, type RiskRuleConfig } from '../../../src/shared/trading/index.ts';

const BTC: OrderInstrumentRef = { venue: 'binance', ticker: 'BTC/USDT' };
const ETH: OrderInstrumentRef = { venue: 'binance', ticker: 'ETH/USDT' };

function input(overrides: {
  limits?: Partial<RiskLimits>;
  killSwitch?: boolean;
  status?: RiskInput['executorSession']['status'];
  state?: RiskInput['account']['state'];
  notional?: number;
  filled?: number;
  open?: number;
  accepted?: number;
  position?: number;
  equity?: number;
  pnl?: number;
  drawdown?: number;
  losses?: number;
  slippage?: number;
  source?: RiskInput['market']['sourceState'];
  reduceOnly?: boolean;
} = {}): RiskInput {
  const limits: RiskLimits = {
    ...DEFAULT_RISK_LIMITS,
    symbolAllowlist: [BTC],
    ...overrides.limits,
  };
  const qty = (overrides.notional ?? 60) / 60000;
  return {
    at: 1000,
    account: { id: 'a1', state: overrides.state ?? 'connected' },
    executorSession: { id: 'r1', status: overrides.status ?? 'running' },
    intent: {
      clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy',
      type: 'limit', qty, limitPrice: 60000, basis: 'sig',
      ...(overrides.reduceOnly === true ? { reduceOnly: true } : {}),
    },
    exposure: {
      positions: [{ instrument: { venue: 'binance', ticker: 'BTC/USDT' }, notional: overrides.position ?? 0 }],
      drawdownPct: overrides.drawdown ?? 0,
      consecutiveLosses: overrides.losses ?? 0,
      ...(overrides.equity === undefined ? {} : { equity: overrides.equity }),
    },
    day: {
      filledNotional: overrides.filled ?? 0,
      ...(overrides.open === undefined ? {} : { openNotional: overrides.open }),
      acceptedOrders: overrides.accepted ?? 0,
      pnl: overrides.pnl ?? 0,
    },
    market: {
      sourceState: overrides.source ?? 'ready',
      slippageBps: overrides.slippage ?? 0,
    },
    killSwitch: overrides.killSwitch ?? false,
  };
}

const allow: RiskRule = {
  id: 'test:allow',
  evaluate: () => ({ decision: 'allow', code: 'ok', detail: 'ok' }),
};

const ask: RiskRule = {
  id: 'test:ask',
  evaluate: () => ({ decision: 'ask', code: 'need-human', detail: 'ask' }),
};

const deny: RiskRule = {
  id: 'test:deny',
  evaluate: () => ({ decision: 'deny', code: 'nope', detail: 'deny' }),
};

async function executorSession(rules: RiskRule[], value: RiskInput) {
  return evaluateRisk({ rules, input: value, config: { limits: { ...DEFAULT_RISK_LIMITS, symbolAllowlist: [BTC] } }, timeoutMs: 20 });
}

/** 硬上限检查的测试入口：规则配置里的 limits。 */
async function core(overrides: Parameters<typeof input>[0] = {}) {
  return checkRiskLimits(input(overrides), { ...DEFAULT_RISK_LIMITS, symbolAllowlist: [BTC], ...overrides.limits });
}


describe('risk chain', () => {
  it('allows an order inside core:limits', async () => {
    const verdict = await executorSession([createFullAccessRule()], input());
    expect(verdict.decision).toBe('allow');
  });

  it('denies order notional and daily caps', async () => {
    await expect(core({ notional: 101 })).resolves.toMatchObject({ decision: 'deny', code: 'max-order-notional' });
    await expect(core({ filled: 950 })).resolves.toMatchObject({ decision: 'deny', code: 'max-daily-notional' });
    // 杠杆：总敞口（持仓 + 在挂 + 本单）除以权益。
    await expect(core({ limits: { maxLeverage: 2, maxPositionNotional: 100000 }, equity: 1000, position: 2100 })).resolves.toMatchObject({ decision: 'deny', code: 'max-leverage' });
    await expect(core({ limits: { maxLeverage: 2, maxPositionNotional: 100000 }, equity: 1000, position: 100 })).resolves.toMatchObject({ decision: 'allow' });
    // 没有权益（paper/回测）时这条不生效；否则 paper 账户会被一个假权益判死。
    await expect(core({ limits: { maxLeverage: 2, maxPositionNotional: 100000 } })).resolves.toMatchObject({ decision: 'allow' });
    // 挂单占用的名义与已成交的一起算：否则拆单挂着就能绕开日上限。
    await expect(core({ filled: 400, open: 600 })).resolves.toMatchObject({ decision: 'deny', code: 'max-daily-notional' });
    await expect(core({ filled: 400, open: 500 })).resolves.toMatchObject({ decision: 'allow' });
    await expect(core({ accepted: 20 })).resolves.toMatchObject({ decision: 'deny', code: 'max-daily-orders' });
  });

  it('treats an empty allowlist as unrestricted', async () => {
    await expect(core({ limits: { symbolAllowlist: [] } })).resolves.toMatchObject({ decision: 'allow' });
  });

  it('matches the allowlist by venue, market and ticker', async () => {
    await expect(core({ limits: { symbolAllowlist: [{ venue: 'BINANCE', ticker: 'btc/usdt' }] } }))
      .resolves.toMatchObject({ decision: 'allow' });
    await expect(core({ limits: { symbolAllowlist: [{ venue: 'binance', market: 'spot', ticker: 'BTC/USDT' }] } }))
      .resolves.toMatchObject({ decision: 'deny', code: 'symbol-not-allowed' });
    await expect(core({ limits: { symbolAllowlist: [{ venue: 'coinbase', ticker: 'BTC/USDT' }] } }))
      .resolves.toMatchObject({ decision: 'deny', code: 'symbol-not-allowed' });
  });

  it('denies symbol, position, loss, drawdown, consecutive loss and slippage', async () => {
    await expect(core({ limits: { symbolAllowlist: [ETH] } })).resolves.toMatchObject({ decision: 'deny', code: 'symbol-not-allowed' });
    await expect(core({ position: 290 })).resolves.toMatchObject({ decision: 'deny', code: 'max-position-notional' });
    await expect(core({ pnl: -100 })).resolves.toMatchObject({ decision: 'deny', code: 'max-daily-loss' });
    await expect(core({ drawdown: 10 })).resolves.toMatchObject({ decision: 'deny', code: 'max-drawdown' });
    await expect(core({ losses: 3 })).resolves.toMatchObject({ decision: 'deny', code: 'consecutive-losses' });
    await expect(core({ slippage: 51 })).resolves.toMatchObject({ decision: 'deny', code: 'max-slippage' });
  });

  it('allows values just inside the drawdown, streak and slippage boundaries', async () => {
    await expect(core({ drawdown: 9, losses: 2, slippage: 50, pnl: -99, accepted: 19, filled: 900, position: 0 }))
      .resolves.toMatchObject({ decision: 'allow' });
  });

  it('allows reduce-only when the source is stale, denies new exposure', async () => {
    await expect(core({ source: 'degraded' })).resolves.toMatchObject({ decision: 'deny', code: 'stale-market-data' });
    await expect(core({ source: 'degraded', reduceOnly: true, position: 600 })).resolves.toMatchObject({ decision: 'allow' });
    await expect(core({ reduceOnly: true })).resolves.toMatchObject({ decision: 'deny', code: 'reduce-only-no-position' });
  });

  it('hard preconditions deny before any policy', async () => {
    await expect(executorSession([allow], input({ status: 'stopped' }))).resolves.toMatchObject({ decision: 'deny', code: 'session-not-running' });
    await expect(executorSession([allow], input({ killSwitch: true }))).resolves.toMatchObject({ decision: 'deny', code: 'kill-switch' });
    await expect(executorSession([allow], input({ state: 'unauthorized' }))).resolves.toMatchObject({ decision: 'deny', code: 'account-unavailable' });
  });

  it('passes ask through for the order gate to require human approval', async () => {
    await expect(executorSession([ask], input())).resolves.toMatchObject({ decision: 'ask', code: 'need-human' });
    await expect(executorSession([createHumanApprovalRule()], input())).resolves.toMatchObject({ decision: 'ask' });
    await expect(executorSession([createFullAccessRule()], input())).resolves.toMatchObject({ decision: 'allow' });
  });

  it('deny wins over ask and allow', async () => {
    await expect(executorSession([allow, ask, deny], input())).resolves.toMatchObject({ decision: 'deny', code: 'nope' });
  });

  it('fails closed on throw and timeout', async () => {
    const throwing: RiskRule = { id: 'test:throw', evaluate: () => { throw new Error('boom'); } };
    await expect(executorSession([throwing], input())).resolves.toMatchObject({ decision: 'deny', code: 'risk-rule-error' });
    const hanging: RiskRule = { id: 'test:hang', evaluate: () => new Promise(() => {}) };
    await expect(executorSession([hanging], input())).resolves.toMatchObject({ decision: 'deny', code: 'risk-rule-error' });
  });

  it('lets the human rule resolve ask through approval or its own callback', async () => {
    const rule = createHumanApprovalRule();
    const config = { limits: { ...DEFAULT_RISK_LIMITS, symbolAllowlist: [BTC] } };
    await expect(rule.resolveAsk?.(input(), config, { approval: 'allowed-once' })).resolves.toMatchObject({ decision: 'allow' });
    await expect(rule.resolveAsk?.(input(), config, { approval: 'rejected' })).resolves.toMatchObject({ decision: 'deny', code: 'approval-rejected' });
    await expect(rule.resolveAsk?.(input(), config, {})).resolves.toMatchObject({ decision: 'deny', code: 'approval-unavailable' });
    const seen: unknown[] = [];
    await expect(rule.resolveAsk?.(input(), config, {
      approve: async (request) => { seen.push(request); return 'allowed-once'; },
    })).resolves.toMatchObject({ decision: 'allow' });
    expect(seen[0]).toMatchObject({ kind: 'order', instrument: { venue: 'binance', ticker: 'BTC/USDT' } });
  });

  it('builds a market approval spec and honors custom labels', async () => {
    const market: RiskInput = {
      ...input(),
      intent: { clientOrderId: 'm1', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' }, side: 'buy', type: 'market', qty: 0.01, referencePrice: 60000, basis: '' },
    };
    const config = {
      limits: { ...DEFAULT_RISK_LIMITS, symbolAllowlist: [BTC] },
      approval: { header: 'Review', approveLabel: 'Yes', rejectLabel: 'No' },
    };
    let spec: Record<string, unknown> | undefined;
    await createHumanApprovalRule().resolveAsk?.(market, config, {
      approve: async (request) => { spec = request as unknown as Record<string, unknown>; return 'allowed-once'; },
    });
    expect(spec).toMatchObject({ kind: 'order', type: 'market', referencePrice: 60000 });
  });

  it('reads limits from the rule config, not an account', async () => {
    const full = createFullAccessRule();
    expect(await full.evaluate(input({ notional: 101 }), { limits: { ...DEFAULT_RISK_LIMITS, symbolAllowlist: [BTC] } }))
      .toMatchObject({ decision: 'deny', code: 'max-order-notional' });
    expect(await full.evaluate(input({ notional: 60 }), { limits: { ...DEFAULT_RISK_LIMITS, symbolAllowlist: [BTC] } }))
      .toMatchObject({ decision: 'allow' });
  });

  it('registry rejects empty and duplicate ids and disposes idempotently', () => {
    const registry = createRiskRuleRegistry();
    expect(() => registry.register({ id: ' ', evaluate: () => ({ decision: 'allow', code: 'ok', detail: '' }) })).toThrow('id is empty');
    const dispose = registry.register(allow);
    expect(() => registry.register(allow)).toThrow('already registered');
    expect(registry.list()).toHaveLength(1);
    dispose();
    dispose();
    expect(registry.list()).toHaveLength(0);
  });

  it('exposes the built-in rule ids', () => {
    expect(createFullAccessRule()).toMatchObject({ id: 'full-access', builtin: true });
    expect(createHumanApprovalRule()).toMatchObject({ id: 'human-approval', builtin: true });
  });
  it('uses referencePrice for a market notional', async () => {
    const base = input({ limits: { maxOrderNotional: 100 } });
    const market: RiskInput = {
      ...base,
      intent: {
        clientOrderId: 'c-market', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
        side: 'buy', type: 'market', qty: 0.01, referencePrice: 60000, basis: 'sig',
      },
    };
    const verdict = await checkRiskLimits(market, { ...DEFAULT_RISK_LIMITS, symbolAllowlist: [BTC], maxOrderNotional: 100 });
    expect(verdict).toMatchObject({ decision: 'deny', code: 'max-order-notional' });
  });

});

describe('金额单的风控名义', () => {
  it('按 notional 计名义，而不是 qty × 价格', () => {
    const base = input();
    const intent = { ...base.intent, qty: 1, limitPrice: 60000, notional: 500 };
    const verdict = checkRiskLimits({ ...base, intent }, { ...DEFAULT_RISK_LIMITS, symbolAllowlist: [BTC], maxOrderNotional: 1000, maxDailyNotional: 1000, maxPositionNotional: 1000 });
    expect(verdict).toMatchObject({ decision: 'allow' });
  });
});
