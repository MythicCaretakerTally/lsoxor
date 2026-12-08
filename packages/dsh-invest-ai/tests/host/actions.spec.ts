// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createAiActions } from '../../src/host/actions.ts';
import type { AiAccount } from '../../src/host/account.ts';
import type { AiStatus } from '../../src/shared/wire.ts';

const STATUS: AiStatus = {
  loggedIn: true,
  credentials: 'host',
  models: { count: 1 },
  key: { configured: true, last4: 'cdef' },
  oauth: [],
  endpoints: { baseUrl: 'https://ai.dsh-invest.com', siteUrl: 'https://ai.dsh-invest.com', rechargeUrl: 'https://ai.dsh-invest.com/wallet' },
};

/** 账户替身。 */
function account(overrides: Partial<AiAccount> = {}): AiAccount {
  return {
    status: vi.fn(async () => STATUS),
    refresh: vi.fn(async () => STATUS),
    models: () => ['a-model'],
    refreshModels: vi.fn(async () => ({ models: ['a-model'], count: 1 })),
    plans: vi.fn(async () => [{ id: 2, title: 'Pro', price: 8, currency: 'USD', totalAmount: 1, allowBalancePay: true, durationUnit: 'month', durationValue: 1 }]),
    login: vi.fn(async () => ({ ok: true as const, status: STATUS })),
    register: vi.fn(async () => ({ ok: true as const, status: STATUS })),
    login2fa: vi.fn(async () => ({ ok: true as const, status: STATUS })),
    logout: vi.fn(async () => ({ ...STATUS, loggedIn: false })),
    rechargeBalance: vi.fn(async () => ({ ok: true as const })),
    openRecharge: vi.fn(async () => ({ url: 'https://ai.dsh-invest.com/wallet', opened: true })),
    openRegister: vi.fn(async () => ({ url: 'https://ai.dsh-invest.com/sign-up', opened: true })),
    snapshot: () => STATUS,
    recordFailure: () => undefined,
    clearFailure: () => undefined,
    subscribe: () => () => undefined,
    onModels: () => () => undefined,
    attachCredentials: () => undefined,
    restore: async () => undefined,
    apiKey: async () => 'sk-x',
    invalidateKey: async () => undefined,
    site: async () => undefined,
    oauthState: async () => undefined,
    oauthExchange: async () => ({ ok: true as const, status: STATUS }),
    session: () => ({}),
    dispose: () => undefined,
    ...overrides,
  };
}

/** 找动作。 */
function actionOf(actions: ReturnType<typeof createAiActions>, name: string) {
  const action = actions.find((one) => one.name === name);
  if (action === undefined) throw new Error(`missing ${name}`);
  return action;
}

describe('Token Plan 动作', () => {
  it('动作名都有域前缀,且登录/模型/余额/充值齐全', () => {
    const actions = createAiActions(account());
    const names = actions.map((one) => one.name);
    expect(names.every((name) => name.startsWith('me.token_plan.'))).toBe(true);
    expect(names).toEqual(expect.arrayContaining([
      'me.token_plan.login',
      'me.token_plan.register',
      'me.token_plan.models',
      'me.token_plan.balance',
      'me.token_plan.open_recharge',
      'me.token_plan.recharge_balance',
    ]));
  });

  it('登录把用户名密码传给账户面', async () => {
    const fake = account();
    const actions = createAiActions(fake);
    await actionOf(actions, 'me.token_plan.login').run({ username: 'lin', password: 'secret' });
    expect(fake.login).toHaveBeenCalledWith('lin', 'secret');
  });

  it('注册动作只打开网页注册页,不调用账号注册', async () => {
    const fake = account();
    const result = await actionOf(createAiActions(fake), 'me.token_plan.register').run({});
    expect(result).toEqual({ url: 'https://ai.dsh-invest.com/sign-up', opened: true });
    expect(fake.openRegister).toHaveBeenCalledTimes(1);
    expect(fake.register).not.toHaveBeenCalled();
  });

  it('两步验证挑战作为结果返回,不是失败', async () => {
    const fake = account({
      login: vi.fn(async () => ({ ok: true as const, twoFactor: { flowToken: 'flow', methods: ['2fa'] } })),
    });
    const result = await actionOf(createAiActions(fake), 'me.token_plan.login').run({ username: 'lin', password: 'secret' }) as { twoFactor?: boolean; flowToken?: string };
    expect(result.twoFactor).toBe(true);
    expect(result.flowToken).toBe('flow');
  });

  it('缺参数抛 bad-args;上游失败抛 data-unavailable', async () => {
    const actions = createAiActions(account());
    await expect(actionOf(actions, 'me.token_plan.login').run({ username: 'lin' })).rejects.toMatchObject({ code: 'bad-args' });
    const failing = account({ login: vi.fn(async () => ({ ok: false as const, code: 'invalid-credentials' })) });
    await expect(actionOf(createAiActions(failing), 'me.token_plan.login').run({ username: 'lin', password: 'bad' }))
      .rejects.toMatchObject({ code: 'data-unavailable' });
  });

  it('模型/余额/充值入口返回可序列化结果', async () => {
    const fake = account();
    const actions = createAiActions(fake);
    expect(await actionOf(actions, 'me.token_plan.models').run({})).toEqual({ models: ['a-model'], count: 1 });
    expect(await actionOf(actions, 'me.token_plan.balance').run({})).toMatchObject({ loggedIn: true });
    expect(await actionOf(actions, 'me.token_plan.open_recharge').run({})).toMatchObject({ opened: true });
    expect(await actionOf(actions, 'me.token_plan.recharge_balance').run({ planId: 2 })).toMatchObject({ planId: 2 });
    expect(fake.rechargeBalance).toHaveBeenCalledWith(2);
  });
});
