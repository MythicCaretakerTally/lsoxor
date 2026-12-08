// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 自选主表的懒加载壳。
 *
 * 加载中与失败都有可读状态；失败可重试，成功后 factory 常驻模块表，再切回来同步。
 *
 * @module dsh-invest-watchlist/client/lazy-watchlist-surface
 */

import {
  createElement,
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactElement,
} from 'react';
import { CHUNK_REV, loadClientChunk } from './chunk.ts';
import { boundTranslate, type LocaleSource } from './i18n.ts';
import type { WatchlistSurfaceProps } from './components/watchlist-surface.tsx';

export interface WatchlistSurfaceChunk {
  readonly WatchlistSurface: ComponentType<WatchlistSurfaceProps>;
}

const CHUNK_FILE = 'client.watchlist.js';

let loaded: WatchlistSurfaceChunk | undefined;
let pending: Promise<WatchlistSurfaceChunk> | undefined;

function loadSurface(): Promise<WatchlistSurfaceChunk> {
  if (loaded !== undefined) return Promise.resolve(loaded);
  pending ??= loadClientChunk<WatchlistSurfaceChunk>(CHUNK_FILE).then((chunk) => {
    loaded = chunk;
    return chunk;
  }).finally(() => {
    pending = undefined;
  });
  return pending;
}

type LoadState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly Surface: ComponentType<WatchlistSurfaceProps> }
  | { readonly status: 'error' };

/**
 * 造一个懒加载壳。
 * @param load - 取 chunk 的函数；测试注入可控 promise。
 * @returns 组件。
 */
export function createLazyWatchlistSurface(
  load: () => Promise<WatchlistSurfaceChunk> = loadSurface,
): ComponentType<WatchlistSurfaceProps> {
  return function LazyWatchlistSurface(props: WatchlistSurfaceProps): ReactElement {
    const [state, setState] = useState<LoadState>({ status: 'loading' });
    const [attempt, setAttempt] = useState(0);
    const face = useSyncExternalStore(props.localeSource.subscribe, props.localeSource.getSnapshot, props.localeSource.getSnapshot);
    const t = boundTranslate(face);

    useEffect(() => {
      let alive = true;
      setState({ status: 'loading' });
      void load().then(
        (chunk) => { if (alive) setState({ status: 'ready', Surface: chunk.WatchlistSurface }); },
        () => { if (alive) setState({ status: 'error' }); },
      );
      return () => { alive = false; };
    }, [attempt, load]);

    const retry = useCallback(() => { setAttempt((value) => value + 1); }, []);

    if (state.status === 'ready') return createElement(state.Surface, props);

    const failed = state.status === 'error';
    return createElement(
      'div',
      {
        className: 'dsh-invest-watchlist-chunk',
        'data-state': state.status,
        'data-chunk-rev': CHUNK_REV,
        role: 'status',
      },
      createElement('span', { className: 'dsh-invest-watchlist-chunk-text' }, t(failed ? 'surface.error' : 'surface.loading')),
      failed
        ? createElement('button', {
          type: 'button',
          className: 'dsh-invest-watchlist-chunk-retry',
          onClick: retry,
        }, t('surface.retry'))
        : null,
    );
  };
}

/** 生产用实例。 */
export const LazyWatchlistSurface = createLazyWatchlistSurface();
