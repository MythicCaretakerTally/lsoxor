// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { defaultPaperRiskLimits, strategySessionDefaults } from '../../../src/host/trading/executor-session-create.ts';
import { DEFAULT_RISK_LIMITS } from '../../../src/shared/trading/index.ts';

const LIMITS = { ...DEFAULT_RISK_LIMITS, symbolAllowlist: [{ venue: 'binance', ticker: 'BTC/USDT' }] };
const STRATEGY = {
  riskRuleId: 'human-approval',
  riskRuleConfig: { limits: LIMITS },
} as const;

describe('strategySessionDefaults', () => {
  it('derives instruments and risk policy from the strategy', () => {
    expect(strategySessionDefaults({
      strategy: STRATEGY,
      accountInstruments: undefined,
      riskMode: undefined,
      providedPolicies: undefined,
    })).toEqual({
      instruments: [{ venue: 'binance', ticker: 'BTC/USDT' }],
      risk: {
        version: 1,
        value: { mode: 'human-approval', limits: LIMITS },
      },
    });
  });

  it('lets explicit account instruments, riskMode and provided policy win over the strategy', () => {
    expect(strategySessionDefaults({
      strategy: STRATEGY,
      accountInstruments: [{ venue: 'binance', ticker: 'SOL/USDT' }],
      riskMode: 'full-access',
      providedPolicies: {
        risk: { version: 2, value: { limits: { symbolAllowlist: [{ venue: 'binance', ticker: 'ETH/USDT' }] } } },
      },
    })).toEqual({
      instruments: [{ venue: 'binance', ticker: 'SOL/USDT' }],
      risk: {
        version: 2,
        value: { mode: 'full-access', limits: { symbolAllowlist: [{ venue: 'binance', ticker: 'ETH/USDT' }] } },
      },
    });
  });

  it('derives instruments only from allowlist entries of the account venue', () => {
    expect(strategySessionDefaults({
      strategy: {
        riskRuleId: 'full-access',
        riskRuleConfig: {
          limits: {
            ...DEFAULT_RISK_LIMITS,
            symbolAllowlist: [
              { venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT' },
              { venue: 'coinbase', ticker: 'BTC-USD' },
            ],
          },
        },
      },
      accountVenue: 'binance',
      accountInstruments: undefined,
      riskMode: undefined,
      providedPolicies: undefined,
    }).instruments).toEqual([{ venue: 'binance', market: 'linear-usdt', ticker: 'BTC/USDT' }]);
  });

  it('falls back to human-approval and no limits when no strategy is given', () => {
    expect(strategySessionDefaults({
      strategy: undefined,
      accountInstruments: undefined,
      riskMode: undefined,
      providedPolicies: undefined,
    })).toEqual({
      instruments: [],
      risk: { version: 1, value: { mode: 'human-approval' } },
    });
  });

  it('keeps an empty strategy allowlist as an empty (unrestricted) instrument list', () => {
    expect(strategySessionDefaults({
      strategy: { riskRuleId: 'full-access', riskRuleConfig: { limits: { ...DEFAULT_RISK_LIMITS, symbolAllowlist: [] } } },
      accountInstruments: undefined,
      riskMode: undefined,
      providedPolicies: undefined,
    }).instruments).toEqual([]);
  });
});


describe('defaultPaperRiskLimits', () => {
  it('derives a tradable set from the largest paper cash', () => {
    const limits = defaultPaperRiskLimits({
      accounts: [
        { mode: 'paper', initialCash: 10_000 },
        { mode: 'paper', initialCash: 100_000 },
      ],
      strategyLimits: undefined,
      providedRiskLimits: undefined,
    });
    expect(limits).toMatchObject({
      maxOrderNotional: 20_000,
      maxPositionNotional: 100_000,
      maxDailyNotional: 100_000,
      maxDailyLoss: 5_000,
    });
    // 一手 1219 元必须落在单笔与持仓上限内。
    expect(limits?.maxOrderNotional ?? 0).toBeGreaterThanOrEqual(1_219);
  });

  it('does not touch live/testnet or sessions with explicit limits', () => {
    const base = { providedRiskLimits: undefined, strategyLimits: undefined };
    expect(defaultPaperRiskLimits({ ...base, accounts: [{ mode: 'live', initialCash: 100_000 }] })).toBeUndefined();
    expect(defaultPaperRiskLimits({
      ...base,
      accounts: [{ mode: 'paper', initialCash: 100_000 }],
      strategyLimits: { maxOrderNotional: 1 },
    })).toBeUndefined();
    expect(defaultPaperRiskLimits({
      ...base,
      accounts: [{ mode: 'paper', initialCash: 100_000 }],
      providedRiskLimits: { maxOrderNotional: 1 },
    })).toBeUndefined();
  });
});
