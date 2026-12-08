// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `browser` 页面（应用内浏览器）：偏好 `externalLinkOpening = in-app` 时，
 * 左栏全局面板里点外部链接就压这一页进页面栈。
 *
 * ## 为什么不是一个「能输地址的浏览器」
 *
 * 它是一个**读原文**的承接面：地址来自用户点的那条链接，页面只给返回、刷新与
 * 「在浏览器打开」。完整浏览器宿主自己已经有了（右栏 tab 里点链接走的正是那一个）。
 *
 * ## iframe 的坑
 *
 *  · **拒绝内嵌的站点在 iframe 里只给一片空白**，没有任何可捕获的错误。所以打开
 *    之前先问一次 host（`/browser-probe`）：`x-frame-options` / `frame-ancestors`
 *    判死时画替代面板 —— 说明 + 「在浏览器打开」+「仍然加载」，而不是让用户盯着
 *    一帧空白猜。这条与「探测要 HEAD→GET 两跳」的经验来自
 *    DSH-better-sidebar@5912274e 的 BrowserView（逐字："A site that refuses to be embedded (X-Frame-Options / frame-ancestors):
 *    the probe verdict shown instead of the blank iframe"）。
 *  · iframe 的沙箱**不给 `allow-same-origin`**：同一份参照在 `:5` 逐字写着
 *    "ALWAYS sandboxed without `allow-same-origin` (opaque origin — the visited
 *    page can never sit on the GUI's origin…)"。跨站页面与本应用不同源，本来就读不到
 *    我们的存储；可它一旦把 iframe 导航到本应用的 origin，`allow-same-origin` +
 *    `allow-scripts` 就成了摘掉 sandbox 的出口（见 `shared/browser.ts`）。
 *  · 没有 `allow-top-navigation`：页面不能把整个应用导航走。
 *  · `referrerPolicy="no-referrer"` 与 `allow=""`：不带引用来源、不给摄像头/定位。
 *  · 刷新靠**换 key 重挂** iframe（参照 `:94` 与 `:246` 的 `reloadKey`）：跨域文档
 *    读不到 `contentWindow`，没有别的办法。
 *
 * @module dsh-invest/client/pages/browser-page
 */

import { createElement, useEffect, useState, type ReactNode } from 'react';
import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { ExternalLink, RefreshCw, TriangleAlert } from 'lucide-react';
import {
  BROWSER_PAGE_SANDBOX,
  browserUrlOf,
  embeddabilityOf,
  type Embeddability,
} from '../../shared/browser.ts';
import type { PageRenderProps } from '../invest/pages.ts';
import type { Translate } from '../i18n.ts';
import { httpUrlOf, openInSystemBrowser } from '../external-link.ts';
import { createBrowserProbeApi, type BrowserProbeApi } from '../browser-probe.ts';
import { PageHeader } from './page-header.tsx';

/** `browser` 页的入口参数。 */
export interface BrowserPageParams {
  /** 绝对 http(s) 地址。 */
  readonly url: string;
  /** 链接文字（标题的优先来源）。 */
  readonly title?: string;
}

/** 地址里的 host；解析不出来时退回整个地址。 */
function hostOf(url: string): string | undefined {
  if (typeof URL !== 'function') return undefined;
  try {
    return new URL(url).host;
  } catch {
    return undefined;
  }
}

/**
 * 页面标题：链接文字 → host → 兜底文案。
 * @param params - 页面参数。
 * @param t - 翻译函数。
 * @returns 标题。
 */
export function browserPageTitle(params: BrowserPageParams, t: Translate): string {
  const title = params.title?.trim();
  if (title !== undefined && title !== '') return title;
  return hostOf(params.url) ?? t('browserPage.title');
}

/** `createBrowserPage` 的可注入项。 */
export interface BrowserPageOptions {
  /** 内嵌探测客户端；缺省走 `/browser-probe`。 */
  readonly probe?: BrowserProbeApi;
}

/**
 * 造 `browser` 页面组件。
 * @param options - 见 {@link BrowserPageOptions}。
 * @returns 页面组件（`pages.register({ kind: BROWSER_PAGE, component })`）。
 */
export function createBrowserPage(options: BrowserPageOptions = {}): (props: PageRenderProps<BrowserPageParams>) => ReactNode {
  const probe = options.probe ?? createBrowserProbeApi();
  return function BrowserPage({ params, back, t }: PageRenderProps<BrowserPageParams>): ReactNode {
    return createElement(BrowserPageBody, { params, back, t, probe });
  };
}

