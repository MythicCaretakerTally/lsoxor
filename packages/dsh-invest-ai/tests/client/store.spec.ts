// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { TokenPlanStore } from '../../src/client/store.ts';
import type { TokenPlanApi } from '../../src/client/api.ts';
import type { AiPlan, AiStatus } from '../../src/shared/wire.ts';

/** 已登录状态。 */
function loggedIn(): AiStatus {
  return {
    loggedIn: true,
    user: { id: 1, username: 'lin' },
    credentials: 'host',
    balance: {
      remainingQuota: 6_200_000,
      usedQuota: 1_600_000,
      requestCount: 1,
      perUnit: 500_000,
      currency: 'USD',
      symbol: '$',
      display: 'currency',
    },
    models: { count: 3 },
    key: { configured: true, last4: 'cdef' },
    oauth: [],
    endpoints: { baseUrl: 'https://ai.test', siteUrl: 'https://ai.test', rechargeUrl: 'https://ai.test/wallet' },
  };
}

/** 匿名状态。 */
function anonymous(): AiStatus {
  return {
    loggedIn: false,
    credentials: 'host',
    models: { count: 0 },
    key: { configured: false },
    oauth: [],
    endpoints: { baseUrl: 'https://ai.test', siteUrl: 'https://ai.test', rechargeUrl: 'https://ai.test/wallet' },
  };
}

const PRO: AiPlan = {
  id: 2,
  title: 'Pro',
  price: 8,
  currency: 'USD',
  totalAmount: 2_600_000,
  allowBalancePay: true,
  durationUnit: 'month',
  durationValue: 1,
};

describe('Token Plan store', () => {
  it('退登后重新登录:上一代仍在飞的套餐响应不覆盖新会话', async () => {
    const releases: Array<(value: unknown) => void> = [];
    const api = {
      status: async () => ({ ok: true as const, value: loggedIn() }),
      refresh: async () => ({ ok: true as const, value: loggedIn() }),
      logout: async () => ({ ok: true as const, value: anonymous() }),
      login: async () => ({ ok: true as const, value: { status: loggedIn() } }),
      plans: () => new Promise((resolve) => { releases.push(resolve); }),
    } as unknown as TokenPlanApi;
    const store = new TokenPlanStore(api);

    await store.refresh();
    const first = store.loadPlans();
    await store.logout();
    await store.login('lin', 'secret');
    const second = store.loadPlans();
    expect(releases).toHaveLength(2);

    releases[0]?.({ ok: true, value: { plans: [] } });
    releases[1]?.({ ok: true, value: { plans: [PRO] } });
    await Promise.all([first, second]);

    expect(store.getSnapshot().plans).toEqual([PRO]);
    store.dispose();
  });
});
