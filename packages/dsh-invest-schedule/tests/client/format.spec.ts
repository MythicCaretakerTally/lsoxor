// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { countdownText, formatDuration } from '../../src/client/format.ts';
import { fallbackTranslate } from '../../src/client/i18n.ts';

describe('格式化', () => {
  it('倒计时:一天以内给时分秒,更远带天数,到点给一句提示', () => {
    const now = Date.parse('2026-11-30T08:00:00.000Z');
    expect(countdownText('2026-11-30T08:01:30.000Z', now, fallbackTranslate)).toBe('00:01:30');
    expect(countdownText('2026-11-30T09:20:00.000Z', now, fallbackTranslate)).toBe('01:20:00');
    expect(countdownText('2026-12-03T12:13:00.000Z', now, fallbackTranslate)).toBe('3d 04:13');
    expect(countdownText('2026-11-30T07:59:00.000Z', now, fallbackTranslate)).toBe('due now');
    expect(countdownText(undefined, now, fallbackTranslate)).toBe('');
    expect(countdownText('not-a-date', now, fallbackTranslate)).toBe('');
  });

  it('耗时:毫秒 / 秒 / 整秒', () => {
    expect(formatDuration(800)).toBe('800ms');
    expect(formatDuration(1_250)).toBe('1.3s');
    expect(formatDuration(92_000)).toBe('92s');
  });
});
