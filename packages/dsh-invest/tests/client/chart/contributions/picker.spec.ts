// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 图表选择器注册面：包注册 opener，详情页与动作共用。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chartContributionRegistry, hasChartPicker, openChartPicker,
} from '../../../../src/client/chart/contributions/registry.ts';
import type { ChartApi } from '../../../../src/shared/chart-contributions/types.ts';

const disposers: Array<() => void> = [];
afterEach(() => { for (const dispose of disposers.splice(0)) dispose(); });

describe('图表选择器注册面', () => {
  it('注册后 has/open 都能用，撤销后恢复没有选择器', () => {
    const close = vi.fn();
    expect(hasChartPicker()).toBe(false);
    const dispose = chartContributionRegistry.picker({
      id: 'dsh-invest-indicator:picker',
      open: () => close,
    });
    disposers.push(dispose);
    expect(hasChartPicker()).toBe(true);
    expect(openChartPicker({} as ChartApi)).toBe(close);
    dispose();
    expect(hasChartPicker()).toBe(false);
    expect(openChartPicker({} as ChartApi)).toBeUndefined();
  });
});
