/**
 * `me.token_plan.*` 宿主动作。
 *
 * agent 与 CLI 读同一份注册表。动作只做账户操作,不画界面;「打开充值网页」也只
 * 起系统浏览器并把 URL 一起返回。
 *
 * @module dsh-invest-ai/host/actions
 */

import type { AiAccount } from './account.ts';
import type { AiStatus } from '../shared/wire.ts';

/** 动作参数 schema(只用到 JSON Schema 子集)。 */
type ArgsSchema = Record<string, unknown>;

/** 动作上下文。 */
interface RunContext {
  readonly cwd?: string;
  readonly sessionId?: string;
  readonly signal?: AbortSignal;
}

/** 宿主注册表认识的动作形状。 */
export interface AiAction {
  readonly name: string;
  readonly side: 'host';
  readonly class: 'headless';
  readonly title: string;
  readonly args: ArgsSchema;
  readonly idempotency: 'pure' | 'mutable';
  readonly timeoutMs?: number;
  run(args: unknown, context?: RunContext): Promise<unknown>;
}

/** 带稳定码的动作失败。 */
class ActionFailure extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ActionFailure';
    this.code = code;
  }
}

/** 把未知值收窄成普通对象。 */
function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

/** 必填字符串。 */
function requiredText(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== 'string' || value.trim() === '') throw new ActionFailure('bad-args', `缺少参数 ${key}`);
  return value;
}

/** 必填正整数。 */
function requiredNumber(args: Record<string, unknown>, key: string): number {
  const value = args[key];
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new ActionFailure('bad-args', `参数 ${key} 必须是正整数`);
  return Math.round(number);
}

/** 把账户结果折成动作结果。 */
async function loginResult(
  result: Awaited<ReturnType<AiAccount['login']>>,
): Promise<unknown> {
  if (!result.ok) throw new ActionFailure('data-unavailable', result.message ?? result.code);
  if ('twoFactor' in result) {
    return {
      twoFactor: true,
      flowToken: result.twoFactor.flowToken,
      methods: result.twoFactor.methods,
      note: '需要两步验证:请让用户提供验证码,再调用 me.token_plan.login_2fa。',
    };
  }
  return result.status;
}

/** 状态摘要(动作返回;不含凭据)。 */
function summary(status: AiStatus): unknown {
  return status;
}

/** 造动作列表。 */
export function createAiActions(account: AiAccount): readonly AiAction[] {
  const statusArgs: ArgsSchema = { type: 'object', properties: {} };
  return [
    {
      name: 'me.token_plan.login',
      side: 'host',
      class: 'headless',
      title: '登录 Token Plan(用户名密码)',
      args: {
        type: 'object',
        properties: {
          username: { type: 'string', description: '站点用户名' },
          password: { type: 'string', description: '站点密码;只用于这一次登录,不会保存' },
        },
        required: ['username', 'password'],
      },
      idempotency: 'mutable',
      timeoutMs: 30_000,
      async run(raw) {
        const args = recordOf(raw);
        return loginResult(await account.login(requiredText(args, 'username'), requiredText(args, 'password')));
      },
    },
    {
      name: 'me.token_plan.register',
      side: 'host',
      class: 'headless',
      title: '打开 Token Plan 网页注册',
      args: statusArgs,
      idempotency: 'mutable',
      async run() {
        return account.openRegister();
      },
    },
    {
      name: 'me.token_plan.login_2fa',
      side: 'host',
      class: 'headless',
      title: '完成 Token Plan 两步验证',
      args: {
        type: 'object',
        properties: {
          flowToken: { type: 'string', description: 'me.token_plan.login 返回的 flowToken' },
          code: { type: 'string', description: '两步验证码' },
        },
        required: ['flowToken', 'code'],
      },
      idempotency: 'mutable',
      timeoutMs: 30_000,
      async run(raw) {
        const args = recordOf(raw);
        return loginResult(await account.login2fa(requiredText(args, 'flowToken'), requiredText(args, 'code')));
      },
    },
    {
      name: 'me.token_plan.logout',
      side: 'host',
      class: 'headless',
      title: '退出 Token Plan',
      args: statusArgs,
      idempotency: 'mutable',
      async run() {
        return account.logout();
      },
    },
    {
      name: 'me.token_plan.models',
      side: 'host',
      class: 'headless',
      title: '列出 Token Plan 可用模型',
      args: statusArgs,
      idempotency: 'pure',
      timeoutMs: 30_000,
      async run() {
        const result = await account.refreshModels();
        if (result.code !== undefined) throw new ActionFailure('data-unavailable', result.code);
        return { models: result.models, count: result.count };
      },
    },
    {
      name: 'me.token_plan.balance',
      side: 'host',
      class: 'headless',
      title: '查看 Token Plan 余额与本期用量',
      args: statusArgs,
      idempotency: 'pure',
      timeoutMs: 30_000,
      async run() {
        return summary(await account.status({ refresh: true }));
      },
    },
    {
      name: 'me.token_plan.status',
      side: 'host',
      class: 'headless',
      title: '读取 Token Plan 当前状态',
      args: statusArgs,
      idempotency: 'pure',
      async run() {
        return summary(await account.status());
      },
    },
    {
      name: 'me.token_plan.plans',
      side: 'host',
      class: 'headless',
      title: '列出 Token Plan 可购买套餐',
      args: statusArgs,
      idempotency: 'pure',
      timeoutMs: 30_000,
      async run() {
        return { plans: await account.plans() };
      },
    },
    {
      name: 'me.token_plan.open_recharge',
      side: 'host',
      class: 'headless',
      title: '打开 Token Plan 充值网页',
      args: statusArgs,
      idempotency: 'mutable',
      async run() {
        return account.openRecharge();
      },
    },
    {
      name: 'me.token_plan.recharge_balance',
      side: 'host',
      class: 'headless',
      title: '用余额购买 Token Plan 套餐',
      args: {
        type: 'object',
        properties: {
          planId: { type: 'number', description: 'me.token_plan.plans 返回的套餐 id' },
        },
        required: ['planId'],
      },
      idempotency: 'mutable',
      timeoutMs: 60_000,
      async run(raw) {
        const args = recordOf(raw);
        const planId = requiredNumber(args, 'planId');
        const result = await account.rechargeBalance(planId);
        if (!result.ok) throw new ActionFailure('data-unavailable', result.code ?? 'recharge-failed');
        return { planId, status: account.snapshot() };
      },
    },
  ];
}
