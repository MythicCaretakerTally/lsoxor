// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 执行面的错误码与构造器。
 *
 * 核心只认识一张**封闭**的错误码表(`unauthorized` / `not-covered` / `rejected` /
 * `venue-error` / `unknown`);provider 的私有诊断串(`paper-limit-not-crossed` 等)
 * 不能直接当 `error.code` 往外抛。所以两者分开:
 *
 * - `code` —— 封闭码,UI/账本按它决定动作;
 * - `message` —— 私有诊断串,保留原文,排障时还能一眼看出是哪个分支。
 *
 * 这些私有码与核心旧的 paper 撮合、以及 binance / ccxt 的执行器共用同一套词,
 * agent 与界面不需要学第二套。
 *
 * @module dsh-invest-provider-infoway/host/execution-error
 */

/** 执行面封闭错误码(与核心契约一致;不新增取值)。 */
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
    this.name = 'InfowayExecutionError';
    this.code = code;
  }
}

/** 造一条执行错误。 */
export function executionError(code: ExecutionErrorCode, message: string): ExecutionError {
  return new ExecutionError(code, message);
}

/**
 * 模拟盘撮合的私有码 → 封闭码。
 *
 * 认不出的码按 `unknown` 处理(而不是猜一个动作)。
 */
const PAPER_ERROR_CODES: Readonly<Record<string, ExecutionErrorCode>> = {
  'paper-limit-price-required': 'rejected',
  'paper-limit-not-crossed': 'rejected',
  'order-too-small': 'rejected',
  'qty-invalid': 'rejected',
  'price-required': 'rejected',
  'paper-price-unavailable': 'rejected',
  'history-not-installed': 'not-covered',
  'history-venue-mismatch': 'not-covered',
  // 账户数学的拒绝:钱/持仓不够是「这张单不能下」,不是执行面坏了。
  'insufficient-funds': 'rejected',
  'insufficient-position': 'rejected',
  'reduce-only-no-short': 'rejected',
};

/**
 * 造一条模拟盘执行错误。
 * @param privateCode - 撮合层返回的私有码(进 `message`)。
 * @returns 带封闭 `code` 的错误。
 */
export function paperExecutionError(privateCode: string): ExecutionError {
  return executionError(PAPER_ERROR_CODES[privateCode] ?? 'unknown', privateCode);
}
