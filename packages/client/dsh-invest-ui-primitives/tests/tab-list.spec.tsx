// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { TabList, type TabListItem } from '../src/tab-list.tsx';
import { flush, mount } from './helpers/render.tsx';

const ITEMS: readonly TabListItem[] = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta', data: { 'data-cat': 'b' } },
  { value: 'c', label: 'Gamma' },
  { value: 'd', label: 'Delta', disabled: true },
];

const props = {
  items: ITEMS,
  label: 'Sections',
  idOf: (value: string, index: number) => `tab-${value}-${index}`,
  panelIdOf: (value: string, index: number) => `panel-${value}-${index}`,
};

describe('TabList', () => {
  it('writes external panel ids and a single roving tab stop', async () => {
    const view = mount(<TabList {...props} value="b" onValueChange={() => {}} />);
    await flush(() => {});
    const list = view.query('[role="tablist"]');
    expect(list?.getAttribute('aria-label')).toBe('Sections');
    expect(list?.getAttribute('aria-orientation')).toBe('horizontal');
    const tabs = view.queryAll('[role="tab"]');
    expect(tabs).toHaveLength(4);
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta']);
    expect(tabs[1]?.id).toBe('tab-b-1');
    expect(tabs[1]?.getAttribute('aria-controls')).toBe('panel-b-1');
    expect(tabs.map((tab) => tab.getAttribute('tabindex'))).toEqual(['-1', '0', '-1', '-1']);
    expect(tabs[1]?.getAttribute('data-cat')).toBe('b');
    view.unmount();
  });

  it('selects on click and ignores a disabled tab', async () => {
    const onValueChange = vi.fn();
    const view = mount(<TabList {...props} value="a" onValueChange={onValueChange} />);
    await flush(() => {});
    const tabs = view.queryAll('[role="tab"]');
    await flush(() => { (tabs[2] as HTMLButtonElement).click(); });
    expect(onValueChange).toHaveBeenCalledWith('c');
    await flush(() => { (tabs[3] as HTMLButtonElement).click(); });
    expect(onValueChange).not.toHaveBeenCalledWith('d');
    view.unmount();
  });

  it('handles arrow/Home/End and skips disabled tabs', async () => {
    const onValueChange = vi.fn();
    const view = mount(<TabList {...props} value="a" onValueChange={onValueChange} />);
    await flush(() => {});
    const list = view.query('[role="tablist"]') as HTMLElement;
    const press = async (key: string): Promise<void> => {
      await flush(() => { list.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
    };
    await press('ArrowLeft');
    expect(onValueChange).toHaveBeenLastCalledWith('c');
    await press('End');
    expect(onValueChange).toHaveBeenLastCalledWith('c');
    await press('Home');
    expect(onValueChange).toHaveBeenLastCalledWith('a');
    await press('ArrowRight');
    expect(onValueChange).toHaveBeenLastCalledWith('b');
    view.unmount();
  });
});
