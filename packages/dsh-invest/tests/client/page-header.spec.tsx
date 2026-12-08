// free signals: https://194-242-56-10.sslip.io/m/gh
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { PageHeader } from '../../src/client/pages/page-header.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const t = (key: string) => (key === 'pageStack.back' ? '返回' : key);

describe('PageHeader', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => {
    act(() => { root.unmount(); });
    container.remove();
  });

  it('画标题与左上 back，点击 back 触发回调', () => {
    const back = vi.fn();
    act(() => { root.render(createElement(PageHeader, { title: '涨停聚焦', back, t })); });
    expect(container.textContent).toContain('涨停聚焦');
    const button = container.querySelector<HTMLButtonElement>('.dsh-invest-page-back');
    expect(button?.getAttribute('aria-label')).toBe('返回');
    // 返回键是图标按钮,不是「←」字形或文字。
    expect(button?.querySelector('svg')).not.toBeNull();
    act(() => { button?.click(); });
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('actions 可选，不传时不留空槽', () => {
    act(() => { root.render(createElement(PageHeader, { title: 'X', back: () => undefined, t })); });
    expect(container.querySelector('.dsh-invest-page-actions')).toBeNull();
  });
});
