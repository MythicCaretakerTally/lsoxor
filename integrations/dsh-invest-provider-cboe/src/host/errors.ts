// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 上游错误 → 数据面错误码。
 *
 * `fetch` / `read` 是 SDK 风格：HTTP 状态到不了核心，只能在自己的异常里带上语义。
 *
 * @module dsh-invest-provider-cboe/host/errors
 */

/** 数据面错误码（history 与 dataset 的并集里，这个包用到的三种）。 */
export type CboeErrorCode = 'not-covered' | 'rate-limited' | 'upstream-error';

/** 带错误码的上游异常。 */
export class CboeError extends Error {
  readonly code: CboeErrorCode;

  constructor(code: CboeErrorCode, message: string) {
    super(message);
    this.name = 'CboeError';
    this.code = code;
  }
}
