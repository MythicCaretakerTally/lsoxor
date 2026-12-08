// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 动态流与热榜面板:数据态、搜索过滤、重试、加载更多。
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { makeFeedPanel } from '../../src/client/feed-panel.tsx';
import { makeHotPanel } from '../../src/client/hot-panel.tsx';
import { createLocaleSource, DICT_EN } from '../../src/client/i18n.ts';
import type { VibenApi, ApiResult } from '../../src/client/api.ts';
import type { VibenFeedPayload, VibenHotPayload } from '../../src/shared/wire.ts';
import type { InvestHomeTabProps } from 'dsh-invest-home/client/service';
import { flush, mount, settle, type Mounted } from './helpers/kit.ts';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** 一条动态。 */
function item(id: string, body: string, author = '兮尘'): VibenFeedPayload['items'][number] {
  return {
    id,
    body,
    author: { name: author, handle: 'xichen' },
    createdAt: new Date().toISOString(),
    likeCount: 3,
    commentCount: 2,
    repostCount: 1,
    topics: ['btc'],
    attachments: [{ title: '图表' }],
    href: `http://viben.test/moment/${id}`,
  };
}

/** 一页动态。 */
function feedPage(items: VibenFeedPayload['items'], options: { nextCursor?: string; hasMore?: boolean } = {}): ApiResult<VibenFeedPayload> {
  return {
    ok: true,
    value: {
      feed: 'latest',
      items,
      hasMore: options.hasMore ?? false,
      ...(options.nextCursor === undefined ? {} : { nextCursor: options.nextCursor }),
    },
  };
}

/** 一个 api 替身。 */
function fakeApi(overrides: Partial<VibenApi> = {}): VibenApi {
  const notFound = async (): Promise<never> => { throw new Error('unexpected call'); };
  return {
    feed: notFound as unknown as VibenApi['feed'],
    hot: notFound as unknown as VibenApi['hot'],
    preload: () => undefined,
    ...overrides,
  };
}

/** 挂载一个 tab 面板。 */
function render(component: ReturnType<typeof makeFeedPanel>, props: Partial<InvestHomeTabProps> = {}): Mounted {
  mounted = mount(createElement(component, {
    active: true,
    search: '',
    locale: 'en',
    ...props,
  }));
  return mounted;
}

