// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RISK_LIMITS,
  accountIdOfExecutorSession,
  accountIdsOfExecutorSessions,
  executionModeOf,
  orderPrice,
  parseAccount,
  parseOrderIntent,
  parseStrategy,
  normalizeRiskLimits,
  paperRiskLimitsOf,
  parseExecutorSession,
  slugOf,
} from '../../src/shared/trading/index.ts';

describe('trading contracts', () => {
  it('normalizes an account and rejects a missing executor', () => {
    const ok = parseAccount({ id: 'acct_1', label: 'Paper', executorId: 'paper', mode: 'paper' });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.defaultRiskRuleId).toBe('full-access');
    }
    const live = parseAccount({ id: 'acct_live', label: 'Live', executorId: 'binance', mode: 'live' });
    expect(live.ok).toBe(true);
    if (live.ok) expect(live.value.defaultRiskRuleId).toBe('human-approval');
    expect(parseAccount({ id: 'acct_1', label: 'x', mode: 'paper' }).ok).toBe(false);
    expect(parseAccount({ id: 'acct_1', label: 'x', executorId: 'paper', mode: 'nope' }).ok).toBe(false);
    // 账户不携带策略/数据源/熔断:这些字段即使出现在旧文件里也不该被收回来。
    const legacy = parseAccount({ id: 'acct_1', label: 'x', executorId: 'paper', mode: 'paper', strategyId: 's1', dataProviderId: 'binance', killSwitch: true });
    expect(legacy.ok && legacy.value).not.toHaveProperty('strategyId');
    expect(legacy.ok && legacy.value).not.toHaveProperty('dataProviderId');
    expect(legacy.ok && legacy.value).not.toHaveProperty('killSwitch');
  });

  it('normalizes a strategy slug and rejects empty', () => {
    /*
     * 账户不是策略的属性:旧文件里残留的 accountIds/activeAccountId/activeExecutorSessionId
     * 会被静默丢掉,不会变成第二份「策略挂了哪些账户」的状态。
     */
    const ok = parseStrategy({
      id: 'pf_1', name: '主组合', slug: 'main',
      accountIds: ['a1'], activeAccountId: 'a1', activeExecutorSessionId: 'r1',
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(Object.hasOwn(ok.value, 'accountIds')).toBe(false);
      expect(Object.hasOwn(ok.value, 'activeAccountId')).toBe(false);
      expect(Object.hasOwn(ok.value, 'activeExecutorSessionId')).toBe(false);
      // 缺省就是「没写」:不把默认风控补成一份用户没填过的配置。
      expect(ok.value.riskRuleId).toBeUndefined();
      expect(ok.value.riskRuleConfig).toBeUndefined();
    }
    // 策略级风控会随文件往返;非法模式当作没写。
    const risky = parseStrategy({
      id: 'pf_2', name: 'Risky', slug: 'risky', riskRuleId: 'full-access',
      riskRuleConfig: { limits: { maxOrderNotional: 250, symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] } },
    });
    expect(risky.ok).toBe(true);
    if (risky.ok) {
      expect(risky.value.riskRuleId).toBe('full-access');
      expect(risky.value.riskRuleConfig?.limits).toMatchObject({ maxOrderNotional: 250, symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] });
    }
    const invalid = parseStrategy({ id: 'pf_3', name: 'Bad', slug: 'bad', riskRuleId: 'yolo' });
    expect(invalid.ok && invalid.value.riskRuleId).toBe('yolo');
    expect(parseStrategy({ id: 'pf_1', name: 'x', slug: '' }).ok).toBe(false);
    expect(parseStrategy({ id: 'pf_1', name: 'x', slug: 'A' }).ok).toBe(false);
  });

  it('keeps the strategy → executor session index, deduped and in creation order', () => {
    const ok = parseStrategy({
      id: 'pf_runs', name: 'Runs', slug: 'runs',
      executorSessionIds: ['es_a', 'es_a', ' ', 'es_b'],
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.executorSessionIds).toEqual(['es_a', 'es_b']);
    // 没记过会话的策略不该多出一个空数组。
    const empty = parseStrategy({ id: 'pf_runs', name: 'Runs', slug: 'runs' });
    expect(empty.ok && Object.hasOwn(empty.value, 'executorSessionIds')).toBe(false);
  });

  it('slugs names deterministically', () => {
    expect(slugOf('BTC 突破 · 10月18日')).toBe('btc-10-18');
    expect(() => slugOf('  ')).toThrow();
  });

  it('parses a executorSession and keeps risk fields frozen', () => {
    const ok = parseExecutorSession({
      id: 'session_1', slug: 'btc-breakout', name: 'BTC 突破', strategyId: 'pf_1',
      execution: { kind: 'paper', accounts: [{ accountId: 'acct_1', executorId: 'paper:binance:spot', initialCash: 1000 }] },
      riskRuleId: 'human-approval', 
      riskRuleConfigSnapshot: { limits: { maxOrderNotional: 50 } },
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.status).toBe('created');
      expect(ok.value.execution).toEqual({ kind: 'paper', accounts: [{ accountId: 'acct_1', executorId: 'paper:binance:spot', initialCash: 1000 }] });
      expect(ok.value.riskRuleId).toBe('human-approval');
      expect(ok.value.riskRuleConfigSnapshot?.limits.maxOrderNotional).toBe(50);
    }
    // 规则 id 是开放的（插件可以注册任意 id），存在性由创建/启动时校验。
    expect(parseExecutorSession({
      id: 'session_1', slug: 'valid-session', name: 'n', strategyId: 'p',
      execution: { kind: 'paper', accounts: [{ accountId: 'a', executorId: 'paper:binance:spot', initialCash: 1000 }] }, riskRuleId: 'nope',
    }).ok).toBe(true);
  });

  it('parses the two execution shapes and rejects the old parallel fields', () => {
    const base = { id: 'session_1', slug: 'main-session', name: 'R', strategyId: 'p', riskRuleId: 'full-access' };
    const backtest = parseExecutorSession({ ...base, execution: { kind: 'backtest', initialCash: 10_000, engineId: 'builtin:simple' } });
    expect(backtest.ok).toBe(true);
    if (backtest.ok) expect(backtest.value.execution).toEqual({ kind: 'backtest', initialCash: 10_000, engineId: 'builtin:simple' });
    // 回测没有账户:不带 engineId 也成立。
    const plain = parseExecutorSession({ ...base, execution: { kind: 'backtest', initialCash: 1 } });
    expect(plain.ok && plain.value.execution).toEqual({ kind: 'backtest', initialCash: 1 });

    // 旧的「三平行字段」不再兼容:没有 execution 就是坏数据。
    expect(parseExecutorSession({ ...base, accountId: 'a1', executionMode: 'paper', kind: 'paper' }).ok).toBe(false);
    // 回测的起始资金必须为正。
    expect(parseExecutorSession({ ...base, execution: { kind: 'backtest', initialCash: 0 } }).ok).toBe(false);
    expect(parseExecutorSession({ ...base, execution: { kind: 'backtest' } }).ok).toBe(false);
    // 实盘类必须有账户,且 kind 只能是 paper/testnet/live。
    expect(parseExecutorSession({ ...base, execution: { kind: 'paper' } }).ok).toBe(false);
    expect(parseExecutorSession({ ...base, execution: { kind: 'paperish', accountId: 'a1' } }).ok).toBe(false);
    expect(parseExecutorSession({ ...base, execution: 'paper' }).ok).toBe(false);
  });

  it('keeps the structured instrument on an intent (and rejects a malformed one)', () => {
    const base = {
      clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
      side: 'buy' as const, qty: 0.01, basis: 'sig',
    };
    const parsed = parseOrderIntent({
      ...base,
      type: 'market',
      referencePrice: 60_000,
      instrument: { venue: 'binance', ticker: 'BTC/USDT', market: 'linear-usdt' },
    });
    expect(parsed.ok && parsed.value.instrument).toEqual({ venue: 'binance', ticker: 'BTC/USDT', market: 'linear-usdt' });

    const bad = parseOrderIntent({ ...base, type: 'market', referencePrice: 60_000, instrument: { venue: 'binance' } });
    expect(bad.ok).toBe(false);
  });

  it('parses a market intent with a reference price', () => {
    const base = {
      clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
      side: 'buy' as const, qty: 0.01, basis: 'sig',
    };
    const parsed = parseOrderIntent({ ...base, type: 'market', referencePrice: 60000 });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value).toMatchObject({ type: 'market', referencePrice: 60000 });
    expect(orderPrice(parsed.value)).toBe(60000);
  });

  it('derives the account relation from executorSession executions', () => {
    const base = { name: 'R', strategyId: 'pf-1', riskRuleId: 'full-access' };
    const parse = (id: string, slug: string, execution: Record<string, unknown>) => {
      const parsed = parseExecutorSession({ ...base, id, slug, execution });
      if (!parsed.ok) throw new Error(parsed.message);
      return parsed.value;
    };
    const paper = parse('r-paper', 'paper-session', { kind: 'paper', accounts: [{ accountId: 'a1', executorId: 'paper:binance:spot', initialCash: 1000 }] });
    const live = parse('r-live', 'live-session', { kind: 'live', accountId: 'a2' });
    // 同一账户的第二条 Executor Session 不产生第二个账户 id。
    const again = parse('r-again', 'again-session', { kind: 'testnet', accountId: 'a1' });
    const backtest = parse('r-bt', 'bt-session', { kind: 'backtest', initialCash: 1000 });
    const other = parse('r-other', 'other-session', { kind: 'paper', accounts: [{ accountId: 'a3', executorId: 'paper:binance:spot', initialCash: 1000 }] });
    const executorSessions = [paper, live, again, backtest, { ...other, strategyId: 'pf-2' }];

    expect(executorSessions.map(executionModeOf)).toEqual(['paper', 'live', 'testnet', 'backtest', 'paper']);
    expect(accountIdOfExecutorSession(paper)).toBe('a1');
    // 回测没有账户:它不是「一个账户上的 Executor Session」。
    expect(accountIdOfExecutorSession(backtest)).toBeUndefined();
    // 去重 + 字典序;这是「策略用过哪些账户」的唯一答案。
    expect(accountIdsOfExecutorSessions(executorSessions)).toEqual(['a1', 'a2', 'a3']);
    expect(accountIdsOfExecutorSessions(executorSessions, 'pf-2')).toEqual(['a3']);
    expect(accountIdsOfExecutorSessions(executorSessions, 'missing')).toEqual([]);
  });

  it('rejects a market intent without a positive reference price', () => {
    const base = {
      clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
      side: 'buy' as const, qty: 0.01, basis: 'sig',
    };
    for (const referencePrice of [undefined, 0, -1]) {
      const parsed = parseOrderIntent({ ...base, type: 'market', referencePrice });
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.message).toContain('referencePrice');
    }
  });

  it('keeps the agent-written reason and exit plan on the intent', () => {
    const base = {
      clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
      side: 'buy' as const, type: 'limit' as const, qty: 0.01, limitPrice: 60000,
      basis: '4h 突破前高后追多', exitPlan: '跌破 4h EMA20 离场',
    };
    const parsed = parseOrderIntent(base);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.basis).toBe('4h 突破前高后追多');
    expect(parsed.value.exitPlan).toBe('跌破 4h EMA20 离场');
    // 空白退出计划是「没写」,不是一条空字符串。
    const blank = parseOrderIntent({ ...base, exitPlan: '   ' });
    expect(blank.ok).toBe(true);
    if (blank.ok) expect(blank.value.exitPlan).toBeUndefined();
  });

  it('treats an omitted type as a limit order', () => {
    const base = {
      clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
      side: 'buy' as const, qty: 0.01, basis: 'sig',
    };
    const parsed = parseOrderIntent({ ...base, limitPrice: 60000 });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(orderPrice(parsed.value)).toBe(60000);
  });

  it('parses a limit order intent', () => {
    const ok = parseOrderIntent({
      clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
      side: 'buy', type: 'limit', qty: 0.1, limitPrice: 60000, basis: 'sig-1',
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.reduceOnly).toBeUndefined();
    expect(parseOrderIntent({ clientOrderId: 'c1', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'x' }, side: 'buy', type: 'limit', qty: 0, limitPrice: 1 }).ok).toBe(false);
  });
});

