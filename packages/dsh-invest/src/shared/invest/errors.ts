/**
 * 注册期错误：一份封闭的码表。
 *
 * 与数据面（`bad-args` / `not-covered` / …）和执行面（`unauthorized` / …）分开：
 * 这五个码只回答「manifest 能不能进注册表」。provider 只需按 `code` 分支，
 * 不需要 import 这个类（它们不能 value-import 核心）。
 *
 * @module dsh-invest/shared/invest/errors
 */

/** 注册期错误码。 */
export type InvestErrorCode =
  | 'invalid-manifest'
  | 'duplicate-venue'
  | 'capability-conflict'
  | 'unsupported-feature'
  | 'registration-disposed';

/** 带稳定码的注册期错误。 */
export class InvestError extends Error {
  /**
   * @param message - 人类可读的一句话（要指出字段/市场/切面）。
   * @param code - 封闭码表里的一个。
   */
  constructor(message: string, readonly code: InvestErrorCode) {
    super(message);
    this.name = 'InvestError';
  }
}