describe('动态流面板', () => {
  it('先画加载态,再画条目', async () => {
    let release: ((value: ApiResult<VibenFeedPayload>) => void) | undefined;
    const api = fakeApi({
      feed: () => new Promise<ApiResult<VibenFeedPayload>>((resolve) => { release = resolve; }),
    });
    const view = render(makeFeedPanel({ api, kind: 'latest', localeSource: createLocaleSource() }));
    expect(view.text()).toContain(DICT_EN['feed.loading']);
    // 加载态保持行的几何(骨架),不是一行裸文本。
    expect(view.queryAll('.dsh-invest-viben-skeleton')).toHaveLength(3);
    await flush(() => { release?.(feedPage([item('m1', 'hello viben')])); });
    await settle();
    expect(view.text()).toContain('hello viben');
    expect(view.text()).toContain('@xichen');
    expect(view.text()).toContain('图表');
    expect(view.text()).toContain('#btc');
    expect(view.text()).toContain('3 likes · 2 comments');
  });

  it('空列表给空态与下一步', async () => {
    const api = fakeApi({ feed: async () => feedPage([]) });
    const view = render(makeFeedPanel({ api, kind: 'latest', localeSource: createLocaleSource() }));
    await settle();
    expect(view.text()).toContain(DICT_EN['feed.empty']);
    expect(view.text()).toContain(DICT_EN['feed.emptyHint']);
  });

  it('搜索词在已加载条目上过滤', async () => {
    const api = fakeApi({ feed: async () => feedPage([item('m1', 'alpha'), item('m2', 'beta')]) });
    const Panel = makeFeedPanel({ api, kind: 'latest', localeSource: createLocaleSource() });
    const view = render(Panel);
    await settle();
    view.rerender(createElement(Panel, { active: true, search: 'beta', locale: 'en' }));
    await flush();
    expect(view.text()).toContain('beta');
    expect(view.text()).not.toContain('alpha');
    view.rerender(createElement(Panel, { active: true, search: 'zzz', locale: 'en' }));
    await flush();
    expect(view.text()).toContain(DICT_EN['feed.searchEmpty']);
  });

  it('关注流未登录时给登录按钮,不给通用错误', async () => {
    const api = fakeApi({ feed: async () => ({ ok: false, code: 'login-required', status: 401 }) });
    const onSignIn = vi.fn();
    const view = render(makeFeedPanel({ api, kind: 'following', localeSource: createLocaleSource() }), { onSignIn });
    await settle();
    expect(view.text()).toContain(DICT_EN['feed.loginRequired']);
    expect(view.text()).not.toContain(DICT_EN['feed.error']);
    const signIn = [...view.queryAll('.dsh-invest-viben-button')]
      .find((node) => node.textContent?.includes(DICT_EN['auth.signIn']));
    expect(signIn).toBeDefined();
    await flush(() => { (signIn as HTMLElement).click(); });
    expect(onSignIn).toHaveBeenCalledTimes(1);
  });

  it('读取失败给可重试的错误,重试后恢复', async () => {
    let calls = 0;
    const api = fakeApi({
      feed: async () => {
        calls += 1;
        return calls === 1
          ? { ok: false, code: 'network', status: 0 }
          : feedPage([item('m1', 'recovered')]);
      },
    });
    const view = render(makeFeedPanel({ api, kind: 'latest', localeSource: createLocaleSource() }));
    await settle();
    expect(view.text()).toContain(DICT_EN['feed.error']);
    expect(view.text()).toContain(DICT_EN['error.network']);
    const retry = view.query('.dsh-invest-viben-button') as HTMLElement | null;
    expect(retry).not.toBeNull();
    await flush(() => { retry!.click(); });
    await settle();
    expect(view.text()).toContain('recovered');
    expect(calls).toBe(2);
  });

  it('加载更多带 cursor,结果按 id 去重追加', async () => {
    const cursors: Array<string | undefined> = [];
    const api = fakeApi({
      feed: async (_kind, options) => {
        cursors.push(options?.cursor);
        return options?.cursor === undefined
          ? feedPage([item('m1', 'first')], { nextCursor: 'c2', hasMore: true })
          : feedPage([item('m1', 'first'), item('m2', 'second')]);
      },
    });
    const view = render(makeFeedPanel({ api, kind: 'latest', localeSource: createLocaleSource() }));
    await settle();
    expect(view.text()).toContain('first');
    const more = [...view.queryAll('.dsh-invest-viben-button')].find((node) => node.textContent?.includes(DICT_EN['feed.more']));
    expect(more).toBeDefined();
    await flush(() => { (more as HTMLElement).click(); });
    await settle();
    expect(cursors).toEqual([undefined, 'c2']);
    expect(view.text()).toContain('second');
    expect(view.queryAll('.dsh-invest-viben-card')).toHaveLength(2);
  });

  it('非当前 tab 不取数;切回来才取', async () => {
    let calls = 0;
    const api = fakeApi({ feed: async () => { calls += 1; return feedPage([item('m1', 'x')]); } });
    const Panel = makeFeedPanel({ api, kind: 'latest', localeSource: createLocaleSource() });
    const view = render(Panel, { active: false });
    await settle();
    expect(calls).toBe(0);
    view.rerender(createElement(Panel, { active: true, search: '', locale: 'en' }));
    await settle();
    expect(calls).toBe(1);
  });
});

