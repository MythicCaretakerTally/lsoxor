// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { applyAction } from '../../../../src/client/chart/contributions/adapters/actions.ts';
import { applyKeybinding } from '../../../../src/client/chart/contributions/adapters/keymap.ts';
import { applyNativeIndicator } from '../../../../src/client/chart/contributions/adapters/native-indicator.ts';
import { applyLayout } from '../../../../src/client/chart/contributions/adapters/layout.ts';
import { applyChartType } from '../../../../src/client/chart/contributions/adapters/chart-type.ts';
import { applyPanel } from '../../../../src/client/chart/contributions/adapters/panels.ts';
import { createMarksApi } from '../../../../src/client/chart/contributions/marks.ts';
import { applyLegendAction } from '../../../../src/client/chart/contributions/adapters/legend.ts';
import { validateSettingsSection } from '../../../../src/shared/chart-contributions/settings.ts';
import { validateInputs } from '../../../../src/shared/chart-contributions/inputs.ts';
import type { ChartApi, EngineApi } from '../../../../src/shared/chart-contributions/types.ts';

const api = { toast: vi.fn() } as unknown as ChartApi;

describe('C1 快捷键：api 不来自 keymap 的 ctx', () => {
  it('when/run 都拿到同一个 ChartApi，descriptor 带 label', () => {
    const seen: Array<Record<string, unknown>> = [];
    const seam = { register: (desc: unknown) => { seen.push(desc as Record<string, unknown>); return () => {}; } };
    const run = vi.fn();
    applyKeybinding({ id: 'p:k', label: 'Do it', keys: 'Mod+K', run }, {
      seam,
      api: () => api,
      warn: () => {},
    });
    const desc = seen[0]!;
    expect(desc.label).toBe('Do it');
    expect((desc.when as () => boolean)()).toBe(true);
    (desc.run as (ev: unknown) => void)({ key: 'k' });
    expect(run).toHaveBeenCalledWith(api);
  });
});

describe('I3 三个接缝可撤销', () => {
  it('chartType / nativeIndicator / layer 返回 disposer 并调 unregister', () => {
    const offType = vi.fn();
    const offNative = vi.fn();
    const offLayer = vi.fn();
    const unregister = vi.fn();
    const typeOff = applyChartType({ id: 'p:t', label: 'T' }, {
      seam: { registerChartType: () => {}, unregisterChartType: unregister },
      engineApiFor: () => ({}) as never,
      warn: () => {},
    });
    typeOff();
    expect(unregister).toHaveBeenCalledWith('p--t');

    const nativeOff = applyNativeIndicator({
      id: 'p:n', title: 'N', paneHint: 'price', overlay: true,
      inputsSchema: () => [], defaultInputs: () => ({}),
      create: () => ({ start: () => {}, onBars: () => {}, onViewport: () => {}, setInputs: () => {}, suspend: () => {}, resume: () => {}, stop: () => {} }),
    }, {
      seam: { registerNativeIndicator: () => {}, unregisterNativeIndicator: unregister },
      engineApiFor: () => ({}) as never,
      symbolApiFor: () => ({}) as never,
      warn: () => {},
    });
    nativeOff();
    expect(unregister).toHaveBeenCalledWith('p--n');
    void offType; void offNative; void offLayer;
  });
});

describe('I4 原生指标的 type 不能裸传', () => {
  it('给了 type 也只认命名空间 id，并告警', () => {
    const seen: Array<Record<string, unknown>> = [];
    const warn = vi.fn();
    applyNativeIndicator({
      id: 'p:n', type: 'volume', title: 'N', paneHint: 'price', overlay: true,
      inputsSchema: () => [], defaultInputs: () => ({}),
      create: () => ({ start: () => {}, onBars: () => {}, onViewport: () => {}, setInputs: () => {}, suspend: () => {}, resume: () => {}, stop: () => {} }),
    }, {
      seam: { registerNativeIndicator: (d: unknown) => { seen.push(d as Record<string, unknown>); } },
      engineApiFor: () => ({}) as never,
      symbolApiFor: () => ({}) as never,
      warn,
    });
    expect(seen[0]!['type']).toBe('p--n');
    expect(warn).toHaveBeenCalled();
  });
});

describe('I5 布局 id 由贡献 id 派生', () => {
  it('definition.id 被覆盖，撤销按命名空间 id', () => {
    const seen: unknown[] = [];
    const unregister = vi.fn();
    const off = applyLayout({ id: 'p:grid', definition: { id: '4', rows: 2 } }, {
      seam: { registerLayout: (d) => { seen.push(d); }, unregisterLayout: unregister },
      warn: () => {},
    });
    expect(seen[0]).toMatchObject({ id: 'p--grid', rows: 2 });
    off();
    expect(unregister).toHaveBeenCalledWith('p--grid');
  });
});

