// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 热榜面板:优先读上游的排名快照,没有快照时退回热门搜索词(并在界面上说明)。
 *
 * 与动态流同一条数据态约定:加载中 / 有内容 / 空 / 失败(可重试),每一种都有
 * 可断言的文本。
 *
 * @module dsh-invest-provider-viben/client/hot-panel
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
import type { VibenHotItem, VibenHotPayload } from '../shared/wire.ts';
import type { VibenApi } from './api.ts';
import { errorText } from './errors.ts';
import { boundTranslate, type LocaleSource } from './i18n.ts';
import { onIdle } from './idle.ts';
import { useLocaleFace } from './hooks.ts';

/** 面板依赖。 */
export interface HotPanelDeps {
  readonly api: VibenApi;
  readonly localeSource: LocaleSource;
  /** 空闲调度（测试可注入同步实现）。只在 `warm` 且还没取过数时用。 */
  readonly idle?: (fn: () => void) => () => void;
}

/** 面板状态。 */
interface HotState {
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  readonly items: readonly VibenHotItem[];
  readonly source?: VibenHotPayload['source'];
  readonly error?: string;
}

/**
 * 造一个热榜面板。
 * @param deps - 客户端与语言面。
 * @returns tab 组件。
 */
export function makeHotPanel(deps: HotPanelDeps): ComponentType<InvestHomeTabProps> {
  return function HotPanel(props: InvestHomeTabProps): ReactElement {
    const face = useLocaleFace(deps.localeSource);
    const t = boundTranslate(face);
    const [state, setState] = useState<HotState>({ status: 'idle', items: [] });
    const loaded = useRef(false);

    const load = useCallback((): void => {
      setState({ status: 'loading', items: [] });
      void deps.api.hot().then((result) => {
        if (!result.ok) {
          setState({
            status: 'error',
            items: [],
            error: errorText(boundTranslate(deps.localeSource.getSnapshot()), result.code),
          });
          return;
        }
        setState({
          status: 'ready',
          items: result.value.items,
          source: result.value.source,
        });
      }).catch((reason: unknown) => {
        setState({
          status: 'error',
          items: [],
          error: reason instanceof Error ? reason.message : String(reason),
        });
      });
    }, [deps.api, deps.localeSource]);

    useEffect(() => {
      if (!props.active || loaded.current) return;
      loaded.current = true;
      load();
    }, [load, props.active]);

    /*
     * 相邻页的预热：`warm` 且还没取过数时，让出去空闲再取。独立的 effect，不合并进
     * 上面那条 —— 前台首次取数的时机不该被预热改写。
     */
    useEffect(() => {
      if (props.active === true || props.warm !== true || loaded.current) return undefined;
      return (deps.idle ?? onIdle)(() => {
        if (loaded.current) return;
        loaded.current = true;
        load();
      });
    }, [deps.idle, load, props.active, props.warm]);

    const retry = useCallback((): void => {
      loaded.current = true;
      load();
    }, [load]);

    if (state.status === 'loading') {
      return createElement('div', { className: 'dsh-invest-viben-hot' },
        createElement('div', { className: 'dsh-invest-viben-state' }, t('hot.loading')));
    }

    if (state.status === 'error') {
      return createElement('div', { className: 'dsh-invest-viben-hot' },
        createElement('div', { className: 'dsh-invest-viben-error' },
          createElement('div', null, t('hot.error')),
          createElement('div', { className: 'dsh-invest-viben-hint' }, state.error ?? ''),
          createElement('button', {
            type: 'button',
            className: 'dsh-invest-viben-button',
            onClick: retry,
          }, createElement(RefreshCw, { size: 14, 'aria-hidden': true }), t('hot.retry'))));
    }

    if (state.items.length === 0) {
      return createElement('div', { className: 'dsh-invest-viben-hot' },
        createElement('div', { className: 'dsh-invest-viben-state is-empty' },
          createElement('div', { className: 'dsh-invest-viben-state-title' }, t('hot.empty')),
          createElement('div', { className: 'dsh-invest-viben-state-hint' }, t('hot.emptyHint'))));
    }

    return createElement('div', { className: 'dsh-invest-viben-hot' },
      state.source === 'hot-search'
        ? createElement('div', { className: 'dsh-invest-viben-note' }, t('hot.source.hotSearch'))
        : null,
      createElement('ol', { className: 'dsh-invest-viben-hot-list' },
        state.items.map((item) => createElement('li', { key: `${item.rank}-${item.title}`, className: 'dsh-invest-viben-hot-item' },
          createElement('span', { className: 'dsh-invest-viben-rank' }, String(item.rank)),
          createElement('span', { className: 'dsh-invest-viben-hot-main' },
            createElement('a', {
              className: 'dsh-invest-viben-hot-title',
              href: item.href,
              target: '_blank',
              rel: 'noreferrer noopener',
            }, item.title),
            item.subtitle === undefined
              ? null
              : createElement('div', { className: 'dsh-invest-viben-hot-sub' }, item.subtitle)),
          createElement('a', {
            className: 'dsh-invest-viben-link',
            href: item.href,
            target: '_blank',
            rel: 'noreferrer noopener',
            'aria-label': t('hot.open'),
          }, createElement(ExternalLink, { size: 13, 'aria-hidden': true }))))));
  };
}
