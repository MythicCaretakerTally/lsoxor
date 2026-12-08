// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行面的封闭错误码。
 *
 * 与核心 order-gate 的码表一致；provider 的私有诊断串留在 message 里。
 * 只有明确拒单才用 `rejected`，其余（超时、未知响应）让上层记成 unknown，
 * 交给对账而不是盲目重发。
 *
 * @module dsh-invest-provider-alpaca/host/execution-error
 */

export type ExecutionErrorCode =
  | 'unauthorized'
  | 'not-covered'
  | 'rejected'
  | 'venue-error'
  | 'unknown';

export class AlpacaExecutionError extends Error {
  readonly code: ExecutionErrorCode;

  constructor(code: ExecutionErrorCode, message: string) {
    super(message);
    this.name = 'AlpacaExecutionError';
    this.code = code;
  }
}

export function executionError(code: ExecutionErrorCode, message: string): AlpacaExecutionError {
  return new AlpacaExecutionError(code, message);
}
