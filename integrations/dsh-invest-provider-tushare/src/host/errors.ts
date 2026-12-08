// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 数据面的错误码。
 *
 * 两个来源要分开处理，因为它们「怎么修」完全不同：
 *
 *  1. **HTTP 层**（429 / 5xx / 网络）—— 和别的源一样：429 退化成可重试的
 *     `rate-limited`，其余 `upstream-error`。
 *  2. **业务层**（HTTP 200 + `code !== 0`）—— TuShare 把「权限不够 / Token 不对 /
 *     调得太快」都放在这里，HTTP 状态码一律 200。把它们当空页或 502，用户就只会看到
 *     「图是空的」，而实际的原因是「这个账号需要 2000 积分」。
 *
 * 所以业务错误必须**带着上游的 `msg` 抛**（里面往往就写着要多少积分/每分钟几次），
 * 但绝不回显 token —— 上游的 msg 不会回显 token，我们也不拼进任何 URL。
 *
 * @module dsh-invest-provider-tushare/host/errors
 */

import { API_POINTS } from '../shared/descriptor.ts';

/** 数据面错误码。 */
export type TushareErrorCode = 'rate-limited' | 'not-covered' | 'unconfigured' | 'upstream-error' | 'bad-args';

/** 带封闭错误码的 provider 异常。 */
export class TushareError extends Error {
  /** 核心据此决定路由状态码与重试语义。 */
  readonly code: TushareErrorCode;

  /**
   * @param code - 封闭集合里的一档。
   * @param message - 给人看的一句话（不含秘密；标的与下游状态码可以有）。
   */
  constructor(code: TushareErrorCode, message: string) {
    super(message);
    this.name = 'TushareError';
    this.code = code;
  }
}

/**
 * 把任意异常折成核心的数据面错误码。
 * @param error - provider 抛出的东西。
 * @returns 三档之一；不认识时 undefined（核心按 `upstream-error`）。
 */
export function classifyTushareError(
  error: unknown,
): 'rate-limited' | 'not-covered' | 'upstream-error' | undefined {
  if (!(error instanceof TushareError)) return undefined;
  // `bad-args` 不是核心认识的码：参数问题在数据面上最接近「这个标的/周期给不了」。
  if (error.code === 'bad-args') return 'not-covered';
  // venue/bars 的码表没有 unconfigured；那里按上游错误展示，dataset 自己有更细的分类。
  if (error.code === 'unconfigured') return 'upstream-error';
  return error.code;
}

/**
 * 业务码是「调用太快」时的特征词。
 *
 * **同一个码会同时用于限流与权限**：2026-11-21 实测，没有接口权限时上游回的是
 * `code 40203` + `抱歉，您没有接口(daily)访问权限…`；而限流时也是 `40203` +
 * `您每分钟最多访问该接口X次`。所以只能按**措辞**分，按码分一定把其中一种说错。
 */
const RATE_LIMIT_HINTS = ['每分钟', '频率', '频繁', '次数', '稍后', '太累'] as const;

/**
 * 业务码是「权限/积分/token」时的特征词。
 */
const PERMISSION_HINTS = ['权限', '积分', 'token', 'Token', 'TOKEN', '没有访问'] as const;

/**
 * 一次上游 `code !== 0` 折成异常。
 *
 * @param code - 上游的业务码（官方文档里 `2002` 表示权限问题）。
 * @param message - 上游的 `msg`（原样带进报错，用户据此知道要补什么）。
 * @param what - 这次调用在做什么（`daily` / `stock_basic` / `daily_basic`），便于分诊。
 * @returns 一个待抛的异常。
 */
export function errorOfApiCode(code: number, message: string, what: string): TushareError {
  const text = message.trim() === '' ? `code ${String(code)}` : message.trim();
  if (RATE_LIMIT_HINTS.some((hint) => text.includes(hint))) {
    return new TushareError('rate-limited', `TuShare ${what} 触发限流：${text}`);
  }
  if (code === 2002 || PERMISSION_HINTS.some((hint) => text.includes(hint))) {
    // 上游的 msg 自己就带句号，别拼成「。。」。
    const tail = text.endsWith('。') ? '' : '。';
    const points = API_POINTS[what];
    const need = points === undefined
      ? '该接口需要对应的积分权限，见 TuShare 权限中心。'
      : `该接口需要至少 ${String(points)} 积分（上游按接口开通，见 TuShare 权限中心）。`;
    return new TushareError('upstream-error', `TuShare ${what} 权限不足：${text}${tail}${need}`);
  }
  return new TushareError('upstream-error', `TuShare ${what} 返回 code ${String(code)}：${text}`);
}

/**
 * HTTP 状态 → 异常。
 *
 * @param status - 上游状态码。
 * @param what - 一句人话，例如 `api.tushare.pro daily`。
 * @returns 一个待抛的异常。
 */
export function errorOfStatus(status: number, what: string): TushareError {
  if (status === 429) return new TushareError('rate-limited', `TuShare ${what} 触发限流（HTTP 429），稍后重试`);
  return new TushareError('upstream-error', `TuShare ${what} 返回 HTTP ${String(status)}`);
}

/**
 * 没有 Token 时的那条说明。
 *
 * 它必须是**可操作**的：说清去哪配、以及 `.env` 里的变量名。缺 Token 不是
 * `not-covered`（上游没被问过），也不是 `bad-args`（用户没写错参数）。
 * @returns 一个待抛的异常。
 */
export function missingTokenError(): TushareError {
  return new TushareError(
    'unconfigured',
    'TuShare Token 未配置：在「投资设置 → 数据源 → TuShare」里填写，' +
    '或写进 .env（TUSHARE_TOKEN=…），或导出同名环境变量。',
  );
}
