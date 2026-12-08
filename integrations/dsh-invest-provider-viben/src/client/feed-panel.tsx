// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 动态流面板:关注 / 发现 / 推荐共用一个组件,差别只有 `kind`。
 *
 * 数据态:加载中 → 有内容(或空态) → 失败(带重试);关注流未登录时**不**报
 * 通用错误,而是说「登录后查看关注」并指回首页头像 —— 那是用户能做的下一步。
 *
 * 只在 `active` 时首次取数(首页把非当前 tab 也挂载着,所以这一条很重要);切换
 * 回来不重取,除非用户点了重试。搜索词由首页传进来,在已加载的条目上过滤。
 *
 * @module dsh-invest-provider-viben/client/feed-panel
 */

import {
  createElement,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactElement,
} from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import type { InvestHomeTabProps } from 'dsh-invest-home/client/service';
import type { VibenFeedItem, VibenFeedKind } from '../shared/wire.ts';
import type { VibenApi } from './api.ts';
import { errorText } from './errors.ts';
import { boundTranslate, type LocaleSource } from './i18n.ts';
import { onIdle } from './idle.ts';
import { useLocaleFace } from './hooks.ts';
import { timeAgo } from './time.ts';

/** 面板依赖。 */
export interface FeedPanelDeps {
  readonly api: VibenApi;
  readonly kind: VibenFeedKind;
  readonly localeSource: LocaleSource;
  /** 空闲调度（测试可注入同步实现）。只在 `warm` 且还没取过数时用。 */
  readonly idle?: (fn: () => void) => () => void;
}

/** 面板状态。 */
interface FeedState {
  readonly status: 'idle' | 'loading' | 'ready' | 'error' | 'login';
  readonly items: readonly VibenFeedItem[];
  readonly cursor?: string;
  readonly hasMore?: boolean;
  readonly error?: string;
}

/** 是否命中搜索词。 */
function matches(item: VibenFeedItem, query: string): boolean {
  if (query === '') return true;
  return item.body.toLowerCase().includes(query)
    || item.author.name.toLowerCase().includes(query)
    || (item.author.handle ?? '').toLowerCase().includes(query)
    || item.topics.some((topic) => topic.toLowerCase().includes(query));
}

/**
 * 造一个动态流面板。
 * @param deps - 客户端、流种类与语言面。
 * @returns tab 组件。
 */
