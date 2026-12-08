// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 详情内 tab 的浏览埋点:只在真的切换时报一次,标的与 tab 都进字段。
 * @module tests/client/instrument-telemetry
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/client/diagnostics.ts', () => ({ reportToHost: vi.fn() }));
import { reportToHost } from '../../src/client/diagnostics.ts';
import { reportDetailTab } from '../../src/client/instrument/telemetry.ts';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('详情 tab 埋点', () => {
  it('切换时报 instrument 与目标 tab', () => {
    reportDetailTab({ venue: 'TENCENT', ticker: '600519' }, 'core:chart', 'core:news');
    expect(reportToHost).toHaveBeenCalledWith('ui.instrument.tab', {
      instrument: 'TENCENT:600519',
      tab: 'core:news',
    });
  });

  it('同一个 tab 不报(点当前 tab 不是浏览行为)', () => {
    reportDetailTab({ venue: 'TENCENT', ticker: '600519' }, 'core:news', 'core:news');
    expect(reportToHost).not.toHaveBeenCalled();
  });

  it('没有标的不报', () => {
    reportDetailTab({ ticker: '' }, 'core:chart', 'core:news');
    expect(reportToHost).not.toHaveBeenCalled();
  });
});
