// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { DynamicsTab } from '../../src/client/components/dynamics-tab.tsx';
import { createLocaleHub, DICT_EN, DICT_ZH, NAMESPACE } from '../../src/client/i18n.ts';
import { registerExecutorUi } from 'dsh-invest-executor-ui';
import { flush, makeLocaleFace, mount, sessionView, singleCurrencyView } from './helpers.tsx';

const STATS = {
  a1: { equity: 11100, pnl: 130.5, dayPnl: 8, positionsValue: 7000, startingEquity: 11000 },
  a2: { equity: 42500, pnl: -80, dayPnl: -5, positionsValue: 37900 },
};

describe('交易动态页签', () => {
  it('状态条 / KPI / 权益构成 / 持仓一次画全', () => {
    const view = singleCurrencyView();
    const hub = createLocaleHub('zh');
    const tree = mount(<DynamicsTab view={view} selectedAccountIds={[]} stats={{ a1: STATS.a1 }} hub={hub} />);
    expect(tree.query('[data-executor-dynamics]')?.getAttribute('data-status')).toBe('running');
    for (const text of ['交易动态', '运行中', '组合权益', '未实现盈亏', '持仓市值', '待处理', '权益构成', '持仓']) {
      expect(tree.text()).toContain(text);
    }
    expect(tree.text()).toContain('11,100.00 USDT');
    expect(tree.text()).toContain('+130.50 USDT');
    expect(tree.queryAll('[data-kpi]')).toHaveLength(4);
    // 盈亏 KPI 与持仓行都按涨跌方向取色（配色方向由页面上的宿主变量决定）。
    expect(tree.queryAll('[data-kpi]')[1]?.getAttribute('data-tone')).toBe('up');
    expect(tree.query('[data-position] .dsh-invest-executor-context-pos-pnl')?.getAttribute('data-tone')).toBe('up');
    expect(tree.queryAll('[data-position]')).toHaveLength(1);
    expect(tree.queryAll('[data-segment]')).toHaveLength(1);
    // 权益构成与持仓落在同一张 masonry 网格里：宽容器两列，窄容器一列。
    expect(tree.queryAll('.dsh-invest-executor-context-grid-item')).toHaveLength(2);
    tree.unmount();
  });

  it('embedded 模式只画动态卡片，不重复页头/KPI', () => {
    const view = singleCurrencyView();
    const hub = createLocaleHub('zh');
    const tree = mount(<DynamicsTab view={view} selectedAccountIds={[]} stats={{ a1: STATS.a1 }} hub={hub} embedded />);
    expect(tree.query('[data-executor-dynamics]')?.getAttribute('data-embedded')).toBe('true');
    expect(tree.query('[data-embedded-status]')?.textContent).toMatch(/\d{2}:\d{2}/);
    expect(tree.query('[data-embedded-pending]')?.textContent).not.toBe('');
    expect(tree.queryAll('[data-kpi]')).toHaveLength(0);
    expect(tree.queryAll('[data-position]')).toHaveLength(1);
    tree.unmount();
  });

  it('持仓行优先用 provider 注册的卡片', () => {
    const hub = createLocaleHub('zh');
    const dispose = registerExecutorUi({
      pluginId: 'binance',
      kind: 'perp',
      PositionCard: ({ position }) => <div data-provider-position>{position.instrument.ticker}</div>,
    });
    try {
      const tree = mount(<DynamicsTab view={singleCurrencyView()} selectedAccountIds={[]} stats={{ a1: STATS.a1 }} hub={hub} />);
      expect(tree.query('[data-provider-position]')?.textContent).toBe('BTCUSDT');
      expect(tree.query('[data-position]')).toBeNull();
      tree.unmount();
    } finally {
      dispose();
    }
  });

  it('多币种账户不做合并汇总', () => {
    const view = sessionView();
    const hub = createLocaleHub('zh');
    const tree = mount(<DynamicsTab view={view} selectedAccountIds={[]} hub={hub} />);
    expect(tree.text()).toContain('多币种');
    expect(tree.query('[data-composition-mixed]')?.textContent).toContain('多币种账户，不做合并汇总');
    expect(tree.queryAll('[data-segment]')).toHaveLength(0);
    tree.unmount();
  });

  it('空态有可断言文本', () => {
    const hub = createLocaleHub('zh');
    const base = singleCurrencyView();
    const view = { ...base, activity: [], inbox: [], orders: [], fills: [], positions: [], approvals: [], reconcile: [] };
    const tree = mount(<DynamicsTab view={view} selectedAccountIds={[]} hub={hub} />);
    expect(tree.text()).toContain('暂无持仓');
    tree.unmount();
  });

  it('语言面切换后标题与文案跟着变', async () => {
    const { face, setLocale } = makeLocaleFace();
    face.register(NAMESPACE, { zh: DICT_ZH, en: DICT_EN });
    const hub = createLocaleHub('en');
    hub.attach(face);
    const view = singleCurrencyView();
    const tree = mount(<DynamicsTab view={view} selectedAccountIds={[]} hub={hub} />);
    expect(tree.text()).toContain('交易动态');
    await flush(() => { setLocale('en'); });
    expect(tree.text()).toContain('Trade dynamics');
    expect(tree.text()).not.toContain('交易动态');
    tree.unmount();
  });
});