describe('热榜面板', () => {
  const payload: VibenHotPayload = {
    source: 'ranking',
    items: [
      { rank: 1, title: '冠军页', subtitle: '一句话', href: 'http://viben.test/u/p' },
      { rank: 2, title: '亚军页', href: 'http://viben.test/u/q' },
    ],
  };

  it('排名快照直接展示', async () => {
    const api = fakeApi({ hot: async () => ({ ok: true, value: payload }) });
    const view = render(makeHotPanel({ api, localeSource: createLocaleSource() }));
    await settle();
    expect(view.text()).toContain('冠军页');
    expect(view.text()).toContain('2');
    expect(view.text()).not.toContain(DICT_EN['hot.source.hotSearch']);
  });

  it('热门搜索退路会标明来源', async () => {
    const api = fakeApi({
      hot: async () => ({ ok: true, value: { source: 'hot-search', items: payload.items } }),
    });
    const view = render(makeHotPanel({ api, localeSource: createLocaleSource() }));
    await settle();
    expect(view.text()).toContain(DICT_EN['hot.source.hotSearch']);
  });

  it('空态与失败态都有文案', async () => {
    let view = render(makeHotPanel({
      api: fakeApi({ hot: async () => ({ ok: true, value: { source: 'hot-search', items: [] } }) }),
      localeSource: createLocaleSource(),
    }));
    await settle();
    expect(view.text()).toContain(DICT_EN['hot.empty']);

    view.unmount();
    mounted = undefined;
    view = render(makeHotPanel({
      api: fakeApi({ hot: async () => ({ ok: false, code: 'network', status: 0 }) }),
      localeSource: createLocaleSource(),
    }));
    await settle();
    expect(view.text()).toContain(DICT_EN['hot.error']);
    expect(view.text()).toContain(DICT_EN['error.network']);
  });
});

describe('预热', () => {
  /** 一个只会被攒住、不会自己跑的空闲调度。 */
  function deferredIdle(): { idle: (fn: () => void) => () => void; run(): void; pending(): boolean } {
    let queued: (() => void) | undefined;
    return {
      idle(fn) {
        queued = fn;
        return () => { queued = undefined; };
      },
      run() { queued?.(); },
      pending: () => queued !== undefined,
    };
  }

  it('warm 只把取数排进空闲,不立即请求;跑一次后正好一次', async () => {
    const feed = vi.fn(async () => feedPage([]));
    const scheduler = deferredIdle();
    const Panel = makeFeedPanel({
      api: fakeApi({ feed }),
      kind: 'latest',
      localeSource: createLocaleSource(),
      idle: scheduler.idle,
    });
    const view = mount(createElement(Panel, { active: false, warm: true, search: '', locale: 'en' }));
    await settle();
    expect(scheduler.pending()).toBe(true);
    expect(feed).not.toHaveBeenCalled();
    await flush(() => { scheduler.run(); });
    await settle();
    expect(feed).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('没有 warm 就不排队', async () => {
    const feed = vi.fn(async () => feedPage([]));
    const scheduler = deferredIdle();
    const Panel = makeFeedPanel({
      api: fakeApi({ feed }),
      kind: 'latest',
      localeSource: createLocaleSource(),
      idle: scheduler.idle,
    });
    const view = mount(createElement(Panel, { active: false, search: '', locale: 'en' }));
    await settle();
    expect(scheduler.pending()).toBe(false);
    expect(feed).not.toHaveBeenCalled();
    view.unmount();
  });

  it('排了队就被卸载:取消掉,不发请求', async () => {
    const feed = vi.fn(async () => feedPage([]));
    const scheduler = deferredIdle();
    const Panel = makeFeedPanel({
      api: fakeApi({ feed }),
      kind: 'latest',
      localeSource: createLocaleSource(),
      idle: scheduler.idle,
    });
    const view = mount(createElement(Panel, { active: false, warm: true, search: '', locale: 'en' }));
    await settle();
    expect(scheduler.pending()).toBe(true);
    view.unmount();
    await settle();
    expect(feed).not.toHaveBeenCalled();
  });

  it('排了队之后变成当前页:前台先取,预取不再重复', async () => {
    const feed = vi.fn(async () => feedPage([]));
    const scheduler = deferredIdle();
    const Panel = makeFeedPanel({
      api: fakeApi({ feed }),
      kind: 'latest',
      localeSource: createLocaleSource(),
      idle: scheduler.idle,
    });
    const view = mount(createElement(Panel, { active: false, warm: true, search: '', locale: 'en' }));
    await settle();
    view.rerender(createElement(Panel, { active: true, search: '', locale: 'en' }));
    await settle();
    expect(feed).toHaveBeenCalledTimes(1);
    await flush(() => { scheduler.run(); });
    await settle();
    expect(feed).toHaveBeenCalledTimes(1);
    view.unmount();
  });
});
