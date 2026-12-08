// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 资讯列表：导语式要闻与时间轴快讯是两种读法。
 *
 * @module dsh-invest-market/tests/client/modules/news
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { NewsList } from '../../../src/client/components/modules/news.tsx';
import { DICT_EN, interpolate } from '../../../src/client/i18n.ts';
import type { NewsPayload } from '../../../src/client/market-data.ts';
import { mount, type Mounted } from '../helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 英文文案：按字典 key 取并插值（与真实 Translate 同形）。 */
const translate = (key: string, params?: Record<string, string | number>): string =>
  interpolate((DICT_EN as Record<string, string>)[key] ?? key, params);

/** 挂一张资讯列表。 */
function mountNews(payload: NewsPayload, variant: 'lead' | 'wire'): Mounted {
  return mount(createElement(NewsList, {
    value: payload,
    t: translate,
    closed: false,
    variant,
  }));
}

describe('NewsList', () => {
  it('要闻：第一条带摘要，其余收成单行', () => {
    mounted = mountNews({
      items: [
        { id: '1', title: '头条一', time: '2026-11-18 19:00:00', summary: '头条摘要' },
        { id: '2', title: '头条二', time: '2026-11-18 18:59:00', summary: '第二条摘要' },
      ],
    }, 'lead');
    expect(mounted.queryAll('.dsh-invest-market-news-summary')).toHaveLength(1);
    expect(mounted.text()).toContain('头条摘要');
    expect(mounted.text()).not.toContain('第二条摘要');
    expect(mounted.queryAll('.dsh-invest-market-news-item.is-lead')).toHaveLength(1);
    // 时间只显示到分钟。
    expect(mounted.text()).toContain('19:00');
  });

  it('快讯：一条都不带摘要，是时间轴', () => {
    mounted = mountNews({
      items: [
        { id: '3', title: '快讯一', time: '2026-11-18 19:01:00', summary: '快讯摘要' },
        { id: '4', title: '快讯二', time: '2026-11-18 19:02:00', summary: '' },
      ],
    }, 'wire');
    expect(mounted.query('.dsh-invest-market-news.is-wire')).not.toBeNull();
    expect(mounted.queryAll('.dsh-invest-market-news-summary')).toHaveLength(0);
    expect(mounted.text()).toContain('快讯一');
    expect(mounted.text()).toContain('快讯二');
  });

  it('有 URL 的标题是外链，没有的只是文字', () => {
    mounted = mountNews({
      items: [
        { id: '5', title: '外链', time: '2026-11-18 19:00:00', summary: '', url: 'https://example.com/a' },
        { id: '6', title: '纯文本', time: '2026-11-18 18:00:00', summary: '' },
      ],
    }, 'lead');
    const link = mounted.query('a.dsh-invest-market-news-title') as HTMLAnchorElement | null;
    expect(link?.href).toBe('https://example.com/a');
    expect(link?.getAttribute('rel')).toBe('noreferrer noopener');
    expect(mounted.queryAll('.dsh-invest-market-news-title')).toHaveLength(2);
  });

  it('空载荷给空态，不是空白', () => {
    mounted = mountNews({ items: [] }, 'lead');
    expect(mounted.text()).toContain(DICT_EN['state.empty']);
    expect(mounted.text()).toContain(DICT_EN['state.emptyHint']);
    expect(mounted.query('.dsh-invest-market-news')).toBeNull();
  });

});
