// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 粗市场声明 vs 精确市场键。
 *
 * 发现阶段只能声明 `future-usdt` / `linear-unknown`；驱动写盘写的是
 * `future-linear-usdt-20250328` 这类精确键。核心读名录/读 instrument 必须认这条映射。
 */
import { describe, expect, it } from 'vitest';
import { marketTypeMatches } from '../../../src/host/lake/market-type.ts';

describe('marketTypeMatches', () => {
  it('精确键只认自己；spot 没有第二种写法', () => {
    expect(marketTypeMatches('spot', 'spot')).toBe(true);
    expect(marketTypeMatches('spot', 'linear-usdt')).toBe(false);
    expect(marketTypeMatches('linear-usdt', 'linear-usdt')).toBe(true);
    expect(marketTypeMatches('linear-usdc', 'linear-usdt')).toBe(false);
    expect(marketTypeMatches('usdm', 'usdm')).toBe(true);
  });

  it('unknown 结算币服务同族实际键', () => {
    expect(marketTypeMatches('linear-unknown', 'linear-usdt')).toBe(true);
    expect(marketTypeMatches('future-unknown', 'future-inverse-btc-20250328')).toBe(true);
    expect(marketTypeMatches('option-unknown', 'option-linear-usdt-20241227-100000-C')).toBe(true);
  });

  it('族声明服务整族', () => {
    expect(marketTypeMatches('linear', 'linear-usdt')).toBe(true);
    expect(marketTypeMatches('future', 'future-linear-usdt-20250328')).toBe(true);
    expect(marketTypeMatches('option', 'option-inverse-btc-20241227-100000-C')).toBe(true);
  });

  it('粗交割/期权键只服务同结算币，不替别的结算币兜底', () => {
    expect(marketTypeMatches('future-usdt', 'future-linear-usdt-20250328')).toBe(true);
    expect(marketTypeMatches('future-usdt', 'future-inverse-btc-20250328')).toBe(false);
    expect(marketTypeMatches('option-usdt', 'option-linear-usdt-20241227-100000-C')).toBe(true);
    expect(marketTypeMatches('option-usdt', 'option-inverse-btc-20241227-100000-C')).toBe(false);
  });

  it('粗声明比精确键短时不会误配到别的族', () => {
    expect(marketTypeMatches('future-usdt', 'linear-usdt')).toBe(false);
    expect(marketTypeMatches('option-usdt', 'future-linear-usdt-20250328')).toBe(false);
  });
});
