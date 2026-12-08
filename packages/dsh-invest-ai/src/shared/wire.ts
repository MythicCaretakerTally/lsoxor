// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 宿主与浏览器半共享的 JSON 词汇。
 *
 * 只放可序列化数据;凭据、refresh token、password 永远不在这里。
 *
 * @module dsh-invest-ai/shared/wire
 */

/** 站点用户的最小投影。 */
export interface AiUser {
  readonly id: number;
  readonly username: string;
  readonly displayName?: string;
  readonly email?: string;
  readonly group?: string;
}

/** 余额与用量。额度单位是站点的 quota;显示时按 `perUnit` 换算。 */
export interface AiBalance {
  readonly remainingQuota: number;
  readonly usedQuota: number;
  readonly requestCount: number;
  /** 1 个货币单位 = 多少 quota。 */
  readonly perUnit: number;
  /** `USD` 等;站点没有给时为空串。 */
  readonly currency: string;
  /** 展示符号;缺省 `$`。 */
  readonly symbol: string;
  /** `currency` 或 `tokens`。 */
  readonly display: 'currency' | 'tokens';
  /** USD → 展示货币的倍率(USD 为 1;CNY/CUSTOM 取站点的汇率)。 */
  readonly rate?: number;
}

/** 当前生效的订阅(本期)。 */
export interface AiSubscription {
  readonly planId: number;
  readonly title?: string;
  readonly status: string;
  /** 0 表示不限量。 */
  readonly amountTotal: number;
  readonly amountUsed: number;
  readonly remaining: number;
  readonly startTime: number;
  readonly endTime: number;
  readonly nextResetTime?: number;
  /** 订阅额度用完后是否还能回落到钱包。 */
  readonly allowWalletOverflow?: boolean;
}

/** 可购买的套餐。 */
export interface AiPlan {
  readonly id: number;
  readonly title: string;
  readonly subtitle?: string;
  readonly price: number;
  readonly currency: string;
  readonly totalAmount: number;
  readonly allowBalancePay: boolean;
  readonly durationUnit: string;
  readonly durationValue: number;
}

/** 最近一次模型请求失败:只记稳定码与时间,不记上游原文。 */
export interface AiFailure {
  readonly code: string;
  readonly at: number;
}

/** 凭据落点。`memory` 表示宿主凭据域缺席,重启后需要重新登录。 */
export type AiCredentialMode = 'host' | 'memory';

/** 页面、行与 SSE 共用的状态快照。 */
export interface AiStatus {
  readonly loggedIn: boolean;
  readonly user?: AiUser;
  readonly credentials: AiCredentialMode;
  readonly balance?: AiBalance;
  readonly subscription?: AiSubscription;
  readonly models: {
    readonly count: number;
    readonly updatedAt?: number;
  };
  readonly lastFailure?: AiFailure;
  readonly key: {
    readonly configured: boolean;
    readonly last4?: string;
  };
  /** 站点启用的 OAuth 提供商;没有时为空。 */
  readonly oauth: readonly string[];
  /** 站点登录要求 Cloudflare Turnstile;密码登录在插件里不可用。 */
  readonly turnstile?: boolean;
  readonly endpoints: {
    readonly baseUrl: string;
    readonly siteUrl: string;
    readonly rechargeUrl: string;
  };
  /** 最近一次后台刷新的失败;保留旧数字。 */
  readonly error?: AiErrorPayload;
}

/** 错误体:机器码 + 可选的短说明(不含凭据)。 */
export interface AiErrorPayload {
  readonly code: string;
  readonly message?: string;
}

/** 登录输入。 */
export interface AiLoginInput {
  readonly username: string;
  readonly password: string;
}

/** 注册输入。 */
export interface AiRegisterInput extends AiLoginInput {
  readonly email?: string;
  readonly code?: string;
}

/** 两步验证。 */
export interface AiTwoFactorInput {
  readonly flowToken: string;
  readonly code: string;
}

/** 登录成功但需要两步验证时的挑战。 */
export interface AiTwoFactorChallenge {
  readonly flowToken: string;
  readonly methods: readonly string[];
}

/** 登录结果:成功是状态;需要 2FA 时带挑战。 */
export type AiLoginResult =
  | { readonly ok: true; readonly status: AiStatus }
  | { readonly ok: true; readonly twoFactor: AiTwoFactorChallenge }
  | { readonly ok: false; readonly error: AiErrorPayload };

/** 站点要求 Turnstile 时,先打开挑战页;token 回到本机再完成登录。 */
export interface AiTurnstileChallenge {
  readonly state: string;
  readonly url: string;
}

/** 挑战页回调后的轮询结果。 */
export type AiTurnstilePoll =
  | { readonly status: 'pending' }
  | {
    readonly status: 'done';
    readonly result:
      | { readonly ok: true; readonly status: AiStatus }
      | { readonly ok: true; readonly twoFactor: AiTwoFactorChallenge };
  }
  | { readonly status: 'error'; readonly code: string; readonly message?: string }
  | { readonly status: 'expired' };

/** 模型清单。 */
export interface AiModelsPayload {
  readonly models: readonly string[];
  readonly count: number;
  readonly updatedAt?: number;
}

/** 套餐清单。 */
export interface AiPlansPayload {
  readonly plans: readonly AiPlan[];
}

/** 充值入口。 */
export interface AiRechargePayload {
  readonly url: string;
  readonly opened: boolean;
}

/** 余额购买计划的结果。 */
export interface AiBalancePayPayload {
  readonly planId: number;
  readonly status: AiStatus;
}

/** OAuth 提供商(站点 /api/status 的布尔位映射而来)。 */
export interface AiOAuthProvider {
  readonly id: string;
  readonly label: string;
}

/** OAuth 开始。 */
export interface AiOAuthStartPayload {
  readonly state: string;
  readonly url: string;
  readonly opened: boolean;
}

/** OAuth 轮询。 */
export interface AiOAuthPollPayload {
  readonly status: 'pending' | 'done' | 'error' | 'expired';
  readonly code?: string;
}
