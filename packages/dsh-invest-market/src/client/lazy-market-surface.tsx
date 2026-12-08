// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 行情页正文的懒加载壳。
 *
 * 加载中与失败都给可读状态：失败带重试按钮，重试只重新拉 chunk，不重挂导航。
 * chunk 成功后模块表会缓存 factory，再切回行情页是同步的。
 *
 * @module dsh-invest-market/client/lazy-market-surface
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
import type { MarketSurfaceProps } from './components/market-surface.tsx';

export interface MarketSurfaceChunk {
  readonly MarketSurface: ComponentType<MarketSurfaceProps>;
}

const CHUNK_FILE = 'client.market.js';

let loaded: MarketSurfaceChunk | undefined;
let pending: Promise<MarketSurfaceChunk> | undefined;

/** 同一页里的并发挂载共用一次请求；成功后常驻模块级缓存。 */
function loadSurface(): Promise<MarketSurfaceChunk> {
  if (loaded !== undefined) return Promise.resolve(loaded);
  pending ??= loadClientChunk<MarketSurfaceChunk>(CHUNK_FILE).then((chunk) => {
    loaded = chunk;
    return chunk;
  }).finally(() => {
    pending = undefined;
  });
  return pending;
}

type LoadState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly Surface: ComponentType<MarketSurfaceProps> }
  | { readonly status: 'error' };

/**
 * 造一个懒加载壳。
 *
 * `load` 是依赖 seam：生产用 `loadSurface`（模块级缓存 + 单飞），测试注入可控
 * 的 promise 来断言加载/失败/重试三条状态。
 * @param load - 取 chunk 的函数。
 * @returns 组件。
 */
export function createLazyMarketSurface(
  load: () => Promise<MarketSurfaceChunk> = loadSurface,
): ComponentType<MarketSurfaceProps> {
  return function LazyMarketSurface(props: MarketSurfaceProps): ReactElement {
    const [state, setState] = useState<LoadState>({ status: 'loading' });
    const [attempt, setAttempt] = useState(0);
    const face = useSyncExternalStore(props.localeSource.subscribe, props.localeSource.getSnapshot, props.localeSource.getSnapshot);
    const t = boundTranslate(face);

    useEffect(() => {
      let alive = true;
      setState({ status: 'loading' });
      void load().then(
        (chunk) => { if (alive) setState({ status: 'ready', Surface: chunk.MarketSurface }); },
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
        className: 'dsh-invest-market-chunk',
        'data-state': state.status,
        'data-chunk-rev': CHUNK_REV,
        role: 'status',
      },
      createElement('span', { className: 'dsh-invest-market-chunk-text' }, t(failed ? 'state.error' : 'state.loading')),
      failed
        ? createElement('button', {
          type: 'button',
          className: 'dsh-invest-market-chunk-retry',
          onClick: retry,
        }, t('state.retry'))
        : null,
    );
  };
}

/** 生产用实例：模块级缓存 + 同页并发共用一次请求。 */
export const LazyMarketSurface = createLazyMarketSurface();
