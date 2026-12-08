import { describe, expect, it, vi } from 'vitest';
import { createContributionRegistry } from '../../../../src/client/chart/contributions/registry.ts';
import { startChartContributions } from '../../../../src/client/chart/contributions/install.ts';
import { INVEST_FEATURES } from '../../../../src/client/invest/service.ts';

/**
 * 冒烟：一个"插件"只通过公开面（`ctx.invest.chart` 的 14 个方法）注册，接线后
 * Vela 侧全部收到、id 全部命名空间化、卸载后全部撤销。
 */
describe('贡献面冒烟', () => {
  it('能力清单里有全部 15 个接缝', () => {
    for (const feature of [
      'chartPanel', 'chartAction', 'chartIcon', 'symbolRanking', 'chartState', 'chartType',
      'nativeIndicator', 'rendererLayer', 'layout', 'legendAction', 'legendCallout',
      'defaultEngine', 'attachment', 'keybinding', 'marks',
    ]) {
      expect(INVEST_FEATURES).toContain(feature);
    }
  });

  it('面板 + 动作 + 图标 + 排序 + 布局', () => {
    const registry = createContributionRegistry(() => {});
    const calls: string[] = [];
    const offs = {
      panel: vi.fn(() => calls.push('off:panel')),
      action: vi.fn(() => calls.push('off:action')),
      layout: vi.fn(() => calls.push('off:layout')),
    };
    const seen: Array<[string, unknown]> = [];
    const seams = {
      panel: { registerSidePanel: (d: unknown) => { seen.push(['panel', d]); return offs.panel; } },
      action: { registerWidgetAction: (d: unknown) => { seen.push(['action', d]); return offs.action; } },
      icon: { registerIcon: (id: string, svg: string) => { seen.push(['icon', [id, svg]]); } },
      chartType: { registerChartType: vi.fn() },
      nativeIndicator: { registerNativeIndicator: vi.fn() },
      layer: { registerRendererLayer: vi.fn() },
      layout: {
        registerLayout: (d: unknown) => { seen.push(['layout', d]); return undefined; },
        unregisterLayout: () => { calls.push('unregister:layout'); },
      },
      ranking: { registerSymbolRanking: vi.fn(() => vi.fn()) },
      defaultEngine: { registerDefaultEngine: vi.fn(() => vi.fn()) },
      state: { registerStatePersistence: vi.fn(() => vi.fn()) },
      keybinding: { register: vi.fn(() => vi.fn()) },
      attachment: { registerWidgetAttachment: vi.fn(() => vi.fn()) },
      legendAction: { registerLegendAction: vi.fn(() => vi.fn()) },
      legendCallout: { registerLegendCallout: vi.fn(() => vi.fn()) },
    };

    const panelOff = registry.panel({ id: 'demo:panel', title: 'Demo', icon: 'demo:icon', mount: () => {} });
    const actionOff = registry.action({ id: 'demo:act', target: 'topbar', label: 'Demo', run: () => {} });
    const iconOff = registry.icon({ id: 'demo:icon', svg: '<svg/>' });
    const layoutOff = registry.layout({ id: 'demo:grid', definition: { id: 'demo:grid' } });

    const stop = startChartContributions({
      registry,
      seams,
      refresh: () => {},
      apiFor: () => ({}) as never,
      dockStripFor: () => () => () => {},
      engineApiFor: () => ({}) as never,
      claimedLanguages: new Set<string>(),
      warn: () => {},
    });

    expect(seen.map(([kind]) => kind).sort()).toEqual(['action', 'icon', 'layout', 'panel']);
    expect(seen.find(([kind]) => kind === 'panel')?.[1]).toMatchObject({ id: 'demo--panel' });
    expect(seen.find(([kind]) => kind === 'action')?.[1]).toMatchObject({ id: 'demo--act' });
    expect(seen.find(([kind]) => kind === 'icon')?.[1]).toEqual(['dsh-invest-demo--icon', '<svg/>']);

    panelOff();
    actionOff();
    iconOff();
    layoutOff();
    expect(offs.panel).toHaveBeenCalledTimes(1);
    expect(offs.action).toHaveBeenCalledTimes(1);
    expect(calls).toContain('unregister:layout');
    stop();
  });
});
