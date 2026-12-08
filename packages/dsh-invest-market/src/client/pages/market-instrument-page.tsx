/**
 * `market:instrument` 页面：行情卡点开后进入的整页详情。
 *
 * ## 为什么走整页
 *
 * 行情页点开标的时原先走 `instrumentDetail.open()` —— 那是**窗口级浮层**
 * （`role="dialog"`、盖住整个应用、连对话区和侧栏一起压掉）。首页的卡片详情
 * 走的是另一条路（D-18）：压进核心的页面栈，留在投资面板里、带返回键、Esc 可退。
 * 行情页照后者办。
 *
 * 这里自己注册 kind，只为一件事：行情卡手里
 * 已经有价格与涨跌幅（`quoteHint`）。核心详情页只收结构化标的与 `template`，
 * 走它会让首屏先画一个「—」。除此之外两者结构完全一致：`variant: 'page'`、非模态、
 * header 与返回键由详情视图自己画，焦点/滚动/Esc 归 `PageStackView`。
 *
 * @module dsh-invest-market/client/pages/market-instrument-page
 */

import { createElement, useEffect, useRef, useState, type ReactNode } from 'react';
import type {
  InstrumentDetailFace,
  InstrumentDetailInstance,
  PageRenderProps,
} from 'dsh-invest/client/service';

/** 页面 kind（`pages.register` / `pages.open` 的同一个值）。 */
export const MARKET_INSTRUMENT_PAGE = 'market:instrument';

/** `market:instrument` 页的入口参数。 */
export interface MarketInstrumentPageParams {
  /** 行情 venue；核心压页时带下来，详情不再拆 id。 */
  readonly venue?: string;
  /** 源侧 ticker（不含 venue / 市场段）；必填，详情不再拆 id。 */
  readonly ticker: string;
  /** 规范市场键。 */
  readonly market?: string;
  /** 显式模板：指数用 `index`，个股用 `stock`，板块/全球资产用本插件的模板。 */
  readonly template?: string;
  /** 卡上已有的名字：详情 header 与占位标题都用它，别让用户先看到一串 id。 */
  readonly name?: string;
  /** 模板判定用的类别（字符串，避免把核心的 AssetClass 类型带进子插件）。 */
  readonly assetClass?: string;
  /** 卡上已经拿到的报价：首屏直接画出来，不等 depth。 */
  readonly price?: number;
  readonly changePct?: number;
}

/**
 * 造 `market:instrument` 页面组件。
 * @param detail - 核心的详情服务面。
 * @returns 页面组件。
 */
export function createMarketInstrumentPage(
  detail: InstrumentDetailFace,
): (props: PageRenderProps<MarketInstrumentPageParams>) => ReactNode {
  return function MarketInstrumentPage({ params, back }: PageRenderProps<MarketInstrumentPageParams>): ReactNode {
    const [instance, setInstance] = useState<InstrumentDetailInstance | undefined>(undefined);
    const host = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
      const created = detail.create({
        target: {
          ...(params.venue === undefined ? {} : { venue: params.venue }),
          ticker: params.ticker,
          ...(params.market === undefined ? {} : { market: params.market }),
          ...(params.name === undefined ? {} : { name: params.name }),
          ...(params.assetClass === undefined ? {} : { assetClass: params.assetClass as never }),
        },
        variant: 'page',
        // 页面在栈里就是「可见」；隐藏/切走由 visibilityRoot 观察，别让盘口在后台轮询。
        visible: true,
        visibilityRoot: () => host.current,
        // 非模态：页面栈本身就是外壳，再套一层模态层会把它缩成居中的浮层。
        // 视图 header 的返回接页面栈的 back；不接的话那颗箭头只是「上一只标的」。
        onBack: back,
        chrome: { back: true, search: false, pager: false },
        ...(params.template === undefined ? {} : { template: params.template }),
        ...(params.price === undefined && params.changePct === undefined
          ? {}
          : { quoteHint: { price: params.price, changePct: params.changePct } }),
      });
      setInstance(created);
      return () => { created.dispose(); };
    }, [detail, params.template, params.name, params.assetClass, params.price, params.changePct, back]);
    return instance === undefined
      ? null
      : createElement('div', { className: 'dsh-invest-market-detail-page', ref: host }, createElement(instance.View));
  };
}
