// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 失败分类:FMP 与核心之间的唯一翻译层。
 *
 * 为什么不是「HTTP 状态 → 核心错误码」一张表:FMP 把三件事挤进了 402 ——
 * 端点不在你的订阅里、**这个标的**不在你的订阅里、以及盘中端点对免费 Key 关闭。
 * 三者的用户动作完全不同(升级订阅 / 换标的 / switch 周期),所以抛错时就地带上
 * 分类,而不是让上层按状态码猜。
 *
 * 本包的所有失败都是 {@link FmpError};`classifyError` 只把它的 `code` 交出去。
 * 非本包的异常(网络、超时、代理)按消息形状折成 `upstream-error`,与其它源一致。
 *
 * @module dsh-invest-provider-fmp/host/errors
 */

/** 核心认识的三种失败码(`Venue.classifyError` 的返回集合)。 */
export type FmpErrorCode = 'rate-limited' | 'not-covered' | 'upstream-error';

/** 带分类与 HTTP 状态的错误。 */
export class FmpError extends Error {
  readonly code: FmpErrorCode;

  readonly status?: number;

  constructor(code: FmpErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'FmpError';
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

/** 造一个分类错误。 */
export function fmpError(code: FmpErrorCode, message: string, status?: number): FmpError {
  return new FmpError(code, message, status);
}

/**
 * 读错误对象上的 HTTP 状态。
 * @param error - 任意异常。
 * @returns 状态码;不是本包的错误时 undefined。
 */
export function statusOf(error: unknown): number | undefined {
  if (!(error instanceof FmpError)) return undefined;
  return error.status;
}

/**
 * 缺凭据。
 *
 * 这是一条**可重试的失败说明**,不是崩溃:用户去插件设置里填 Key(或把
 * `FMP_API_KEY` 放进启动环境)之后,下一次请求就会成功。
 * @param ref - 配置里写的凭据引用名。
 * @returns 分类错误。
 */
export function credentialMissingError(ref: string): FmpError {
  return fmpError(
    'upstream-error',
    `FMP 缺少 API Key:在插件设置里填 apiKey,或把 ${ref} 放进启动环境/凭据服务。`,
  );
}

/**
 * 把一次非 2xx 响应折成分类错误。
 *
 * 401 在 FMP 上有两种含义(Key 无效、Key 缺失),对用户是同一个动作:检查 Key。
 * 402 默认按「这个标的/端点不在你的订阅里」处理 —— 调用方知道更具体的原因时
 * (例如盘中端点)自己先抛,不落到这里。
 * @param status - HTTP 状态。
 * @param what - 出错的动作(诊断用,不含 URL 与 Key)。
 * @returns 分类错误。
 */
export function httpStatusError(status: number, what: string): FmpError {
  if (status === 401) {
    return fmpError('upstream-error', `FMP 认证失败(HTTP 401):API Key 无效。`, status);
  }
  if (status === 429) {
    return fmpError('rate-limited', `FMP 限速(HTTP 429),请稍后再试。`, status);
  }
  if (status === 404) {
    return fmpError('not-covered', `${what}:FMP 没有这个标的(HTTP 404)。`, status);
  }
  if (status === 402) {
    return fmpError(
      'not-covered',
      `${what}:FMP 免费订阅不覆盖它(HTTP 402);升级订阅或在配置里换成有权限的标的。`,
      status,
    );
  }
  return fmpError('upstream-error', `${what}:FMP 返回 HTTP ${status}。`, status);
}

/** 网络/代理/超时类消息的共同形状(与核心其它源的判别一致)。 */
const TRANSIENT = /超时|timeout|ECONN|ENOTFOUND|EAI_AGAIN|fetch failed|socket|network/i;

/**
 * `Venue.classifyError` 的实现:只读本包错误上的分类。
 * @param error - 任意异常。
 * @returns 核心认识的错误码;不是本包的错误时 undefined(按 upstream-error)。
 */
export function classifyFmpError(error: unknown): FmpErrorCode | undefined {
  return error instanceof FmpError ? error.code : undefined;
}

/**
 * 湖驱动的错误分类。
 *
 * `not-covered` / 401 / 402 都是**重试也不会变**的:fatal。只有限速与网络类
 * 值得退避重试 —— 湖的同步循环按这个决定下一次什么时候再来。
 * @param error - 任意异常。
 * @returns 湖认识的三分类。
 */
export function classifyFmpLakeError(error: unknown): {
  readonly kind: 'rate-limit' | 'transient' | 'fatal';
  readonly retryAfterMs?: number;
} {
  if (error instanceof FmpError) {
    if (error.code === 'rate-limited') return { kind: 'rate-limit', retryAfterMs: 60_000 };
    if (error.code === 'not-covered') return { kind: 'fatal' };
    if (error.status !== undefined && error.status >= 500) return { kind: 'transient' };
    return { kind: 'fatal' };
  }
  if (error instanceof Error && TRANSIENT.test(error.message)) return { kind: 'transient' };
  return { kind: 'fatal' };
}
