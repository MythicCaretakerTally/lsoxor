/**
 * 上游错误 → 数据面错误码。
 *
 * `fetch` / `read` 是 SDK 风格：HTTP 状态到不了核心，只能在自己的异常里带上语义。
 * 核心的封闭集合只有三档（`rate-limited` / `not-covered` / `upstream-error`），
 * 本包多一个 `bad-args`（窗口或标的写法不对），`classifyError` 把它折成
 * `not-covered` —— 那是**用户写错了代码**，不是上游坏了，不该触发重试。
 *
 * @module dsh-invest-provider-kalshi/host/errors
 */

/** 本包内部使用的错误码（比核心的封闭集合多一档 `bad-args`）。 */
export type KalshiErrorCode = 'not-covered' | 'rate-limited' | 'upstream-error' | 'bad-args';

/** 带错误码的上游异常。 */
export class KalshiError extends Error {
  /** 核心据此决定路由状态码与重试语义。 */
  readonly code: KalshiErrorCode;

  /**
   * @param code - 封闭集合里的一档。
   * @param message - 给人看的一句话（不含秘密；ticker 与状态码可以有）。
   */
  constructor(code: KalshiErrorCode, message: string) {
    super(message);
    this.name = 'KalshiError';
    this.code = code;
  }
}

/**
 * 把任意异常折成核心的数据面错误码。
 * @param error - provider 抛出的东西。
 * @returns 三档之一；不认识时 undefined（核心按 `upstream-error`）。
 */
export function classifyKalshiError(
  error: unknown,
): 'rate-limited' | 'not-covered' | 'upstream-error' | undefined {
  if (error instanceof KalshiError) {
    if (error.code === 'bad-args') return 'not-covered';
    return error.code;
  }
  return undefined;
}

/**
 * 常见 HTTP 状态 → 错误。
 * @param status - 上游状态码。
 * @param what - 一句人话，例如 `kalshi /markets`。
 * @returns 一个待抛的异常。
 */
export function errorOfStatus(status: number, what: string): KalshiError {
  if (status === 429) return new KalshiError('rate-limited', `${what} 触发限流（429），稍后重试`);
  if (status === 404) return new KalshiError('not-covered', `${what} 上游没有这个标的（404）`);
  return new KalshiError('upstream-error', `${what} 上游返回 ${String(status)}`);
}

/**
 * 从错误正文里取一句可读说明。
 *
 * Kalshi 的两种形状都认：业务错误 `{"error":{"code","message","details"}}`
 * （400/404 用）与参数校验 `{"msg":"…"}`。说明只截前 200 字，避免把整页 HTML
 * 塞进错误消息。
 * @param body - 响应正文。
 * @returns 一句话；认不出时 undefined。
 */
export function messageOfBody(body: unknown): string | undefined {
  const clip = (text: string): string | undefined => {
    const trimmed = text.trim();
    return trimmed === '' ? undefined : trimmed.slice(0, 200);
  };
  if (typeof body === 'string') return clip(body);
  if (typeof body !== 'object' || body === null) return undefined;
  const record = body as Record<string, unknown>;
  const nested = record.error;
  if (typeof nested === 'object' && nested !== null) {
    const inner = nested as Record<string, unknown>;
    for (const key of ['message', 'details', 'code']) {
      const value = inner[key];
      if (typeof value === 'string' && value.trim() !== '') return clip(value);
    }
  }
  for (const key of ['error', 'message', 'msg', 'detail', 'details']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') return clip(value);
  }
  return undefined;
}

/**
 * 造一个带正文说明的 HTTP 错误。
 * @param status - 上游状态码。
 * @param what - 一句人话。
 * @param body - 响应正文（取说明用）。
 * @returns 待抛的异常。
 */
export function errorOfResponse(status: number, what: string, body: unknown): KalshiError {
  const error = errorOfStatus(status, what);
  const message = messageOfBody(body);
  return message === undefined ? error : new KalshiError(error.code, `${error.message}：${message}`);
}
