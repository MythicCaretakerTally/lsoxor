// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 发现页末尾的 7×24 信息流。
 *
 * 数据来自宿主的 `eastmoney:flash` dataset(同一份推送面,不新开 HTTP):首屏取
 * 20 条,哨兵进入一屏预取范围就加 20 条,直到 dataset 上限 100 条。预取与自动
 * 加载是同一件事 —— 页面短到哨兵一直在视野里时,会连续补到填满一屏。
 *
 * @module dsh-invest-home/client/discover/feed
 */

import { createElement, useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import type { InvestDataApi } from 'dsh-invest/client/service';
import { DICT_EN } from '../i18nEn.ts';
import { DICT_ZH, type DictKey } from '../i18nZh.ts';

/** 快讯 dataset 的 id;provider 没装时这里会以 no-provider 失败,而不是空白。 */
export const FEED_DATASET = 'eastmoney:flash';

/** 每页条数;与 `eastmoney:flash` 的默认 limit 一致。 */
export const FEED_PAGE_SIZE = 20;

/** 最多加载多少条;超过就没有更多可读的了。 */
export const FEED_MAX = 100;

/** 一条快讯。 */
interface FeedItem {
  readonly id: string;
  readonly title: string;
  readonly time: string;
  readonly summary?: string;
  readonly url?: string;
}

/** 订阅一页;`limit` 增长会换一条更长的订阅,旧句柄由 effect 清理。 */
function itemsOf(value: unknown): FeedItem[] {
  if (typeof value !== 'object' || value === null) return [];
  const items = (value as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  const out: FeedItem[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    const id = typeof record['id'] === 'string' ? record['id'] : '';
    const title = typeof record['title'] === 'string' ? record['title'].trim() : '';
    const time = typeof record['time'] === 'string' ? record['time'] : '';
    if (id === '' || title === '') continue;
    const summary = typeof record['summary'] === 'string' && record['summary'].trim() !== ''
      ? record['summary'].trim()
      : undefined;
    const url = typeof record['url'] === 'string' && /^https?:\/\//.test(record['url'])
      ? record['url']
      : undefined;
    out.push({ id, title, time, ...(summary === undefined ? {} : { summary }), ...(url === undefined ? {} : { url }) });
  }
  return out;
}

/** 时间戳 → `HH:MM`;只认 `YYYY-MM-DD HH:MM` 前缀,其它原样返回。 */
function clockOf(time: string): string {
  const match = /^\d{4}-\d{2}-\d{2} (\d{2}:\d{2})/.exec(time);
  return match?.[1] ?? time;
}

function dictOf(locale: string | undefined): Readonly<Record<DictKey, string>> {
  return locale === 'en' ? DICT_EN : DICT_ZH;
}

/** 信息流组件 props。 */
export interface DiscoverFeedProps {
  readonly data: InvestDataApi;
  readonly active: boolean;
  readonly locale?: string;
}

/**
 * 7×24 信息流。
 * @param props - 数据面、是否活跃与语言。
 * @returns 信息流区块。
 */
export function DiscoverFeed(props: DiscoverFeedProps): ReactElement {
  const t = (key: DictKey): string => dictOf(props.locale)[key];
  const [limit, setLimit] = useState(FEED_PAGE_SIZE);
  const [attempt, setAttempt] = useState(0);
  const [items, setItems] = useState<readonly FeedItem[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const sentinel = useRef<HTMLDivElement | null>(null);
  const done = items.length >= FEED_MAX || (status === 'ready' && items.length < limit);

  const retry = useCallback(() => {
    setStatus('loading');
    setError('');
    setItems([]);
    setLimit(FEED_PAGE_SIZE);
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!props.active) return undefined;
    let off: (() => void) | undefined;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watchdog = setTimeout(() => {
      if (cancelled || items.length > 0) return;
      setStatus('error');
      setError(t('feed.error'));
    }, 10_000);
    timer = setTimeout(() => {
      try {
        off = props.data.subscribe(
          FEED_DATASET,
          { limit },
          (frame: { readonly data: unknown }) => {
            if (cancelled) return;
            const next = itemsOf(frame.data);
            clearTimeout(watchdog);
            setItems(next);
            setStatus(next.length === 0 ? 'ready' : 'ready');
            setLoadingMore(false);
          },
          (failure: unknown) => {
            if (cancelled) return;
            clearTimeout(watchdog);
            setLoadingMore(false);
            setStatus('error');
            setError(failure instanceof Error ? failure.message : t('feed.error'));
          },
          (state: 'live' | 'retrying' | 'down') => {
            if (state === 'down' && items.length === 0) {
              clearTimeout(watchdog);
              setStatus('error');
              setError(t('feed.error'));
            }
          },
        );
      } catch (failure) {
        clearTimeout(watchdog);
        setStatus('error');
        setError(failure instanceof Error ? failure.message : t('feed.error'));
      }
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(watchdog);
      if (timer !== undefined) clearTimeout(timer);
      off?.();
    };
  }, [props.active, props.data, limit, attempt]);

  // 哨兵进入预取范围就加一页;短页面会连续补页直到填满或到上限。
  useEffect(() => {
    if (!props.active || status !== 'ready' || done || loadingMore) return undefined;
    const node = sentinel.current;
    if (node === null) return undefined;
    const load = (): void => {
      setLoadingMore(true);
      setLimit((value) => Math.min(FEED_MAX, value + FEED_PAGE_SIZE));
    };
    const check = (): void => {
      const rect = node.getBoundingClientRect();
      if (rect.top <= window.innerHeight + 600) load();
    };
    const observer = typeof IntersectionObserver === 'undefined'
      ? undefined
      : new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) load();
      }, { rootMargin: '600px 0px', threshold: 0 });
    observer?.observe(node);
    check();
    return () => { observer?.disconnect(); };
  }, [props.active, status, done, loadingMore, items.length]);

  return createElement('section', {
    className: 'dsh-invest-home-feed',
    'aria-label': t('feed.title'),
    'data-feed-status': status,
  },
  createElement('div', { className: 'dsh-invest-home-feed-head' },
    createElement('span', { className: 'dsh-invest-home-feed-title' }, t('feed.title')),
    createElement('span', { className: 'dsh-invest-home-feed-subtitle' }, t('feed.wire'))),
  status === 'loading' && items.length === 0
    ? createElement('div', { className: 'dsh-invest-home-feed-state', role: 'status' }, t('feed.loading'))
    : null,
  status === 'error' && items.length === 0
    ? createElement('div', { className: 'dsh-invest-home-feed-state', role: 'alert' },
      createElement('span', null, error || t('feed.error')),
      createElement('button', {
        type: 'button',
        className: 'dsh-invest-home-feed-retry',
        onClick: retry,
      }, t('feed.retry')))
    : null,
  items.length === 0 && status === 'ready'
    ? createElement('div', { className: 'dsh-invest-home-feed-state', role: 'status' }, t('feed.empty'))
    : null,
  items.length > 0
    ? createElement('div', { className: 'dsh-invest-home-feed-list' },
      items.map((item) => createElement('article', {
        key: item.id,
        className: item.url === undefined
          ? 'dsh-invest-home-feed-item'
          : 'dsh-invest-home-feed-item is-link',
        'data-feed-id': item.id,
      },
      createElement('time', { className: 'dsh-invest-home-feed-time', dateTime: item.time }, clockOf(item.time)),
      createElement('div', { className: 'dsh-invest-home-feed-body' },
        // 标题就是原文链接:和发现页卡片里的要闻一致,不必先找「查看原文」。
        // 点击面积由样式表铺满整条 —— 时间、摘要与留白都归这条链接。
        createElement('h3', { className: 'dsh-invest-home-feed-item-title' },
          item.url === undefined
            ? item.title
            : createElement('a', {
              href: item.url,
              target: '_blank',
              rel: 'noreferrer noopener',
            }, item.title)),
        item.summary === undefined ? null : createElement('p', { className: 'dsh-invest-home-feed-summary' }, item.summary)))))
    : null,
  createElement('div', { ref: sentinel, className: 'dsh-invest-home-feed-sentinel', 'aria-hidden': 'true' }),
  loadingMore ? createElement('div', { className: 'dsh-invest-home-feed-state', role: 'status' }, t('feed.loadingMore')) : null,
  done && items.length > 0 ? createElement('div', { className: 'dsh-invest-home-feed-end', role: 'status' }, t('feed.end')) : null);
}
