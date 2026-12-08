// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 布局菜单：已打开的图 / 新建 / 复制 / 改名 / 我的全部布局 / 导入 / 探索。
 *
 * 两条硬约束：「探索布局」点了要如实说需要云端（不假装在加载）；改名只改
 * 显示名，slug 不动（slug 是目录名）。
 * @module tests/client/charts/menu
 */

import { describe, expect, test, vi } from 'vitest';
import { ChartsMenu } from '../../../src/client/components/charts-menu.tsx';
import type { ChartSummary } from '../../../src/shared/charts.ts';
import { DICT_ZH, interpolate } from '../../../src/client/i18n.ts';
import { flush, mount } from '../helpers/kit.ts';

const t = (key: string, params?: Record<string, string | number>): string =>
  interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key, params);

/** 一张摘要。 */
function chart(slug: string, name: string, symbol = 'BINANCE:BTCUSDT'): ChartSummary {
  return {
    slug, name, timeframe: '60', revision: 1, updatedAt: 1, source: 'file',
    instrument: { venue: 'BINANCE', ticker: symbol.replace('BINANCE:', ''), type: 'crypto' },
  };
}

/** 受控输入在 jsdom 里要绕过 React 的 value 追踪，否则 onChange 不触发。 */
function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** 默认 props。 */
function props(overrides: Partial<Parameters<typeof ChartsMenu>[0]> = {}) {
  const charts = [chart('btc', 'BTC Spot'), chart('eth', 'ETH Range', 'BINANCE:ETHUSDT')];
  return {
    t,
    open: charts,
    active: 'btc',
    onSelect: vi.fn(),
    onCreate: vi.fn(),
    onDuplicate: vi.fn(),
    onRename: vi.fn(),
    onExplore: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

describe('ChartsMenu', () => {
  test('列出已打开的图并高亮 active；点行回调 onSelect', () => {
    const given = props();
    const view = mount(<ChartsMenu {...given} />);
    const rows = view.queryAll('.dsh-invest-workspace-item');
    // 两行 tab + 三个动作（新建/复制/探索）
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('BTC Spot'),
      expect.stringContaining('ETH Range'),
    ].concat(rows.slice(2).map((row) => row.textContent)));
    expect(view.query('.dsh-invest-workspace-row')?.getAttribute('data-active')).toBe('true');
    rows[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(given.onSelect).toHaveBeenCalledWith('eth');
    view.unmount();
  });

  test('新建 / 复制 各自回调；本地「我的全部布局」还在', () => {
    const given = props({ onAll: vi.fn() });
    const view = mount(<ChartsMenu {...given} />);
    view.query('[data-role="new"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    view.query('[data-role="duplicate"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    view.query('[data-role="all"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(given.onCreate).toHaveBeenCalledTimes(1);
    expect(given.onDuplicate).toHaveBeenCalledTimes(1);
    expect(given.onAll).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('云端能力关闭（默认）：探索/发布不渲染', () => {
    const given = props({ onPublish: vi.fn() });
    const view = mount(<ChartsMenu {...given} />);
    expect(view.query('[data-role="explore"]')).toBeNull();
    expect(view.query('[data-role="publish"]')).toBeNull();
    expect(given.onExplore).not.toHaveBeenCalled();
    view.unmount();
  });

  test('云端能力开启：探索/发布渲染，点击各自回调', () => {
    const given = props({
      capabilities: { explore: true, publish: true },
      onPublish: vi.fn(),
    });
    const view = mount(<ChartsMenu {...given} />);
    view.query('[data-role="explore"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    view.query('[data-role="publish"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(given.onExplore).toHaveBeenCalledTimes(1);
    expect(given.onPublish).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('能力说能发布、但没给处理器 → 不画一个点了没反应的入口', () => {
    const view = mount(<ChartsMenu {...props({ capabilities: { explore: false, publish: true } })} />);
    expect(view.query('[data-role="publish"]')).toBeNull();
    view.unmount();
  });

  test('搜索过滤已打开的图', () => {
    const view = mount(<ChartsMenu {...props()} />);
    const input = view.query('.dsh-invest-workspace-search-input') as HTMLInputElement;
    setInputValue(input, 'eth');
    const rows = view.queryAll('.dsh-invest-workspace-row');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain('ETH Range');
    view.unmount();
  });

  test('改名：点「重命名」把当前布局交给页面的改名弹窗', async () => {
    const given = props();
    const view = mount(<ChartsMenu {...given} />);
    await flush(() => { view.query('[data-role="rename"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(given.onRename).toHaveBeenCalledTimes(1);
    expect(given.onRename).toHaveBeenCalledWith('btc', 'BTC Spot');
    // 菜单里不再长出一个输入框：弹窗归页面所有。
    expect(view.query('[data-role="rename-input"]')).toBeNull();
    view.unmount();
  });

  test('改名：自动跟随标的的图把空名字交给弹窗', async () => {
    const auto = { ...chart('btc', 'BTC/USDT'), named: false };
    const given = props({ open: [auto] });
    const view = mount(<ChartsMenu {...given} />);
    await flush(() => { view.query('[data-role="rename"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    expect(given.onRename).toHaveBeenCalledWith('btc', '');
    view.unmount();
  });

  test('改名：不可编辑的当前布局不会把弹窗请求发出去', () => {
    const missing = props({ active: null });
    const view = mount(<ChartsMenu {...missing} />);
    view.query('[data-role="rename"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(missing.onRename).not.toHaveBeenCalled();
    view.unmount();

    const broken = { ...chart('btc', 'BTC Spot'), broken: 'bad-json' };
    const given = props({ open: [broken] });
    const second = mount(<ChartsMenu {...given} />);
    second.query('[data-role="rename"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(given.onRename).not.toHaveBeenCalled();
    second.unmount();
  });

  test('「我的全部布局 / 导入」只在宿主给了回调时出现', () => {
    const without = mount(<ChartsMenu {...props()} />);
    expect(without.query('[data-role="all"]')).toBeNull();
    expect(without.query('[data-role="import"]')).toBeNull();
    without.unmount();

    const given = props({ onAll: vi.fn(), onImport: vi.fn() });
    const view = mount(<ChartsMenu {...given} />);
    view.query('[data-role="all"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    view.query('[data-role="import"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(given.onAll).toHaveBeenCalledTimes(1);
    expect(given.onImport).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  test('搜索没有命中：给出空说明（不是一片空白）', () => {
    const view = mount(<ChartsMenu {...props()} />);
    const input = view.query('.dsh-invest-workspace-search-input') as HTMLInputElement;
    setInputValue(input, 'zzz');
    expect(view.query('.dsh-invest-workspace-empty')?.textContent).toBe(t('chartTabs.noMatch'));
    view.unmount();
  });

  test('没有当前图：所有行都不高亮，复制 / 改名都不可点', () => {
    const view = mount(<ChartsMenu {...props({ active: null })} />);
    const rows = view.queryAll('.dsh-invest-workspace-row');
    expect(rows.every((row) => row.getAttribute('data-active') === 'false')).toBe(true);
    expect((view.query('[data-role="rename"]') as HTMLButtonElement).disabled).toBe(true);
    expect((view.query('[data-role="duplicate"]') as HTMLButtonElement).disabled).toBe(true);
    view.unmount();
  });

  test('当前图读不出来：改名和复制都不可点', () => {
    const broken = { ...chart('btc', 'BTC Spot'), broken: 'bad-json' };
    const view = mount(<ChartsMenu {...props({ open: [broken] })} />);
    expect((view.query('[data-role="rename"]') as HTMLButtonElement).disabled).toBe(true);
    expect((view.query('[data-role="duplicate"]') as HTMLButtonElement).disabled).toBe(true);
    view.unmount();
  });

  test('Esc 关闭菜单', async () => {
    const given = props();
    mount(<ChartsMenu {...given} />);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(given.onClose).toHaveBeenCalledTimes(1);
  });

  test('行上按 Enter 也能切换（键盘可达）', () => {
    const given = props();
    const view = mount(<ChartsMenu {...given} />);
    view.queryAll('.dsh-invest-workspace-row')[1]?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(given.onSelect).toHaveBeenCalledWith('eth');
    view.unmount();
  });

  test('斜杠键聚焦搜索（提示上的 `/` 必须真能按）', () => {
    mount(<ChartsMenu {...props()} />);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: '/' }));
    expect(document.activeElement?.className).toContain('dsh-invest-workspace-search-input');
  });

  test('行里带头像，类别标记跟标的走', () => {
    const view = mount(<ChartsMenu {...props()} />);
    const avatars = view.queryAll('.dsh-invest-workspace-avatar');
    expect(avatars).toHaveLength(2);
    expect(avatars[0]?.textContent).toBe('C');
    expect(avatars[0]?.classList.contains('mark-crypto')).toBe(true);
    view.unmount();
  });

  test('卡片里不再有「关闭菜单」按钮（Esc / 点外部已经够了）', () => {
    const view = mount(<ChartsMenu {...props()} />);
    expect(view.query('.dsh-invest-workspace-close')).toBeNull();
    expect(view.query('.dsh-invest-workspace-footer')).toBeNull();
    view.unmount();
  });

  test('点外部关闭', async () => {
    const given = props();
    mount(<ChartsMenu {...given} />);
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(given.onClose).toHaveBeenCalledTimes(1);
  });
});
