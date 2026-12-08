// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 数据面的错误码。
 *
 * `history.classifyError` / `snapshot.classifyError` 只认核心的封闭集合;
 * `detail` 用 `not-covered` / `rate-limited` / `upstream-error`。这里把「为什么」
 * 留在 message 里,把「怎么办」留在 code 里:429 必须变成可重试的
 * `rate-limited`,不能折成一脸 502。
 *
 * @module dsh-invest-provider-polymarket/host/errors
 */

/** 数据面错误码。 */
export type PolymarketErrorCode = 'rate-limited' | 'not-covered' | 'upstream-error' | 'bad-args';

/** 带封闭错误码的 provider 异常。 */
export class PolymarketError extends Error {
  /** 核心据此决定路由状态码与重试语义。 */
  readonly code: PolymarketErrorCode;

  /**
   * @param code - 封闭集合里的一档。
   * @param message - 给人看的一句话(不含秘密;ticker 与状态码可以有)。
   */
  constructor(code: PolymarketErrorCode, message: string) {
    super(message);
    this.name = 'PolymarketError';
    this.code = code;
  }
}

/**
 * 把任意异常折成核心的数据面错误码。
 * @param error - provider 抛出的东西。
 * @returns 三档之一;不认识时 undefined(核心按 `upstream-error`)。
 */
export function classifyPolymarketError(
  error: unknown,
): 'rate-limited' | 'not-covered' | 'upstream-error' | undefined {
  if (error instanceof PolymarketError) {
    if (error.code === 'bad-args') return 'not-covered';
    return error.code;
  }
  return undefined;
}

/**
 * 常见 HTTP 状态 → 错误。
 * @param status - 上游状态码。
 * @param what - 一句人话,例如 `gamma /markets`。
 * @returns 一个待抛的异常。
 */
export function errorOfStatus(status: number, what: string): PolymarketError {
  if (status === 429) return new PolymarketError('rate-limited', `${what} 触发限流(429),稍后重试`);
  if (status === 404) return new PolymarketError('not-covered', `${what} 上游没有这个标的(404)`);
  return new PolymarketError('upstream-error', `${what} 上游返回 ${String(status)}`);
}

/**
 * 上游 400 的正文里 `interval is too long` 是本包自己的窗口切片算错,不是用户输入
 * 的问题 —— 归到 `upstream-error` 并在消息里点明,免得被当成「这个标的没数据」。
 * @param body - 响应正文。
 * @returns 一句可读消息;认不出时 undefined。
 */
export function messageOfBody(body: unknown): string | undefined {
  if (typeof body === 'string') {
    const text = body.trim();
    return text === '' ? undefined : text.slice(0, 200);
  }
  if (typeof body === 'object' && body !== null) {
    const record = body as Record<string, unknown>;
    for (const key of ['error', 'message', 'detail']) {
      const value = record[key];
      if (typeof value === 'string' && value.trim() !== '') return value.trim().slice(0, 200);
    }
  }
  return undefined;
}
