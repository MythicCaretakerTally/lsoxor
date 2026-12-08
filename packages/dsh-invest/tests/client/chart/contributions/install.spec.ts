// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { createContributionRegistry } from '../../../../src/client/chart/contributions/registry.ts';
import { startChartContributions } from '../../../../src/client/chart/contributions/install.ts';

function makeSeams() {
  const offAction = vi.fn();
  const offPanel = vi.fn();
  const actions = vi.fn(() => offAction);
  const panels = vi.fn(() => offPanel);
  const icons = vi.fn();
  return {
    offAction,
    offPanel,
    actions,
    panels,
    icons,
    seams: {
      action: { registerWidgetAction: actions },
      panel: { registerSidePanel: panels },
      icon: { registerIcon: icons },
      chartType: { registerChartType: vi.fn() },
      nativeIndicator: { registerNativeIndicator: vi.fn() },
      layer: { registerRendererLayer: vi.fn() },
      layout: { registerLayout: vi.fn() },
      ranking: { registerSymbolRanking: vi.fn(() => vi.fn()) },
      defaultEngine: { registerDefaultEngine: vi.fn(() => vi.fn()) },
      state: { registerStatePersistence: vi.fn(() => vi.fn()) },
      keybinding: { register: vi.fn(() => vi.fn()) },
      attachment: { registerWidgetAttachment: vi.fn(() => vi.fn()) },
      legendAction: { registerLegendAction: vi.fn(() => vi.fn()) },
      legendCallout: { registerLegendCallout: vi.fn(() => vi.fn()) },
    },
  };
}

function start(registry: ReturnType<typeof createContributionRegistry>, extra: {
  seams: ReturnType<typeof makeSeams>['seams'];
  refresh: () => void;
  warn: (message: string) => void;
  subscribeVisibility?: (listener: () => void) => () => void;
}) {
  return startChartContributions({
    registry,
    seams: extra.seams,
    refresh: extra.refresh,
    warn: extra.warn,
    apiFor: () => ({}) as never,
    dockStripFor: () => () => () => {},
    engineApiFor: () => ({}) as never,
    claimedLanguages: new Set<string>(),
    ...(extra.subscribeVisibility === undefined ? {} : { subscribeVisibility: extra.subscribeVisibility }),
  });
}

describe('贡献接线', () => {
  it('启动时应用已注册的贡献，并刷新一次（面板按钮要靠它投影）', () => {
    const registry = createContributionRegistry(() => {});
    const { seams, actions, panels, icons } = makeSeams();
    const refresh = vi.fn();
    registry.action({ id: 'p:a', target: 'topbar', label: 'A', run: () => {} });
    registry.panel({ id: 'p:p', title: 'P', icon: 'i', mount: () => {} });
    registry.icon({ id: 'p:i', svg: '<svg/>' });
    start(registry, { seams, refresh, warn: () => {} });
    expect(actions).toHaveBeenCalledTimes(1);
    expect(panels).toHaveBeenCalledTimes(1);
    expect(icons).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('启动后新增只应用新增的，并刷新一次', () => {
    const registry = createContributionRegistry(() => {});
    const { seams, actions } = makeSeams();
    const refresh = vi.fn();
    start(registry, { seams, refresh, warn: () => {} });
    registry.action({ id: 'p:a', target: 'topbar', label: 'A', run: () => {} });
    expect(actions).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('撤销一条：disposer 被调一次，刷新一次', () => {
    const registry = createContributionRegistry(() => {});
    const { seams, offPanel } = makeSeams();
    const refresh = vi.fn();
    start(registry, { seams, refresh, warn: () => {} });
    const off = registry.panel({ id: 'p:p', title: 'P', icon: 'i', mount: () => {} });
    off();
    expect(offPanel).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('stop 之后不再应用', () => {
    const registry = createContributionRegistry(() => {});
    const { seams, actions } = makeSeams();
    const refresh = vi.fn();
    const stop = start(registry, { seams, refresh, warn: () => {} });
    stop();
    registry.action({ id: 'p:a', target: 'topbar', label: 'A', run: () => {} });
    expect(actions).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('一条应用抛错不影响其它条', () => {
    const registry = createContributionRegistry(() => {});
    const warn = vi.fn();
    const { seams, panels } = makeSeams();
    const actions = vi.fn(() => { throw new Error('boom'); });
    seams.action = { registerWidgetAction: actions };
    registry.action({ id: 'p:a', target: 'topbar', label: 'A', run: () => {} });
    registry.panel({ id: 'p:p', title: 'P', icon: 'i', mount: () => {} });
    expect(() => start(registry, { seams, refresh: vi.fn(), warn })).not.toThrow();
    expect(panels).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('面板 when', () => {
  it('条件为假时不登记；可见性通知后按新条件登记/撤销', () => {
    const registry = createContributionRegistry(() => {});
    const { seams, panels, offPanel } = makeSeams();
    const refresh = vi.fn();
    let visible = false;
    let notify: () => void = () => {};
    const stop = start(registry, {
      seams,
      refresh,
      warn: () => {},
      subscribeVisibility: (listener) => {
        notify = listener;
        return () => { notify = () => {}; };
      },
    });
    registry.panel({ id: 'p:p', title: 'P', icon: 'i', mount: () => {}, when: () => visible });
    expect(panels).not.toHaveBeenCalled();

    visible = true;
    notify();
    expect(panels).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);

    visible = false;
    notify();
    expect(offPanel).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(2);
    stop();
  });

  it('条件抛错按可见处理（失败开放）并告警', () => {
    const registry = createContributionRegistry(() => {});
    const { seams, panels } = makeSeams();
    const warn = vi.fn();
    const refresh = vi.fn();
    registry.panel({
      id: 'p:p',
      title: 'P',
      icon: 'i',
      mount: () => {},
      when: () => { throw new Error('boom'); },
    });
    start(registry, { seams, refresh, warn });
    expect(panels).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('面板 p:p when'));
  });
});
