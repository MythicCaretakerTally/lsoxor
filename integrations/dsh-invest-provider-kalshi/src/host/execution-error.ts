/**
 * 执行面的封闭错误码。
 *
 * 核心只认 `unauthorized` / `not-covered` / `rejected` / `venue-error` /
 * `unknown` 五档；provider 的私有诊断串放在 `message`，`code` 必须是这五档之一。
 * `unknown` 专门表示「请求可能已被交易所接受，但答复丢失」—— 调用方不得自动重发。
 *
 * @module dsh-invest-provider-kalshi/host/execution-error
 */

/** 与核心契约一致的五档执行错误码。 */
export type ExecutionErrorCode =
  | 'unauthorized'
  | 'not-covered'
  | 'rejected'
  | 'venue-error'
  | 'unknown';

/** 带封闭 `code` 的执行错误。消息里永远不出现私钥等秘密。 */
export class ExecutionError extends Error {
  readonly code: ExecutionErrorCode;

  constructor(code: ExecutionErrorCode, message: string) {
    super(message);
    this.name = 'KalshiExecutionError';
    this.code = code;
  }
}

/**
 * 造一条执行错误。
 * @param code - 封闭码。
 * @param message - 私有诊断串（不含凭据）。
 * @returns 带 `code` 的错误。
 */
export function executionError(code: ExecutionErrorCode, message: string): ExecutionError {
  return new ExecutionError(code, message);
}
