// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 懒加载壳的三种状态：加载中、失败可重试、成功渲染。
 *
 * 这里注入 loader，不碰 DSH 的 chunk 路由；产物形状由 scripts/verify.mjs 守。
 */

import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { createLazyMarketSurface, type MarketSurfaceChunk } from '../../src/client/lazy-market-surface.tsx';
import type { LocaleSource } from '../../src/client/i18n.ts';
import { flush, mount } from './helpers/kit.ts';

const localeSource: LocaleSource = {
  subscribe: () => () => undefined,
  getSnapshot: () => undefined,
  set: () => undefined,
};

const baseProps = { data: {} as never, localeSource };

describe('LazyMarketSurface', () => {
  it('先给加载状态，chunk 到了再渲染正文', async () => {
    let resolve!: (chunk: MarketSurfaceChunk) => void;
    const load = vi.fn(() => new Promise<MarketSurfaceChunk>((done) => { resolve = done; }));
    const Lazy = createLazyMarketSurface(load);
    const view = mount(createElement(Lazy, baseProps));

    expect(view.query('[data-state="loading"]')).not.toBeNull();
    expect(view.text()).toContain('Loading');

    resolve({ MarketSurface: () => createElement('div', { className: 'chunk-surface' }) });
    await flush();
    expect(view.query('.chunk-surface')).not.toBeNull();
    view.unmount();
  });

  it('加载失败给错误与重试，重试成功后渲染正文', async () => {
    let reject!: (error: Error) => void;
    let attempt = 0;
    const load = vi.fn(() => {
      attempt += 1;
      if (attempt === 1) return new Promise<MarketSurfaceChunk>((_done, fail) => { reject = fail; });
      return Promise.resolve({ MarketSurface: () => createElement('div', { className: 'chunk-surface' }) });
    });
    const Lazy = createLazyMarketSurface(load);
    const view = mount(createElement(Lazy, baseProps));

    reject(new Error('chunk down'));
    await flush();
    expect(view.query('[data-state="error"]')).not.toBeNull();
    expect(view.text()).toContain('Failed to load');
    const retry = view.query('.dsh-invest-market-chunk-retry') as HTMLButtonElement | null;
    expect(retry).not.toBeNull();

    await flush(() => { retry?.click(); });
    expect(view.query('.chunk-surface')).not.toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
    view.unmount();
  });
});
