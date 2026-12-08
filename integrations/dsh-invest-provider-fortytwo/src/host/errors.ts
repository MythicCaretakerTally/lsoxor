// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 上游错误 → 数据面错误码。
 *
 * 42 的错误正文是 `{ code, error, message }`。核心只有三档；本包多一个
 * `bad-args`（窗口或标的写法不对），`classifyError` 把它折成 `not-covered`。
 *
 * @module dsh-invest-provider-fortytwo/host/errors
 */

/** 本包内部使用的错误码。 */
export type FortyTwoErrorCode = 'not-covered' | 'rate-limited' | 'upstream-error' | 'bad-args';

/** 带错误码的上游异常。 */
export class FortyTwoError extends Error {
  readonly code: FortyTwoErrorCode;

  constructor(code: FortyTwoErrorCode, message: string) {
    super(message);
    this.name = 'FortyTwoError';
    this.code = code;
  }
}

/** 把异常折成核心的数据面错误码。 */
export function classifyFortytwoError(
  error: unknown,
): 'rate-limited' | 'not-covered' | 'upstream-error' | undefined {
  if (error instanceof FortyTwoError) {
    if (error.code === 'bad-args') return 'not-covered';
    return error.code;
  }
  return undefined;
}

/** 从响应正文里取一句可读说明。 */
export function messageOfBody(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const record = body as Record<string, unknown>;
  for (const key of ['message', 'error', 'detail']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') return value.trim().slice(0, 200);
  }
  return undefined;
}

/** 常见 HTTP 状态 → 待抛异常。 */
export function errorOfResponse(status: number, what: string, body: unknown): FortyTwoError {
  const message = messageOfBody(body);
  const suffix = message === undefined ? '' : `：${message}`;
  if (status === 429) {
    return new FortyTwoError('rate-limited', `${what} 触发限流（429），稍后重试${suffix}`);
  }
  if (status === 400) return new FortyTwoError('bad-args', `${what} 参数不合法（400）${suffix}`);
  if (status === 404) return new FortyTwoError('not-covered', `${what} 上游没有这个市场或 token（404）${suffix}`);
  return new FortyTwoError('upstream-error', `${what} 上游返回 ${String(status)}${suffix}`);
}
