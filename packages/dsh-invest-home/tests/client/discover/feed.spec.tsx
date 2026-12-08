// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 发现页 7×24 信息流:标题就是原文链接,没有原文地址时退回纯文本。
 *
 * @module tests/client/discover/feed
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import type { InvestDataApi } from 'dsh-invest/client/service';
import { DiscoverFeed } from '../../../src/client/discover/feed.tsx';
import { flush, mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
});

/** 订阅时立刻推一帧;其余方法用不到。 */
function dataOf(items: readonly unknown[]): InvestDataApi {
  return {
    subscribe: (_dataset: string, _params: unknown, onData: (frame: { readonly data: unknown }) => void) => {
      onData({ data: { items } });
      return () => undefined;
    },
  } as unknown as InvestDataApi;
}

describe('发现页信息流', () => {
  it('标题就是原文链接:新标签页打开,不再另挂「查看原文」', async () => {
    vi.useFakeTimers();
    mounted = mount(createElement(DiscoverFeed, {
      data: dataOf([{ id: 'n1', title: '快讯标题', time: '2026-11-20 09:30:00', url: 'https://example.com/n1' }]),
      active: true,
      locale: 'zh',
    }));
    await flush(() => { vi.advanceTimersByTime(300); });

    const title = mounted.query('.dsh-invest-home-feed-item-title a');
    expect(title?.getAttribute('href')).toBe('https://example.com/n1');
    expect(title?.getAttribute('target')).toBe('_blank');
    expect(title?.textContent).toBe('快讯标题');
  });

  it('整条快讯都可点:时间、标题与摘要同在一条可点的卡片里', async () => {
    vi.useFakeTimers();
    mounted = mount(createElement(DiscoverFeed, {
      data: dataOf([{
        id: 'n3',
        title: '整卡可点',
        time: '2026-11-20 09:32:00',
        summary: '摘要也在点击面积里',
        url: 'https://example.com/n3',
      }]),
      active: true,
    }));
    await flush(() => { vi.advanceTimersByTime(300); });

    const card = mounted.query('.dsh-invest-home-feed-item');
    // 点击面积由样式表铺满整张卡(styles.spec 钉住);这里是它依赖的结构。
    expect(card?.classList.contains('is-link')).toBe(true);
    expect(card?.querySelector('.dsh-invest-home-feed-item-title a')?.getAttribute('href'))
      .toBe('https://example.com/n3');
    expect(card?.querySelector('.dsh-invest-home-feed-time')?.textContent).toBe('09:32');
    expect(card?.querySelector('.dsh-invest-home-feed-summary')?.textContent).toBe('摘要也在点击面积里');
  });

  it('没有原文地址的行退回纯文本', async () => {
    vi.useFakeTimers();
    mounted = mount(createElement(DiscoverFeed, {
      data: dataOf([{ id: 'n2', title: '无链接快讯', time: '2026-11-20 09:31:00' }]),
      active: true,
    }));
    await flush(() => { vi.advanceTimersByTime(300); });

    expect(mounted.query('.dsh-invest-home-feed-item-title a')).toBeNull();
    expect(mounted.query('.dsh-invest-home-feed-item')?.classList.contains('is-link')).toBe(false);
    expect(mounted.query('.dsh-invest-home-feed-item-title')?.textContent).toBe('无链接快讯');
  });
});
