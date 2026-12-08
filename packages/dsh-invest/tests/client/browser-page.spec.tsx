// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 应用内浏览器页（页面栈的 `browser` 页）。
 *
 * 钉的是「别离开工作台也能看原文」这一页真正要保证的东西：探测判死时给替代面板
 * 而不是一帧空白、沙箱不给 allow-same-origin、刷新靠重挂、地址被策略拒绝时说清楚。
 * @module tests/client/browser-page
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import {
  BROWSER_PAGE_SANDBOX,
  type BrowserProbeResult,
} from '../../src/shared/browser.ts';
import { createBrowserPage, browserPageTitle } from '../../src/client/pages/browser-page.tsx';
import { installExternalLinkTargets } from '../../src/client/external-link.ts';
import type { BrowserProbeApi } from '../../src/client/browser-probe.ts';
import { flush, mount, type Mounted } from './helpers/kit.ts';

const t = (key: string, params?: Record<string, string | number>): string => {
  if (key === 'browserPage.title') return '外部链接';
  if (key === 'browserPage.embedBlocked') return `${params?.['host'] ?? ''} 不允许内嵌`;
  return key;
};

/** 一次探测结果固定的客户端。 */
function fakeProbe(result: BrowserProbeResult | (() => Promise<BrowserProbeResult>)): BrowserProbeApi {
  return {
    probe: vi.fn(async () => (typeof result === 'function' ? result() : result)),
  };
}

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  installExternalLinkTargets(undefined);
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

/** 挂一页浏览器页。 */
function render(
  params: { url: string; title?: string },
  probe: BrowserProbeApi = fakeProbe({ reachable: true, status: 200 }),
  back = vi.fn(),
): Mounted {
  const Page = createBrowserPage({ probe });
  mounted = mount(createElement(Page, { params, back, t }));
  return mounted;
}

/** 等探测的微任务落地。 */
async function settle(): Promise<void> {
  await flush(async () => { await Promise.resolve(); await Promise.resolve(); });
}

describe('browserPageTitle', () => {
  it('链接文字优先，其次是 host，最后是兜底文案', () => {
    expect(browserPageTitle({ url: 'https://example.com/a', title: ' 一条新闻 ' }, t)).toBe('一条新闻');
    expect(browserPageTitle({ url: 'https://example.com/a' }, t)).toBe('example.com');
    expect(browserPageTitle({ url: 'not a url', title: '  ' }, t)).toBe('外部链接');
  });
});

describe('浏览器页', () => {
  it('可内嵌时画标题、地址与 iframe，iframe 的沙箱不给 allow-same-origin', async () => {
    const probe = fakeProbe({ reachable: true, status: 200 });
    const view = render({ url: 'https://example.com/news/1', title: '一条新闻' }, probe);
    await settle();
    expect(view.query('.dsh-invest-page-title')?.textContent).toBe('一条新闻');
    expect(view.query('.dsh-invest-browser-page-address')?.textContent).toBe('example.com');
    const frame = view.query('iframe');
    expect(frame?.getAttribute('src')).toBe('https://example.com/news/1');
    expect(frame?.getAttribute('sandbox')).toBe(BROWSER_PAGE_SANDBOX);
    expect(frame?.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(frame?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(frame?.getAttribute('title')).toBe('一条新闻');
    expect(probe.probe).toHaveBeenCalledTimes(1);
    expect(probe.probe).toHaveBeenCalledWith('https://example.com/news/1', expect.anything());
  });

  it('站点声明不允许内嵌：给替代面板，而不是空白的 iframe', async () => {
    const probe = fakeProbe({ reachable: true, status: 200, xFrameOptions: 'DENY' });
    const view = render({ url: 'https://example.com/a', title: 'X' }, probe);
    await settle();
    const panel = view.query('[data-testid="browser-page-blocked"]');
    expect(panel?.textContent).toContain('example.com 不允许内嵌');
    expect(view.query('iframe')).toBeNull();
    // 两条出路：在浏览器打开 / 仍然加载。
    expect(view.text()).toContain('browserPage.openExternal');
    expect(view.text()).toContain('browserPage.loadAnyway');
  });

  it('「仍然加载」把 iframe 放回来（有些站点的策略只是保守）', async () => {
    const view = render({ url: 'https://example.com/a' }, fakeProbe({ reachable: true, frameAncestors: ["'none'"] }));
    await settle();
    expect(view.query('iframe')).toBeNull();
    const again = [...view.queryAll('button')].find((one) => one.textContent === 'browserPage.loadAnyway') as
      HTMLButtonElement | undefined;
    await flush(() => { again?.click(); });
    expect(view.query('iframe')?.getAttribute('src')).toBe('https://example.com/a');
  });

  it('探不到（不可达/超时/老 host）时照旧内嵌，不编一个错误面板', async () => {
    const view = render({ url: 'https://example.com/a' }, fakeProbe({ reachable: false }));
    await settle();
    expect(view.query('iframe')).not.toBeNull();
    expect(view.query('[data-testid="browser-page-blocked"]')).toBeNull();
  });

  it('刷新换 key 重挂 iframe（跨域文档没有别的刷新办法），不重探', async () => {
    const probe = fakeProbe({ reachable: true });
    const view = render({ url: 'https://example.com/a' }, probe, vi.fn());
    await settle();
    const before = view.query('iframe');
    const reload = [...view.queryAll('button')]
      .find((one) => one.getAttribute('aria-label') === 'browserPage.reload') as HTMLButtonElement | undefined;
    await flush(() => { reload?.click(); });
    const after = view.query('iframe');
    expect(after).not.toBe(before);
    expect(after?.getAttribute('src')).toBe('https://example.com/a');
    expect(probe.probe).toHaveBeenCalledTimes(1);
  });

  it('back 交给页面栈', async () => {
    const back = vi.fn();
    const view = render({ url: 'https://example.com/x' }, fakeProbe({ reachable: true }), back);
    await settle();
    (view.query('.dsh-invest-page-back') as HTMLButtonElement | null)?.click();
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('「在浏览器打开」无视偏好直接开系统浏览器（不会递归压第二页）', async () => {
    const inApp = vi.fn(() => true);
    installExternalLinkTargets({ inApp });
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const view = render({ url: 'https://example.com/x', title: 'X' }, fakeProbe({ reachable: false }));
    await settle();
    const button = [...view.queryAll('button')]
      .find((one) => one.textContent === 'browserPage.openExternal') as HTMLButtonElement | undefined;
    expect(button).toBeDefined();
    await flush(() => { button?.click(); });
    expect(open).toHaveBeenCalledWith('https://example.com/x', '_blank', 'noopener,noreferrer');
    expect(inApp).not.toHaveBeenCalled();
  });

  it('本机地址不进 iframe：说「不能在应用内打开」，但给在浏览器打开的出路', async () => {
    const probe = fakeProbe({ reachable: true });
    const view = render({ url: 'http://127.0.0.1:3000/dev' }, probe);
    await settle();
    expect(view.query('[data-testid="browser-page-unavailable"]')).not.toBeNull();
    expect(view.query('iframe')).toBeNull();
    expect(probe.probe).not.toHaveBeenCalled();
    expect(view.text()).toContain('browserPage.openExternal');
  });

  it('带用户名/密码的地址连「在浏览器打开」都不给（不进地址栏与日志）', async () => {
    const view = render({ url: 'https://user:pass@example.com/a' });
    await settle();
    expect(view.query('[data-testid="browser-page-unavailable"]')).not.toBeNull();
    expect(view.text()).not.toContain('browserPage.openExternal');
  });
});
