/**
 * 执行面的封闭错误码（与核心 order-gate 的码表一致）。
 *
 * 私有诊断串只留在 message；`code` 只能是这五档之一，否则核心会把 message 当
 * 第二套码表去猜。
 *
 * @module dsh-invest-provider-polymarket/host/execution-error
 */

/** 执行面错误码。 */
export type ExecutionErrorCode =
  | 'unauthorized'
  | 'not-covered'
  | 'rejected'
  | 'venue-error'
  | 'unknown';

/** 带封闭 `code` 的执行错误。 */
export class PolymarketExecutionError extends Error {
  readonly code: ExecutionErrorCode;

  constructor(code: ExecutionErrorCode, message: string) {
    super(message);
    this.name = 'PolymarketExecutionError';
    this.code = code;
  }
}

/**
 * 造一条执行错误。
 * @param code - 封闭码。
 * @param message - 诊断串（不得含密钥）。
 * @returns 错误。
 */
export function executionError(code: ExecutionErrorCode, message: string): PolymarketExecutionError {
  return new PolymarketExecutionError(code, message);
}

/**
 * 是否是本包的执行错误。
 * @param error - 任意值。
 * @returns 带本包错误时 true。
 */
export function isExecutionError(error: unknown): error is PolymarketExecutionError {
  return error instanceof PolymarketExecutionError;
}
