// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 行情设置对话框：按分类列模块、开关、排序、恢复默认、Esc/遮罩关闭。
 *
 * @module dsh-invest-market/tests/client/components/settings-dialog
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { SettingsDialog } from '../../../src/client/components/settings-dialog.tsx';
import { createLocaleSource, DICT_EN } from '../../../src/client/i18n.ts';
import { MODULE_PREFS_KEY, syncFromStorage } from '../../../src/client/module-prefs.ts';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

/** 内存 storage：jsdom 这份没有 clear。 */
function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => { map.clear(); },
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => { map.delete(key); },
    setItem: (key, value) => { map.set(key, value); },
  };
}

const storage = memoryStorage();
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });

beforeEach(() => {
  storage.clear();
  syncFromStorage();
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  storage.clear();
  document.querySelectorAll('.dsh-invest-market-settings-backdrop').forEach((node) => { node.remove(); });
});

/** 挂对话框。 */
function mountDialog(options: {
  readonly open?: boolean;
  readonly pageKeys?: readonly string[];
  readonly onClose?: () => void;
} = {}): Mounted {
  return mount(createElement(SettingsDialog, {
    open: options.open ?? true,
    onClose: options.onClose ?? (() => undefined),
    pageKeys: options.pageKeys ?? ['global'],
    localeSource: createLocaleSource(),
  }));
}

/** 对话框在 body 里（portal），不在 mount 容器里。 */
function dialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-testid="market-settings-dialog"]');
}

describe('SettingsDialog', () => {
  it('按分类列出模块：标题、说明与三行', () => {
    mounted = mountDialog();
    const panel = dialog();
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain(DICT_EN['settings.title']);
    expect(panel?.textContent).toContain(DICT_EN['settings.hint']);
    expect(panel?.querySelectorAll('[data-settings-row]')).toHaveLength(5);
    expect(panel?.textContent).toContain(DICT_EN['section.globalIndices']);
    expect(panel?.textContent).toContain(DICT_EN['section.crossAsset']);
    expect(panel?.textContent).toContain(DICT_EN['section.indexFutures']);
  });

  it('开关一行：aria-pressed 翻转、名字划掉、写进存储', async () => {
    mounted = mountDialog();
    const toggle = dialog()?.querySelector<HTMLButtonElement>('[data-settings-toggle="global.futures"]')!;
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    await flush(() => { toggle.click(); });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(toggle.textContent).toBe(DICT_EN['settings.hidden']);
    expect(storage.getItem(MODULE_PREFS_KEY)).toContain('"id":"global.futures"');
    expect(dialog()?.querySelector('[data-settings-row="global.futures"] .is-off')).not.toBeNull();
  });

  it('上移一行：DOM 顺序变化', async () => {
    mounted = mountDialog();
    const up = dialog()?.querySelector<HTMLButtonElement>('[data-settings-row="global.news"] button[aria-label^="Move up"]')!;
    await flush(() => { up.click(); });
    const ids = [...(dialog()?.querySelectorAll('[data-settings-row]') ?? [])].map((node) => node.getAttribute('data-settings-row'));
    expect(ids).toEqual(['global.cross-asset', 'global.indices', 'global.futures', 'global.news', 'global.movers']);
  });

  it('恢复默认：清掉这一页的记录', async () => {
    mounted = mountDialog();
    const toggle = dialog()?.querySelector<HTMLButtonElement>('[data-settings-toggle="global.indices"]')!;
    await flush(() => { toggle.click(); });
    const reset = [...(dialog()?.querySelectorAll('button') ?? [])].find((node) => node.textContent === DICT_EN['settings.reset']) as HTMLButtonElement;
    await flush(() => { reset.click(); });
    expect(dialog()?.querySelector('[data-settings-toggle="global.indices"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('Esc 与点遮罩都关闭', async () => {
    const onClose = vi.fn();
    mounted = mountDialog({ onClose });
    await flush(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(onClose).toHaveBeenCalledTimes(1);
    const backdrop = document.querySelector<HTMLElement>('.dsh-invest-market-settings-backdrop')!;
    await flush(() => { backdrop.click(); });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('关闭时不渲染对话框；A 股三页一起列', async () => {
    mounted = mountDialog({ open: false });
    expect(dialog()).toBeNull();
    mounted.unmount();
    mounted = mountDialog({ pageKeys: ['a-share/market', 'a-share/sectors', 'a-share/stocks'] });
    expect(dialog()?.querySelectorAll('.dsh-invest-market-settings-group')).toHaveLength(3);
    expect(dialog()?.textContent).toContain(DICT_EN['aShare.segment.stocks']);
  });
});
