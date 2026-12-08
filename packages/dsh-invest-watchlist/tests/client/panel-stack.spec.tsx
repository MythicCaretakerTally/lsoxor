// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 面板页面栈:栈根永远在,pop 不会把面板退成空白。
 */

import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { usePanelStack } from '../../src/client/panel-stack.ts';
import { flush, mount } from './helpers/kit.ts';

function Harness() {
  const stack = usePanelStack('list');
  return createElement('div', null,
    createElement('span', { 'data-testid': 'top' }, stack.top),
    createElement('span', { 'data-testid': 'depth' }, String(stack.depth)),
    createElement('button', { 'data-testid': 'push', onClick: () => stack.push(`page-${stack.depth}`) }, 'push'),
    createElement('button', { 'data-testid': 'replace', onClick: () => stack.replace('replaced') }, 'replace'),
    createElement('button', { 'data-testid': 'pop', onClick: () => stack.pop() }, 'pop'),
    createElement('button', { 'data-testid': 'reset', onClick: () => stack.reset('root-2') }, 'reset'));
}

describe('usePanelStack', () => {
  it('push/replace/pop;栈根上 pop 是空操作', async () => {
    const view = mount(createElement(Harness));
    expect(view.query('[data-testid="top"]')?.textContent).toBe('list');
    expect(view.query('[data-testid="depth"]')?.textContent).toBe('1');

    await flush(() => { (view.query('[data-testid="pop"]') as HTMLElement).click(); });
    expect(view.query('[data-testid="depth"]')?.textContent).toBe('1');

    await flush(() => { (view.query('[data-testid="push"]') as HTMLElement).click(); });
    expect(view.query('[data-testid="top"]')?.textContent).toBe('page-1');
    expect(view.query('[data-testid="depth"]')?.textContent).toBe('2');

    await flush(() => { (view.query('[data-testid="replace"]') as HTMLElement).click(); });
    expect(view.query('[data-testid="top"]')?.textContent).toBe('replaced');
    expect(view.query('[data-testid="depth"]')?.textContent).toBe('2');

    await flush(() => { (view.query('[data-testid="pop"]') as HTMLElement).click(); });
    expect(view.query('[data-testid="top"]')?.textContent).toBe('list');
    expect(view.query('[data-testid="depth"]')?.textContent).toBe('1');

    await flush(() => { (view.query('[data-testid="reset"]') as HTMLElement).click(); });
    expect(view.query('[data-testid="top"]')?.textContent).toBe('root-2');
    expect(view.query('[data-testid="depth"]')?.textContent).toBe('1');
    view.unmount();
  });
});