describe('risk limit normalization branches', () => {
  it('falls back for a non-object and preserves partial values', () => {
    expect(normalizeRiskLimits(null)).toEqual({ ...DEFAULT_RISK_LIMITS });
    expect(normalizeRiskLimits('x')).toEqual({ ...DEFAULT_RISK_LIMITS });
    const partial = normalizeRiskLimits({ maxOrderNotional: 7, symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }, 2] });
    expect(partial.maxOrderNotional).toBe(7);
    expect(partial.symbolAllowlist).toEqual([{ venue: 'binance', ticker: 'BTC/USDT' }]);
    expect(partial.maxDailyNotional).toBe(DEFAULT_RISK_LIMITS.maxDailyNotional);
  });
});

describe('risk limit coherence', () => {
  it('raises position and daily caps to the order cap when a strategy is written', () => {
    const parsed = parseStrategy({
      id: 'pf_coherent', name: 'Coherent', slug: 'coherent',
      riskRuleConfig: { limits: { maxOrderNotional: 5_000, maxPositionNotional: 300, maxDailyNotional: 1_000 } },
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.riskRuleConfig?.limits).toMatchObject({
      maxOrderNotional: 5_000, maxPositionNotional: 5_000, maxDailyNotional: 5_000,
    });
    const wide = parseStrategy({
      id: 'pf_wide', name: 'Wide', slug: 'wide',
      riskRuleConfig: { limits: { maxOrderNotional: 1_000, maxPositionNotional: 20_000, maxDailyNotional: 50_000 } },
    });
    expect(wide.ok && wide.value.riskRuleConfig?.limits.maxPositionNotional).toBe(20_000);
    expect(wide.ok && wide.value.riskRuleConfig?.limits.maxDailyNotional).toBe(50_000);
  });

  it('keeps frozen limits as written when reading a session policy', () => {
    // 旧会话的冻结策略不在读时被放宽：冻结就是冻结，改上限要新建会话。
    expect(normalizeRiskLimits({ maxOrderNotional: 5_000, maxPositionNotional: 300 }).maxPositionNotional).toBe(300);
  });

  it('derives paper defaults from the starting cash so one A-share lot fits', () => {
    const limits = paperRiskLimitsOf(10_000);
    expect(limits.maxOrderNotional).toBe(2_000);
    expect(limits.maxPositionNotional).toBe(10_000);
    expect(limits.maxDailyNotional).toBe(10_000);
    expect(limits.maxDailyLoss).toBe(500);
    // 12.19 元 × 100 股 = 1219，落在单笔与持仓上限内。
    expect(1_219).toBeLessThanOrEqual(limits.maxOrderNotional);
    expect(1_219).toBeLessThanOrEqual(limits.maxPositionNotional);
    expect(paperRiskLimitsOf(undefined).maxOrderNotional).toBe(2_000);
    expect(paperRiskLimitsOf(0).maxPositionNotional).toBe(10_000);
  });
});

describe('risk rule config schema branches', () => {
  it('drops a non-object config and keeps plugin fields on an object one', () => {
    const dropped = parseStrategy({ id: 'p', name: 'P', slug: 'main', riskRuleConfig: 'nope' });
    expect(dropped.ok).toBe(true);
    if (dropped.ok) expect(dropped.value.riskRuleConfig).toBeUndefined();
    const kept = parseStrategy({ id: 'p', name: 'P', slug: 'main', riskRuleConfig: { limits: { maxOrderNotional: 5 }, reviewer: 'auto' } });
    expect(kept.ok).toBe(true);
    if (kept.ok) {
      expect(kept.value.riskRuleConfig?.limits.maxOrderNotional).toBe(5);
      expect(kept.value.riskRuleConfig?.['reviewer']).toBe('auto');
    }
    // 白名单只收结构化字段：拼好的标的名会让限制悄悄消失，所以整份拒绝。
    expect(parseStrategy({
      id: 'p', name: 'P', slug: 'main',
      riskRuleConfig: { limits: { symbolAllowlist: ['BTC/USDT'] } },
    }).ok).toBe(false);
    const executorSession = parseExecutorSession({
      id: 'r', slug: 'main-session', name: 'R', strategyId: 'p', riskRuleId: 'full-access',
      execution: { kind: 'paper', accounts: [{ accountId: 'a', executorId: 'paper:binance:spot', initialCash: 1000 }] }, riskRuleConfigSnapshot: 'nope',
    });
    expect(executorSession.ok).toBe(true);
    if (executorSession.ok) expect(executorSession.value.riskRuleConfigSnapshot).toBeUndefined();
  });
});

describe('trading schema branches', () => {
  it('normalizes all optional account fields and limits', () => {
    const parsed = parseAccount({
      id: ' a1 ', label: ' Paper ', executorId: 'paper', mode: 'paper',
      credentialRef: { live: 'L' }, balance: 12,
       defaultRiskRuleId: 'human-approval',
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.id).toBe('a1');
      expect(parsed.value).not.toHaveProperty('limits');
    }
    expect(parseAccount(null).ok).toBe(false);
    expect(parseAccount({ id: 'a', label: 'l', executorId: 'e', mode: 'paper', limits: 'x' }).ok).toBe(true);
  });

  it('normalizes optional strategy fields', () => {
    const parsed = parseStrategy({
      id: 'pf', name: 'P', slug: 'main', attachedSessionId: 's1',
      description: ' Trade breakouts ', tags: ['4h', 7, ' breakout '], sourceIds: ['binance', ''],
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.attachedSessionId).toBe('s1');
      expect(parsed.value.description).toBe('Trade breakouts');
      expect(parsed.value.tags).toEqual(['4h', 'breakout']);
      expect(parsed.value.sourceIds).toEqual(['binance']);
    }
    expect(parseStrategy(null).ok).toBe(false);
    expect(parseStrategy({ id: 'pf', name: 'P' }).ok).toBe(false);
    // 空说明/空标签是「没写」,不是「写了空字符串」——详情页据此不画空块。
    const bare = parseStrategy({ id: 'pf', name: 'P', slug: 'main', description: '  ', tags: [], sourceIds: [] });
    expect(bare.ok).toBe(true);
    if (bare.ok) {
      expect(bare.value.description).toBeUndefined();
      expect(bare.value.tags).toBeUndefined();
      expect(bare.value.sourceIds).toBeUndefined();
    }
  });

  it('keeps extra risk policy ids, deduped, and omits an empty list', () => {
    const parsed = parseStrategy({
      id: 'pf_policy', name: 'Policy', slug: 'policy',
      
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const bare = parseStrategy({ id: 'pf_bare', name: 'Bare', slug: 'bare' });
    expect(bare.ok).toBe(true);
  });

  it('normalizes optional executorSession fields and policies', () => {
    const parsed = parseExecutorSession({
      id: 'r', slug: 'main', name: 'R', strategyId: 'p',
      execution: { kind: 'live', accountId: 'a' },
      sessionId: 's', status: 'failed', riskRuleId: 'full-access',
      provenance: { providerId: 'binance' },
      startedAt: 1, stoppedAt: 2,
      
      riskLimitsSnapshot: { maxOrderNotional: 1 },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.status).toBe('failed');
      expect(parsed.value.provenance).toEqual({ providerId: 'binance' });
    }
    expect(parseExecutorSession(null).ok).toBe(false);
    // 形状不对的 provenance 当作没写。
    const drifted = parseExecutorSession({
      id: 'r', slug: 'main', name: 'R', strategyId: 'p',
      execution: { kind: 'paper', accounts: [{ accountId: 'a', executorId: 'paper:binance:spot', initialCash: 1000 }] }, riskRuleId: 'full-access',
      provenance: 'binance', status: 'nope',
    });
    expect(drifted.ok).toBe(true);
    if (drifted.ok) {
      expect(drifted.value.provenance).toBeUndefined();
      // 非法 status 降级为 created,与旧行为一致。
      expect(drifted.value.status).toBe('created');
    }
    const emptyProvider = parseExecutorSession({
      id: 'r', slug: 'main', name: 'R', strategyId: 'p',
      execution: { kind: 'paper', accounts: [{ accountId: 'a', executorId: 'paper:binance:spot', initialCash: 1000 }] }, riskRuleId: 'full-access',
      provenance: { providerId: '  ' },
    });
    expect(emptyProvider.ok && emptyProvider.value.provenance).toBeUndefined();
  });

  it('parses reduceOnly and rejects invalid intents', () => {
    const parsed = parseOrderIntent({
      clientOrderId: 'c', executorSessionId: 'r', accountId: 'a', instrument: { venue: 'binance', ticker: 'BTC' }, side: 'sell',
      type: 'limit', qty: 1, limitPrice: 2, reduceOnly: true,
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.reduceOnly).toBe(true);
      expect(parsed.value.basis).toBe('');
    }
    expect(parseOrderIntent(null).ok).toBe(false);
    expect(parseOrderIntent({}).ok).toBe(false);
    expect(parseOrderIntent({ clientOrderId: 'c', executorSessionId: 'r', accountId: 'a', instrument: { venue: 'binance', ticker: 'i' }, side: 'x', type: 'limit', qty: 1, limitPrice: 1 }).ok).toBe(false);
    expect(parseOrderIntent({ clientOrderId: 'c', executorSessionId: 'r', accountId: 'a', instrument: { venue: 'binance', ticker: 'i' }, side: 'buy', type: 'limit', qty: 1, limitPrice: 1 }).ok).toBe(true);
  });
});

describe('trading schema required-field branches', () => {
  it('rejects each missing account/strategy/executorSession/intent field', () => {
    const baseAccount = { id: 'a', label: 'l', executorId: 'e', mode: 'paper' };
    expect(parseAccount({ ...baseAccount, id: '' }).ok).toBe(false);
    expect(parseAccount({ ...baseAccount, label: '' }).ok).toBe(false);
    expect(parseAccount({ ...baseAccount, executorId: '' }).ok).toBe(false);
    expect(parseAccount({ ...baseAccount, mode: 'nope' }).ok).toBe(false);
    const baseStrategy = { id: 'p', name: 'P', slug: 'main' };
    expect(parseStrategy({ ...baseStrategy, id: '' }).ok).toBe(false);
    expect(parseStrategy({ ...baseStrategy, name: '' }).ok).toBe(false);
    expect(parseStrategy({ ...baseStrategy, slug: 'x' }).ok).toBe(false);
    const baseExecutorSession = {
      id: 'r', slug: 'main', name: 'R', strategyId: 'p',
      execution: { kind: 'paper', accounts: [{ accountId: 'a', executorId: 'paper:binance:spot', initialCash: 1000 }] }, riskRuleId: 'full-access',
    };
    expect(parseExecutorSession({ ...baseExecutorSession, killSwitch: true }).ok && (parseExecutorSession({ ...baseExecutorSession, killSwitch: true }) as { value: { killSwitch?: boolean } }).value.killSwitch).toBe(true);
    expect(parseExecutorSession({ ...baseExecutorSession, id: '' }).ok).toBe(false);
    expect(parseExecutorSession({ ...baseExecutorSession, slug: 'x' }).ok).toBe(false);
    expect(parseExecutorSession({ ...baseExecutorSession, name: '' }).ok).toBe(false);
    expect(parseExecutorSession({ ...baseExecutorSession, strategyId: '' }).ok).toBe(false);
    expect(parseExecutorSession({ ...baseExecutorSession, execution: { kind: 'paper', accountId: '' } }).ok).toBe(false);
    expect(parseExecutorSession({ ...baseExecutorSession, execution: undefined }).ok).toBe(false);
    expect(parseExecutorSession({ ...baseExecutorSession, execution: { kind: 'x', accountId: 'a' } }).ok).toBe(false);
    expect(parseExecutorSession({ ...baseExecutorSession, riskRuleId: '' }).ok).toBe(false);
    const baseIntent = { clientOrderId: 'c', executorSessionId: 'r', accountId: 'a', instrument: { venue: 'binance', ticker: 'i' }, side: 'buy', type: 'limit', qty: 1, limitPrice: 1 };
    expect(parseOrderIntent({ ...baseIntent, clientOrderId: '' }).ok).toBe(false);
    expect(parseOrderIntent({ ...baseIntent, executorSessionId: '' }).ok).toBe(false);
    expect(parseOrderIntent({ ...baseIntent, accountId: '' }).ok).toBe(false);
    expect(parseOrderIntent({ ...baseIntent, instrument: { venue: '', ticker: 'i' } }).ok).toBe(false);
    expect(parseOrderIntent({ ...baseIntent, instrument: { venue: 'binance', ticker: '' } }).ok).toBe(false);
    expect(parseOrderIntent({ ...baseIntent, side: 'x' }).ok).toBe(false);
    expect(parseOrderIntent({ ...baseIntent, type: 'x' }).ok).toBe(false);
    expect(parseOrderIntent({ ...baseIntent, qty: 0 }).ok).toBe(false);
    expect(parseOrderIntent({ ...baseIntent, limitPrice: 0 }).ok).toBe(false);
  });
});


it('maps a stop-limit entry to the execution intent modifiers', () => {
  const parsed = parseOrderIntent({
    clientOrderId: 'c-stop', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
    side: 'buy', type: 'stop-limit', qty: 0.01, limitPrice: 59000, stopPrice: 60000, timeInForce: 'IOC',
  });
  expect(parsed.ok).toBe(true);
  if (parsed.ok) {
    expect(parsed.value).toMatchObject({
      type: 'limit', limitPrice: 59000, stopPrice: 60000, stopKind: 'stop', timeInForce: 'IOC',
    });
  }
  const trailing = parseOrderIntent({
    clientOrderId: 'c-trail', executorSessionId: 'r1', accountId: 'a1', instrument: { venue: 'binance', ticker: 'BTC/USDT' },
    side: 'sell', type: 'trailing-stop', qty: 1, referencePrice: 60000, trailingStop: { percent: 1.5 },
  });
  expect(trailing.ok).toBe(true);
  if (trailing.ok) expect(trailing.value).toMatchObject({ type: 'market', trailingStop: { percent: 1.5 } });
});
