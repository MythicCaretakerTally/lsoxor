// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * TWSE 的失败分类。
 *
 * 传输层(HTTP)与业务层(HTTP 200 + `stat`)是两套口径:交易所对「这个月没有资料」
 * 也回 200,只在 `stat` 里说一句话。两张都要读,否则「额度用完」会被当成「没有数据」。
 *
 * @module dsh-invest-provider-twse/host/errors
 */

/** 本包的失败码(核心认识的三个)。 */
export type TwseErrorKind = 'rate-limited' | 'not-covered' | 'upstream-error';

/** 带封闭错误码的 provider 异常。 */
export class TwseError extends Error {
  /**
   * @param kind - 核心的数据面错误码。
   * @param message - 可操作的中文说明,不含秘密。
   */
  constructor(readonly kind: TwseErrorKind, message: string) {
    super(message);
    this.name = 'TwseError';
  }
}

/**
 * 把异常折成核心的错误码。
 * @param error - provider 抛出的东西。
 * @returns 三档之一;不认识时 undefined(核心按 `upstream-error`)。
 */
export function classifyTwseError(
  error: unknown,
): 'rate-limited' | 'not-covered' | 'upstream-error' | undefined {
  return error instanceof TwseError ? error.kind : undefined;
}