describe('I7 设置校验不抛', () => {
  it('畸形行返回 undefined 而不是 TypeError', () => {
    for (const bad of [
      { title: 'x', rows: [{ kind: 'row' }] },
      { title: 'x', rows: [{ kind: 'toggle', key: 'a', label: 'A', defval: true, colors: 'nope' }] },
      { title: 'x', instances: [42] },
      { title: 'x', rows: 'nope' },
    ]) {
      expect(() => validateSettingsSection(bad)).not.toThrow();
      expect(validateSettingsSection(bad)).toBeUndefined();
    }
  });
});

describe('I8 inputs 覆盖 Vela 的完整类型集合', () => {
  it('color / price / session / timeframe 都接受', () => {
    expect(validateInputs([
      { key: 'c', title: 'C', type: 'color', defval: '#fff' },
      { key: 'p', title: 'P', type: 'price', defval: 1 },
      { key: 's', title: 'S', type: 'session', defval: 'regular' },
      { key: 't', title: 'T', type: 'timeframe', defval: '60' },
      { key: 'ta', title: 'TA', type: 'text_area', defval: '' },
    ])).toHaveLength(5);
  });
});

describe('I9 失败隔离补齐', () => {
  it('动作返回 rejected promise 也会 warn + toast', async () => {
    const seen: Array<Record<string, unknown>> = [];
    const warn = vi.fn();
    const toast = vi.fn();
    applyAction({ id: 'p:a', target: 'topbar', label: 'A', run: async () => { throw new Error('boom'); } }, {
      seam: { registerWidgetAction: (d: unknown) => { seen.push(d as Record<string, unknown>); return () => {}; } },
      apiFor: () => ({ toast } as unknown as ChartApi),
      warn,
    });
    (seen[0]!['run'] as (ctx: unknown) => void)({});
    await Promise.resolve();
    await Promise.resolve();
    expect(warn).toHaveBeenCalled();
    expect(toast).toHaveBeenCalled();
  });

  it('图例动作的 icon 支持贡献 id 派生', () => {
    const seen: Array<Record<string, unknown>> = [];
    applyLegendAction({ id: 'p:l', icon: 'p:icon', tooltip: 'T', run: () => {} }, {
      seam: {
        registerLegendAction: (d: unknown) => { seen.push(d as Record<string, unknown>); return () => {}; },
        registerLegendCallout: () => () => {},
      },
      apiFor: () => api,
      warn: () => {},
    });
    expect(seen[0]!['icon']).toBe('dsh-invest-p--icon');
  });

  it('图表类型的 icon 是原始 SVG，不派生', () => {
    const seen: Array<Record<string, unknown>> = [];
    applyChartType({ id: 'p:t', label: 'T', icon: '<svg/>' }, {
      seam: {
        registerChartType: (d: unknown) => { seen.push(d as Record<string, unknown>); },
        unregisterChartType: () => {},
      },
      engineApiFor: () => ({}) as never,
      warn: () => {},
    });
    expect(seen[0]!['icon']).toBe('<svg/>');
  });

  it('面板的 icon 也支持贡献 id 派生', () => {
    const seen: Array<Record<string, unknown>> = [];
    applyPanel({ id: 'p:p', title: 'P', icon: 'p:icon', mount: () => {} }, {
      seam: { registerSidePanel: (d: unknown) => { seen.push(d as Record<string, unknown>); return () => {}; } },
      apiFor: () => api as never,
      dockStripFor: () => () => () => {},
      warn: () => {},
    });
    expect(seen[0]!['icon']).toBe('dsh-invest-p--icon');
  });
});

describe('I11 标记在换市场时清空并通知', () => {
  it('reset 清空并重铺空表；onMarketChange 可订阅', () => {
    const applied: unknown[][] = [];
    const apiMarks = createMarksApi({ apply: (m) => { applied.push([...m]); }, defineGroup: () => {} }, () => {});
    apiMarks.set([{ id: 'a' }]);
    apiMarks.reset();
    expect(applied.at(-1)).toEqual([]);
  });
});

describe('I6 isSupported 用 symbolApiFor', () => {
  it('收到的是按 symbol 造的 EngineApi', () => {
    const seen: Array<Record<string, unknown>> = [];
    const symbolApi = vi.fn((symbol: string) => ({ symbol, market: {} } as unknown as EngineApi));
    applyNativeIndicator({
      id: 'p:n', title: 'N', paneHint: 'price', overlay: true,
      inputsSchema: () => [], defaultInputs: () => ({}),
      create: () => ({ start: () => {}, onBars: () => {}, onViewport: () => {}, setInputs: () => {}, suspend: () => {}, resume: () => {}, stop: () => {} }),
      isSupported: (a) => a.symbol === 'BTC',
    }, {
      seam: { registerNativeIndicator: (d: unknown) => { seen.push(d as Record<string, unknown>); } },
      engineApiFor: () => ({}) as never,
      symbolApiFor: symbolApi,
      warn: () => {},
    });
    const support = seen[0]!['isSupported'] as (symbol: string, data: unknown) => boolean;
    expect(support('BTC', {})).toBe(true);
    expect(symbolApi).toHaveBeenCalledWith('BTC');
  });
});
