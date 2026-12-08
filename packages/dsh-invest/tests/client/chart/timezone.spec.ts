// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 默认时区：系统/宿主 → `Etc/UTC` 的回落。
 * @module tests/client/chart/timezone
 */

import { describe, expect, it, vi } from 'vitest';
import { defaultChartTimezone, FALLBACK_TIMEZONE } from '../../../src/client/chart/timezone.ts';

describe('defaultChartTimezone', () => {
  it('用运行环境给的 IANA 时区', () => {
    expect(defaultChartTimezone(() => 'Asia/Shanghai')).toBe('Asia/Shanghai');
  });

  it('取不到名字 → Etc/UTC', () => {
    expect(defaultChartTimezone(() => undefined)).toBe(FALLBACK_TIMEZONE);
    expect(defaultChartTimezone(() => '')).toBe(FALLBACK_TIMEZONE);
    expect(defaultChartTimezone(() => '   ')).toBe(FALLBACK_TIMEZONE);
  });

  it('Intl 不认的时区名 → Etc/UTC', () => {
    expect(defaultChartTimezone(() => 'Mars/Olympus')).toBe(FALLBACK_TIMEZONE);
  });

  it('Intl 本身不可用（读运行环境时抛错）→ Etc/UTC', () => {
    const spy = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new Error('no Intl');
    });
    try {
      expect(defaultChartTimezone()).toBe(FALLBACK_TIMEZONE);
    } finally {
      spy.mockRestore();
    }
  });
});