export function makeFeedPanel(deps: FeedPanelDeps): ComponentType<InvestHomeTabProps> {
  return function FeedPanel(props: InvestHomeTabProps): ReactElement {
    const face = useLocaleFace(deps.localeSource);
    const t = boundTranslate(face);
    const [state, setState] = useState<FeedState>({ status: 'idle', items: [] });
    const [more, setMore] = useState(false);
    const [moreError, setMoreError] = useState<string | undefined>(undefined);
    const loaded = useRef(false);

    const textOf = useCallback(
      (code: string): string => errorText(boundTranslate(deps.localeSource.getSnapshot()), code),
      [],
    );

    const load = useCallback(async (): Promise<void> => {
      setState((current) => ({ status: 'loading', items: current.items, ...(current.cursor === undefined ? {} : { cursor: current.cursor }) }));
      try {
        const result = await deps.api.feed(deps.kind);
        if (!result.ok) {
          if (result.code === 'login-required') {
            setState({ status: 'login', items: [] });
            return;
          }
          setState({ status: 'error', items: [], error: textOf(result.code) });
          return;
        }
        setState({
          status: 'ready',
          items: result.value.items,
          ...(result.value.nextCursor === undefined ? {} : { cursor: result.value.nextCursor }),
          hasMore: result.value.hasMore,
        });
      } catch (reason) {
        // 兜底:api 不该抛,但一次意外不能把面板永远留在「正在读取」。
        setState({
          status: 'error',
          items: [],
          error: reason instanceof Error ? reason.message : String(reason),
        });
      }
    }, [deps.api, deps.kind, textOf]);

    useEffect(() => {
      if (!props.active) return;
      if (loaded.current) return;
      loaded.current = true;
      void load();
    }, [load, props.active]);

    /*
     * 相邻页的预热：`warm` 且还没取过数时，让出去空闲再取。独立的 effect，不合并进
     * 上面那条 —— 首屏取数的语义不该被预热改写。
     */
    useEffect(() => {
      if (props.active === true || props.warm !== true || loaded.current) return undefined;
      return (deps.idle ?? onIdle)(() => {
        if (loaded.current) return;
        loaded.current = true;
        void load();
      });
    }, [deps.idle, load, props.active, props.warm]);

    const loadMore = useCallback((): void => {
      if (state.status !== 'ready' || state.hasMore !== true || state.cursor === undefined || more) return;
      const cursor = state.cursor;
      setMore(true);
      setMoreError(undefined);
      void deps.api.feed(deps.kind, { cursor }).then((result) => {
        setMore(false);
        if (!result.ok) {
          setMoreError(textOf(result.code));
          return;
        }
        setState((current) => {
          const seen = new Set(current.items.map((item) => item.id));
          const appended = result.value.items.filter((item) => !seen.has(item.id));
          return {
            status: 'ready',
            items: [...current.items, ...appended],
            ...(result.value.nextCursor === undefined ? {} : { cursor: result.value.nextCursor }),
            hasMore: result.value.hasMore,
          };
        });
      }).catch((reason: unknown) => {
        setMore(false);
        setMoreError(reason instanceof Error ? reason.message : String(reason));
      });
    }, [deps.api, deps.kind, more, state, textOf]);

    const retry = useCallback((): void => {
      loaded.current = true;
      void load();
    }, [load]);

    const query = props.search.trim().toLowerCase();
    const visible = query === '' ? state.items : state.items.filter((item) => matches(item, query));

    if (state.status === 'loading' && state.items.length === 0) {
      /*
       * 加载态用**同尺寸骨架卡**保持行的几何:换成一行「正在读取」会让页面在
       * 数据到达时整体跳一次,而列表页最该稳定的是行的位置。
       */
      return createElement('div', { className: 'dsh-invest-viben-feed' },
        createElement('div', {
          className: 'dsh-invest-viben-skeleton-list',
          role: 'status',
          'aria-label': t('feed.loading'),
        },
        createElement('span', { className: 'dsh-invest-viben-sr' }, t('feed.loading')),
        [0, 1, 2].map((key) => createElement('div', {
          key,
          className: 'dsh-invest-viben-card dsh-invest-viben-skeleton',
          'aria-hidden': true,
        },
        createElement('div', { className: 'dsh-invest-viben-skeleton-head' },
          createElement('span', { className: 'dsh-invest-viben-skeleton-avatar' }),
          createElement('span', { className: 'dsh-invest-viben-skeleton-line is-name' })),
        createElement('div', { className: 'dsh-invest-viben-skeleton-line is-body' }),
        createElement('div', { className: 'dsh-invest-viben-skeleton-line is-body is-short' })))));
    }

    if (state.status === 'login') {
      return createElement('div', { className: 'dsh-invest-viben-feed' },
        createElement('div', { className: 'dsh-invest-viben-state is-empty' },
          createElement('div', { className: 'dsh-invest-viben-state-title' }, t('feed.loginRequired')),
          // 登录是这一屏唯一能做的事:给按钮,不要让人去猜「头像=登录」。
          props.onSignIn === undefined
            ? null
            : createElement('button', {
              type: 'button',
              className: 'dsh-invest-viben-button is-primary',
              onClick: props.onSignIn,
            }, t('auth.signIn'))));
    }

    if (state.status === 'error' && state.items.length === 0) {
      return createElement('div', { className: 'dsh-invest-viben-feed' },
        createElement('div', { className: 'dsh-invest-viben-error' },
          createElement('div', null, t('feed.error')),
          createElement('div', { className: 'dsh-invest-viben-hint' }, state.error ?? ''),
          createElement('button', {
            type: 'button',
            className: 'dsh-invest-viben-button',
            onClick: retry,
          }, createElement(RefreshCw, { size: 14, 'aria-hidden': true }), t('feed.retry'))));
    }

    if (state.items.length === 0) {
      return createElement('div', { className: 'dsh-invest-viben-feed' },
        createElement('div', { className: 'dsh-invest-viben-state is-empty' },
          createElement('div', { className: 'dsh-invest-viben-state-title' }, t('feed.empty')),
          createElement('div', { className: 'dsh-invest-viben-state-hint' }, t('feed.emptyHint'))));
    }

    if (visible.length === 0) {
      return createElement('div', { className: 'dsh-invest-viben-feed' },
        createElement('div', { className: 'dsh-invest-viben-state is-empty' },
          createElement('div', { className: 'dsh-invest-viben-state-title' }, t('feed.searchEmpty')),
          createElement('div', { className: 'dsh-invest-viben-state-hint' }, t('feed.searchEmptyHint'))));
    }

    return createElement('div', { className: 'dsh-invest-viben-feed' },
      createElement('ul', { className: 'dsh-invest-viben-list' }, visible.map((item) => createElement('li', {
        key: item.id,
        className: 'dsh-invest-viben-card',
      },
      createElement('div', { className: 'dsh-invest-viben-head' },
        createElement('span', { className: 'dsh-invest-viben-avatar', 'aria-hidden': true },
          item.author.avatarUrl === undefined
            ? item.author.name.slice(0, 1).toUpperCase()
            : createElement('img', { src: item.author.avatarUrl, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' })),
        createElement('span', { className: 'dsh-invest-viben-author' },
          createElement('span', { className: 'dsh-invest-viben-author-name' }, item.author.name),
          item.author.handle === undefined
            ? null
            : createElement('span', { className: 'dsh-invest-viben-author-handle' }, `@${item.author.handle}`)),
        createElement('span', { className: 'dsh-invest-viben-time' }, timeAgo(item.createdAt, props.locale))),
      item.body === '' ? null : createElement('p', { className: 'dsh-invest-viben-body' }, item.body),
      ...item.attachments.map((attachment, index) => createElement('div', {
        key: `${item.id}-attachment-${index}`,
        className: 'dsh-invest-viben-attachment',
      }, attachment.title)),
      item.topics.length === 0
        ? null
        : createElement('div', { className: 'dsh-invest-viben-topics' },
          item.topics.map((topic) => createElement('span', { key: topic, className: 'dsh-invest-viben-topic' }, `#${topic}`))),
      createElement('div', { className: 'dsh-invest-viben-stats' },
        createElement('span', null, t('feed.stats', { likes: item.likeCount, comments: item.commentCount })),
        createElement('a', {
          className: 'dsh-invest-viben-link',
          href: item.href,
          target: '_blank',
          rel: 'noreferrer noopener',
        }, t('feed.open'), createElement(ExternalLink, { size: 12, 'aria-hidden': true })))))),
      moreError === undefined ? null : createElement('div', { className: 'dsh-invest-viben-hint' }, moreError),
      state.hasMore === true
        ? createElement('button', {
          type: 'button',
          className: 'dsh-invest-viben-button',
          disabled: more,
          onClick: loadMore,
        }, more ? t('feed.loadingMore') : t('feed.more'))
        : null);
  };
}
