/**
 * `instrument` 页面（D-18）：窄容器下标的详情作为整页。
 *
 * 内容仍是 core 的 `instrumentDetail`（page 变体），只是外壳从浮层换成宿主
 * 页面栈。header/back 由详情视图自己画（页面自己实现），焦点/滚动/Esc 归
 * `PageStackView`。
 *
 * @module dsh-invest/client/pages/instrument-page
 */

import { createElement, useEffect, useRef, useState, type ReactNode } from 'react';
import type { InstrumentDetailFace, InstrumentDetailInstance } from '../instrument/types.ts';
import type { PageRenderProps } from '../invest/pages.ts';

/** `instrument` 页的入口参数。 */
export interface InstrumentPageParams {
  readonly template?: string;
  /** 源侧 ticker；打开入口必填。 */
  readonly ticker: string;
  /** 调用方已知的场所；给了详情就不必再找。 */
  readonly venue?: string;
  readonly market?: string;
  /** 调用方已知的显示名（板块/海外指数没有目录可查）。 */
  readonly name?: string;
}

/**
 * 造 `instrument` 页面组件。
 * @param detail - 详情服务面。
 * @returns 页面组件（`pages.register({ kind: 'instrument', component })`）。
 */
export function createInstrumentPage(detail: InstrumentDetailFace): (props: PageRenderProps<InstrumentPageParams>) => ReactNode {
  return function InstrumentPage({ params, back }: PageRenderProps<InstrumentPageParams>): ReactNode {
    const [instance, setInstance] = useState<InstrumentDetailInstance | undefined>(undefined);
    const host = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
      const created = detail.create({
        target: {
          ticker: params.ticker,
          ...(params.venue === undefined ? {} : { venue: params.venue }),
          ...(params.market === undefined ? {} : { market: params.market }),
          ...(params.name === undefined ? {} : { name: params.name }),
        },
        variant: 'page',
        // 页面在栈里就是「可见」；隐藏/切走由 visibilityRoot 观察，别让盘口在后台轮询。
        visible: true,
        visibilityRoot: () => host.current,
        // 非模态：页面栈本身就是外壳，再套一层模态层会把它缩成居中的浮层。
        // 视图 header 的返回接页面栈的 back；不接的话那颗箭头只是「上一个标的」。
        onBack: back,
        ...(params.template === undefined ? {} : { template: params.template }),
      });
      setInstance(created);
      return () => { created.dispose(); };
    }, [detail, params.template, params.name, params.venue, params.ticker, params.market]);
    return instance === undefined
      ? null
      : createElement('div', { className: 'dsh-invest-instrument-page', ref: host }, createElement(instance.View));
  };
}
