// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 布局/同步 popover。
 * @module tests/client/chart/layout-dialog
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { flush, mount } from '../helpers/kit.ts';
import { DICT_ZH, interpolate } from '../../../src/client/i18n.ts';
import { LayoutDialog } from '../../../src/client/components/layout-dialog.tsx';
import type { WorkspaceInfo } from '../../../src/client/chart/controller.ts';

const t = (key: string, params?: Record<string, string | number>): string =>
  interpolate(DICT_ZH[key as keyof typeof DICT_ZH] ?? key, params);

function info(overrides: Partial<WorkspaceInfo> = {}): WorkspaceInfo {
  return { id: '1', label: '1', rows: 1, cols: 1, cells: 1, sync: {}, ...overrides };
}

afterEach(() => { document.body.innerHTML = ''; });

describe('LayoutDialog', () => {
  it('画预设、点布局、切同步、Esc 关闭', async () => {
    const onSelect = vi.fn();
    const onSync = vi.fn();
    const onCustom = vi.fn();
    const onClose = vi.fn();
    const view = mount(createElement(LayoutDialog, {
      t, layout: info({ id: 'g2x2', sync: { symbol: true } }), onSelect, onCustom, onSync, onClose,
    }));
    const rows = document.querySelectorAll('.dsh-invest-layout-row');
    expect(rows).toHaveLength(10);
    expect(document.querySelectorAll('.dsh-invest-layout-preset').length).toBeGreaterThan(20);
    expect(document.querySelector('[data-layout="g2x2"]')?.getAttribute('data-active')).toBe('true');
    await flush(() => { (document.querySelector('[data-layout="2h"]') as HTMLButtonElement).click(); });
    expect(onSelect).toHaveBeenCalledWith('2h');
    const switches = document.querySelectorAll<HTMLButtonElement>('[role="switch"]');
    expect(switches).toHaveLength(4);
    expect(switches[0]!.getAttribute('aria-checked')).toBe('true');
    await flush(() => { switches[1]!.click(); });
    expect(onSync).toHaveBeenCalledWith('timeframe', true);
    const customCells = document.querySelectorAll<HTMLButtonElement>('.dsh-invest-layout-custom-cell');
    await flush(() => { customCells[0]!.click(); });
    expect(onCustom).not.toHaveBeenCalled();
    await flush(() => { customCells[1]!.click(); });
    expect(onCustom).not.toHaveBeenCalled();
    await flush(() => { document.querySelector<HTMLButtonElement>('.dsh-invest-layout-custom-button[data-primary="true"]')!.click(); });
    expect(onCustom).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
    await flush(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(onClose).toHaveBeenCalled();
    await flush(() => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(onClose).toHaveBeenCalledTimes(3);
    view.unmount();
  });

  it('手机底栏的布局入口不会先被外部点击关掉(留给 click 去 toggle)', async () => {
    const onClose = vi.fn();
    const view = mount(createElement(LayoutDialog, {
      t, layout: info(), onSelect: vi.fn(), onCustom: vi.fn(), onSync: vi.fn(), onClose,
    }));
    const bar = document.createElement('div');
    bar.className = 'vela-mobilebar';
    const layout = document.createElement('button');
    layout.setAttribute('aria-label', t('layout.title'));
    bar.appendChild(layout);
    const replay = document.createElement('button');
    replay.setAttribute('aria-label', 'Replay');
    bar.appendChild(replay);
    document.body.appendChild(bar);

    await flush(() => { layout.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(onClose).not.toHaveBeenCalled();
    await flush(() => { replay.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
    expect(onClose).toHaveBeenCalledTimes(1);
    view.unmount();
  });
});
