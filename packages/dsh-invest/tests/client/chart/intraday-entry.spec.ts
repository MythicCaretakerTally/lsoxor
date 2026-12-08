// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import {
  hostSupportsIntraday,
  intradayContextOf,
  setIntradayContext,
  setIntradaySupport,
} from '../../../src/client/chart/intraday-entry.ts';

const subject = { venue: 'sina.cn', ticker: 'sh600519' };

describe('intraday entry table', () => {
  it('支持表：明确写 true 才放行', () => {
    const host = document.createElement('div');
    expect(hostSupportsIntraday(host)).toBe(false);
    setIntradaySupport(host, true);
    expect(hostSupportsIntraday(host)).toBe(true);
    setIntradaySupport(host, false);
    expect(hostSupportsIntraday(host)).toBe(false);
  });

  it('上下文带上 subject/clock/状态行回调，可清空', () => {
    const host = document.createElement('div');
    const setStatuslineOhlc = () => {};
    setIntradayContext(host, { subject, setStatuslineOhlc });
    expect(intradayContextOf(host)).toMatchObject({ subject, setStatuslineOhlc });
    setIntradayContext(host, undefined);
    expect(intradayContextOf(host)).toBeUndefined();
  });

  it('undefined host 不抛', () => {
    expect(() => setIntradaySupport(undefined, true)).not.toThrow();
    expect(() => setIntradayContext(undefined, { subject })).not.toThrow();
    expect(hostSupportsIntraday(undefined)).toBe(false);
    expect(intradayContextOf(undefined)).toBeUndefined();
  });
});
