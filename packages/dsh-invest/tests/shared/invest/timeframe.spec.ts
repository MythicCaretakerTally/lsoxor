// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { timeframeOfVela, velaTimeframe, velaTimeframeMs } from '../../../src/shared/invest/timeframe.ts';
import { canonicalTimeframe } from '../../../src/shared/market/time.ts';

describe('velaTimeframe', () => {
  it('分钟用数字，日/周/月用大写字母', () => {
    expect(velaTimeframe('1m')).toBe('1');
    expect(velaTimeframe('1h')).toBe('60');
    expect(velaTimeframe('1d')).toBe('D');
    expect(velaTimeframe('1w')).toBe('W');
    expect(velaTimeframe('1M')).toBe('M');
    expect(velaTimeframe('1y')).toBe('Y');
    expect(velaTimeframe('2y')).toBe('2Y');
  });
  it('Vela 认得秒、tick 与任意分钟；年用 Y；季仍不是契约单位', () => {
    expect(velaTimeframe('1s')).toBe('1s');
    expect(velaTimeframe('90m')).toBe('90');
    expect(velaTimeframe('3m')).toBe('3');
    expect(velaTimeframe('tick')).toBe('1t');
    expect(velaTimeframe('5t')).toBe('5t');
    expect(velaTimeframe('1q')).toBeUndefined();
  });
});

describe('timeframeOfVela', () => {
  it('是 velaTimeframe 的反函数（在支持的子集上）', () => {
    for (const tf of ['1m', '5m', '15m', '30m', '1h', '1d', '1w', '1M'] as const) {
      expect(timeframeOfVela(velaTimeframe(tf)!)).toBe(tf);
    }
  });
  it('Vela 的 240（4h）有契约层写法，双向可译', () => {
    expect(velaTimeframe('4h')).toBe('240');
    expect(timeframeOfVela('240')).toBe('4h');
  });
  it('ccxt 的 2h/6h/8h/12h 双向可译', () => {
    for (const [tf, vela] of [['2h', '120'], ['6h', '360'], ['8h', '480'], ['12h', '720']] as const) {
      expect(velaTimeframe(tf)).toBe(vela);
      expect(timeframeOfVela(vela)).toBe(tf);
    }
  });
  it('Vela 的裸数字、日/周/月与任意单位都能折回契约写法', () => {
    expect(timeframeOfVela('60')).toBe('1h');
    expect(timeframeOfVela('90')).toBe('90m');
    expect(timeframeOfVela('10s')).toBe('10s');
    expect(timeframeOfVela('1D')).toBe('1d');
    expect(timeframeOfVela('2D')).toBe('2d');
    expect(timeframeOfVela('12M')).toBe('12M');
    expect(timeframeOfVela('5t')).toBe('5t');
    expect(timeframeOfVela('Y')).toBe('1y');
    expect(timeframeOfVela('1Y')).toBe('1y');
    // Vela 把年折成分钟数 525600；这是年，不是 365 天这个巧合。
    expect(timeframeOfVela('525600')).toBe('1y');
    expect(timeframeOfVela('1051200')).toBe('2y');
    expect(velaTimeframeMs('Y')).toBe(365 * 86_400_000);
    expect(velaTimeframeMs('2Y')).toBe(2 * 365 * 86_400_000);
  });
  it('Vela 的单字母大小写都接受；契约的 1m 与 1M 仍然不同', () => {
    expect(timeframeOfVela('D')).toBe('1d');
    expect(timeframeOfVela('d')).toBe('1d');
    expect(timeframeOfVela('M')).toBe('1M');
    expect(timeframeOfVela('m')).toBe('1M');
    expect(timeframeOfVela('S')).toBe('1s');
    expect(timeframeOfVela('H')).toBe('1h');
    expect(canonicalTimeframe('1m')).toBe('1m');
    expect(canonicalTimeframe('1M')).toBe('1M');
  });
});
