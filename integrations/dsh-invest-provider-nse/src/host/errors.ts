// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * NSE 的失败分类。
 *
 * @module dsh-invest-provider-nse/host/errors
 */

/** 核心认识的三档错误码。 */
export type NseErrorKind = 'rate-limited' | 'not-covered' | 'upstream-error';

/** 带封闭错误码的 provider 异常。 */
export class NseError extends Error {
  /**
   * @param kind - 核心的数据面错误码。
   * @param message - 可操作的中文说明,不含秘密。
   */
  constructor(readonly kind: NseErrorKind, message: string) {
    super(message);
    this.name = 'NseError';
  }
}

/**
 * 把异常折成核心的错误码。
 * @param error - provider 抛出的东西。
 * @returns 三档之一;不认识时 undefined。
 */
export function classifyNseError(
  error: unknown,
): 'rate-limited' | 'not-covered' | 'upstream-error' | undefined {
  return error instanceof NseError ? error.kind : undefined;
}
