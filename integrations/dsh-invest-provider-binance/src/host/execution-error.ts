// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 执行面的错误码与构造器。
 *
 * 核心只认识一张**封闭**的错误码表（`unauthorized` / `not-covered` / `rejected` /
 * `venue-error` / `unknown`）；provider 的私有诊断串（`binance-order-too-small` 等）
 * 不能直接当 `error.code` 往外抛，否则执行面会把它们当成未知码。所以两者分开：
 *
 * - `code` —— 封闭码，UI/账本按它决定动作；
 * - `message` —— 私有诊断串，保留原文，排障时还能一眼看出是哪个分支。
 *
 * 三处执行器（现货 / USDⓈ-M / COIN-M）与两个本地模拟盘共用这一份映射，避免每个
 * 抛错点各写一遍而漏掉一条。
 *
 * @module dsh-invest-provider-binance/host/execution-error
 */

/** 执行面封闭错误码（与核心契约一致；不新增取值）。 */
export type ExecutionErrorCode =
  | 'unauthorized'
  | 'not-covered'
  | 'rejected'
  | 'venue-error'
  | 'unknown';

/** 封闭码的全集（测试用来钉住「没有第二条码表」）。 */
export const EXECUTION_ERROR_CODES: readonly ExecutionErrorCode[] = [
  'unauthorized',
  'not-covered',
  'rejected',
  'venue-error',
  'unknown',
];

/** 带封闭 `code` 的执行错误。 */
export class ExecutionError extends Error {
  readonly code: ExecutionErrorCode;

  constructor(code: ExecutionErrorCode, message: string) {
    super(message);
    this.name = 'BinanceExecutionError';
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

/**
 * 模拟盘撮合（`binance-paper-shared.ts`）的私有码 → 封闭码。
 *
 * 这些码与核心旧的 paper 撮合共用同一套词，但它们仍是**私有诊断串**，不能直接
 * 当 `error.code`。认不出的码按 `unknown` 处理（而不是猜一个动作）。
 */
const PAPER_ERROR_CODES: Readonly<Record<string, ExecutionErrorCode>> = {
  'paper-limit-price-required': 'rejected',
  'paper-limit-not-crossed': 'rejected',
  'paper-post-only-would-take': 'rejected',
  'paper-ioc-not-filled': 'rejected',
  'paper-insufficient-depth': 'rejected',
  'paper-fok-not-filled': 'rejected',
  'paper-conditional-not-filled': 'rejected',
  'paper-order-closed': 'rejected',
  // 没有线上 bar 时不能按委托价成交；这是「现在拿不到价」，不是订单本身非法。
  'paper-price-unavailable': 'rejected',
  'order-too-small': 'rejected',
  'history-not-installed': 'not-covered',
  // 账户数学的拒绝:钱/持仓不够是「这张单不能下」,不是执行面坏了。
  'insufficient-funds': 'rejected',
  'insufficient-position': 'rejected',
  'insufficient-margin': 'rejected',
  'reduce-only-no-short': 'rejected',
  'reduce-only-no-position': 'rejected',
  'reduce-only-wrong-side': 'rejected',
  'reduce-only-exceeds-position': 'rejected',
  'liquidated': 'rejected',
};

/**
 * 造一条模拟盘执行错误。
 * @param privateCode - 撮合层返回的私有码（进 `message`）。
 * @returns 带封闭 `code` 的错误。
 */
export function paperExecutionError(privateCode: string): ExecutionError {
  return executionError(PAPER_ERROR_CODES[privateCode] ?? 'unknown', privateCode);
}
