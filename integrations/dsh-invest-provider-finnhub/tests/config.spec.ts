// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { Config, readPlan } from '../src/config.ts';
import { PLAN_BUDGET } from '../src/shared/descriptor.ts';

describe('Config', () => {
  it('plan 缺省 free，坏值也回 free', () => {
    expect(readPlan(undefined)).toBe('free');
    expect(readPlan({ plan: 'premium' })).toBe('premium');
    expect(readPlan({ plan: 'basic' })).toBe('basic');
    expect(readPlan({ plan: 'nope' })).toBe('free');
    expect(readPlan({ plan: 3 })).toBe('free');
  });

  it('档位预算固定', () => {
    expect(PLAN_BUDGET).toEqual({ free: 60, basic: 150, premium: 300 });
  });

  it('schema 能解析空对象与 plan', () => {
    expect(Config({})).toMatchObject({ plan: 'free' });
    expect(Config({ plan: 'basic' })).toMatchObject({ plan: 'basic' });
  });
});
