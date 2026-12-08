/**
 * 执行面的封闭错误码。
 *
 * 核心的 order-gate 只认 `unauthorized` / `not-covered` / `rejected` /
 * `venue-error` / `unknown`；provider 的私有诊断串（`longbridge-order-rejected`
 * 等）只能留在 `message`。执行器每个抛错点都要经过这里，否则 order-gate 会把
 * message 当成第二套码表。
 *
 * @module dsh-invest-provider-longbridge/host/execution-error
 */

/** 执行面封闭错误码（与核心契约一致；不新增取值）。 */
export type ExecutionErrorCode =
  | 'unauthorized'
  | 'not-covered'
  | 'rejected'
  | 'venue-error'
  | 'unknown';

/** 带封闭 `code` 的执行错误。 */
export class ExecutionError extends Error {
  readonly code: ExecutionErrorCode;

  constructor(code: ExecutionErrorCode, message: string) {
    super(message);
    this.name = 'LongbridgeExecutionError';
    this.code = code;
  }
}

/**
 * 造一条执行错误。
 * @param code - 封闭码。
 * @param message - 私有诊断串（保留原文，便于定位分支）。
 * @returns 带 `code` 的错误。
 */
export function executionError(code: ExecutionErrorCode, message: string): ExecutionError {
  return new ExecutionError(code, message);
}
