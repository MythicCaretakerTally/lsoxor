// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 主题变化信号:宿主在 html/body 上改属性或 class 时要收到一次通知。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { observeThemeChange } from '../../src/client/theme-observer.ts';

/** 等 MutationObserver 的微任务送达。 */
async function tick(): Promise<void> {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('observeThemeChange', () => {
  afterEach(() => {
    document.body.removeAttribute('data-ds-dark-theme');
    document.documentElement.classList.remove('dark');
  });

  it('body 的深色属性变化时通知', async () => {
    const onChange = vi.fn();
    const dispose = observeThemeChange(onChange);
    document.body.setAttribute('data-ds-dark-theme', '');
    await tick();
    expect(onChange).toHaveBeenCalled();
    dispose();
  });

  it('html 上的 class 变化也通知', async () => {
    const onChange = vi.fn();
    const dispose = observeThemeChange(onChange);
    document.documentElement.classList.add('dark');
    await tick();
    expect(onChange).toHaveBeenCalled();
    dispose();
  });

  it('内联 CSS 变量变化(style 属性)也通知', async () => {
    const onChange = vi.fn();
    const dispose = observeThemeChange(onChange);
    document.documentElement.style.setProperty('--dsw-alias-bg-base', '#fff');
    await tick();
    expect(onChange).toHaveBeenCalled();
    document.documentElement.style.removeProperty('--dsw-alias-bg-base');
    dispose();
  });

  it('退订之后不再通知', async () => {
    const onChange = vi.fn();
    const dispose = observeThemeChange(onChange);
    dispose();
    document.body.setAttribute('data-ds-dark-theme', '');
    await tick();
    expect(onChange).not.toHaveBeenCalled();
  });
});
