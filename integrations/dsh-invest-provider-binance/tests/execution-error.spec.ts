/**
 * 执行面错误码：私有诊断串 → 封闭码表。
 *
 * 核心只认识 `unauthorized | not-covered | rejected | venue-error | unknown`；
 * provider 的 `binance-*` 分支名只能留在 `message` 里。这张表就是映射的唯一真源，
 * 执行器里每个抛错点都必须经过 `executionError()`。
 *
 * @module tests/execution-error
 */

import { describe, expect, it } from 'vitest';
import {
  EXECUTION_ERROR_CODES,
  executionError,
  paperExecutionError,
  type ExecutionErrorCode,
} from '../src/host/execution-error.ts';

/** 私有诊断串 → 封闭码（与 lead 的收口清单逐条对应）。 */
const TABLE: readonly (readonly [string, ExecutionErrorCode])[] = [
  ['binance-credentials-missing', 'unauthorized'],
  ['binance-order-not-filled', 'rejected'],
  ['binance-order-too-small', 'rejected'],
  ['binance-paper-qty-invalid', 'rejected'],
  ['binance-paper-price-required', 'rejected'],
  ['binance-paper-state-corrupt', 'venue-error'],
  ['binance-coinm-symbol-missing', 'not-covered'],
  ['binance-coinm-conditional-unsupported', 'not-covered'],
  ['paper-limit-price-required', 'rejected'],
  ['paper-limit-not-crossed', 'rejected'],
  ['order-too-small', 'rejected'],
  ['history-not-installed', 'not-covered'],
  ['insufficient-funds', 'rejected'],
  ['insufficient-position', 'rejected'],
  ['insufficient-margin', 'rejected'],
  ['reduce-only-no-short', 'rejected'],
  ['reduce-only-no-position', 'rejected'],
  ['reduce-only-wrong-side', 'rejected'],
  ['reduce-only-exceeds-position', 'rejected'],
];

describe('executionError', () => {
  it('每条私有诊断串都映射到封闭码，message 保留原文', () => {
    for (const [privateCode, closed] of TABLE) {
      const error = executionError(closed, privateCode);
      expect(error.code, privateCode).toBe(closed);
      expect(error.message, privateCode).toBe(privateCode);
      expect(EXECUTION_ERROR_CODES, privateCode).toContain(error.code);
    }
  });

  it('模拟盘撮合层的私有码也走同一张封闭码表', () => {
    for (const [privateCode, closed] of TABLE.slice(8)) {
      const error = paperExecutionError(privateCode);
      expect(error.code, privateCode).toBe(closed);
      expect(error.message, privateCode).toBe(privateCode);
    }
    // 认不出的私有码不能猜一个动作。
    expect(paperExecutionError('some-new-paper-code').code).toBe('unknown');
  });

  it('封闭码表只有五个取值，没有第二条码表', () => {
    expect([...EXECUTION_ERROR_CODES].sort()).toEqual([
      'not-covered', 'rejected', 'unauthorized', 'unknown', 'venue-error',
    ]);
  });

  it('是 Error 实例，诊断名可辨认', () => {
    const error = executionError('rejected', 'binance-order-not-filled');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('BinanceExecutionError');
  });
});