/** 页面的实际渲染体（hooks 都挂在这里）。 */
function BrowserPageBody({ params, back, t, probe }: {
  readonly params: BrowserPageParams;
  readonly back: () => void;
  readonly t: Translate;
  readonly probe: BrowserProbeApi;
}): ReactNode {
  const selfOrigin = typeof window === 'undefined' ? undefined : window.location.origin;
  const target = browserUrlOf(params.url, selfOrigin);
  const url = target.kind === 'ok' ? target.url : undefined;
  const title = browserPageTitle(params, t);
  /**
   * 探测结论。`undefined` = 还在探 —— 这段时间照旧画 iframe（一条普通链接的探测
   * 通常比 iframe 首屏还快；先画占位反而会让快的站点也闪一下）。
   */
  const [verdict, setVerdict] = useState<Embeddability | undefined>(undefined);
  /** 用户选择「仍然加载」：探测判死之后仍要内嵌（有些站点其实能出内容）。 */
  const [force, setForce] = useState(false);
  /** 刷新计数：换 key 重挂 iframe，跨域文档没有别的刷新办法。 */
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (url === undefined) return undefined;
    const controller = new AbortController();
    let live = true;
    setVerdict(undefined);
    setForce(false);
    void probe.probe(url, controller.signal).then((result) => {
      if (live) setVerdict(embeddabilityOf(result));
    });
    return () => {
      live = false;
      controller.abort();
    };
  }, [probe, url]);

  const external = httpUrlOf(params.url);
  const openExternal = (): void => {
    if (external !== undefined) openInSystemBrowser(external);
  };
  const headerActions = createElement('div', { className: 'dsh-invest-browser-page-actions' },
    url === undefined
      ? null
      : createElement(Button, {
        type: 'button',
        variant: 'ghost',
        size: 'sm',
        'aria-label': t('browserPage.reload'),
        onClick: () => { setReloadKey((key) => key + 1); },
      }, createElement(RefreshCw, { size: 13, 'aria-hidden': true })),
    external === undefined || (target.kind === 'blocked' && target.reason === 'credentials')
      ? null
      : createElement(Button, {
        type: 'button',
        variant: 'outline',
        size: 'sm',
        onClick: openExternal,
      }, createElement(ExternalLink, { size: 13, 'aria-hidden': true }), t('browserPage.openExternal')));

  /** 替代面板：地址被策略拒绝，或探测判定站点不允许内嵌。 */
  const notice = (input: {
    readonly testId: string;
    readonly message: string;
    readonly actions: ReactNode | readonly ReactNode[];
  }): ReactNode => createElement('div', {
    className: 'dsh-invest-browser-page-notice',
    role: 'status',
    'data-testid': input.testId,
  },
  createElement(TriangleAlert, { size: 18, 'aria-hidden': true }),
  createElement('p', { className: 'dsh-invest-browser-page-notice-title' }, input.message),
  createElement('div', { className: 'dsh-invest-browser-page-notice-actions' },
    ...(Array.isArray(input.actions) ? input.actions : [input.actions])));

  const blockedNotice = target.kind === 'blocked'
    ? notice({
      testId: 'browser-page-unavailable',
      message: t('browserPage.unavailable'),
      actions: external === undefined || target.reason === 'credentials'
        ? null
        : createElement(Button, { type: 'button', variant: 'outline', size: 'sm', onClick: openExternal },
          t('browserPage.openExternal')),
    })
    : null;

  const embedNotice = target.kind === 'ok' && verdict === 'blocked' && !force
    ? notice({
      testId: 'browser-page-blocked',
      message: t('browserPage.embedBlocked', { host: hostOf(target.url) ?? target.url }),
      actions: [
        createElement(Button, { type: 'button', variant: 'outline', size: 'sm', onClick: openExternal },
          t('browserPage.openExternal')),
        createElement(Button, { type: 'button', variant: 'ghost', size: 'sm', onClick: () => { setForce(true); } },
          t('browserPage.loadAnyway')),
      ],
    })
    : null;

  return createElement('div', { className: 'dsh-invest-browser-page', 'data-testid': 'browser-page' },
    createElement(PageHeader, { title, back, t, actions: headerActions }),
    createElement('div', {
      className: 'dsh-invest-browser-page-address',
      title: params.url,
    }, hostOf(params.url) ?? params.url),
    blockedNotice,
    embedNotice,
    url === undefined || embedNotice !== null
      ? null
      : createElement('iframe', {
        key: `${url}:${reloadKey}`,
        className: 'dsh-invest-browser-page-frame',
        src: url,
        title,
        sandbox: BROWSER_PAGE_SANDBOX,
        referrerPolicy: 'no-referrer',
        allow: '',
        'data-testid': 'browser-page-frame',
      }));
}
