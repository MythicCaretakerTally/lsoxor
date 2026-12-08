// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { protectiveCrossed } from '../../src/shared/trading/index.ts';

describe('protectiveCrossed', () => {
  /*
   * 判据是「价格是否已经到了那条线之外」，不是「是否从另一侧穿过来」。
   *
   * 2026-11-03 的 SOXL 多单证明了旧口径会静默失效：保护单 armed 在 75.2862，
   * 而 WS 反复断开（`ws.close 1005`），等第一笔可用报价到达时价格已经在 75 下方
   * —— 要求「上一笔在线上方」的旧判据从此恒假，止损一次都没触发。
   */
  it('fires as soon as price is at or beyond the trigger', () => {
    expect(protectiveCrossed({ triggerPrice: 120, direction: 'above' }, 120)).toBe(true);
    expect(protectiveCrossed({ triggerPrice: 120, direction: 'above' }, 121)).toBe(true);
    expect(protectiveCrossed({ triggerPrice: 80, direction: 'below' }, 80)).toBe(true);
    expect(protectiveCrossed({ triggerPrice: 80, direction: 'below' }, 79)).toBe(true);
  });

  it('does not fire while price is still on the safe side', () => {
    expect(protectiveCrossed({ triggerPrice: 120, direction: 'above' }, 119)).toBe(false);
    expect(protectiveCrossed({ triggerPrice: 80, direction: 'below' }, 81)).toBe(false);
  });

  it('rejects non-finite prices', () => {
    expect(protectiveCrossed({ triggerPrice: 120, direction: 'above' }, Number.NaN)).toBe(false);
    expect(protectiveCrossed({ triggerPrice: Number.NaN, direction: 'above' }, 121)).toBe(false);
  });
});
