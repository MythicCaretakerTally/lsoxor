// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 把一组 `DetailTabSpec` 注册进核心的详情插槽。
 *
 * 一条 tab 抛错只让它自己缺席；不阻断导航页，也不阻断其它 tab。
 *
 * @module dsh-invest-market/client/detail-tabs/registry
 */

import type { InstrumentDetailFace } from 'dsh-invest/client/service';
import { createElement } from 'react';
import { translateWith } from '../i18n.ts';
import { MarketVisibilityContext } from '../visibility.ts';
import { ConstituentsTab } from './index-constituents.tsx';
import { SectorsTab } from './sectors.tsx';
import { FundFlowTab } from './fund-flow.tsx';
import { ResearchTab } from './research.tsx';
import { OwnershipTab } from './ownership.tsx';
import { EtfHoldingsTab } from './etf-holdings.tsx';
import { IndexValuationTab } from './index-valuation.tsx';
import { FundamentalsTab } from './fundamentals.tsx';
import { GlobalQuoteTab } from './global-quote.tsx';
import { WorldQuoteTab } from './world-quote.tsx';
import { OptionsTab } from './options.tsx';
import { RelatedEtfsTab } from './related-etfs.tsx';
import { optionUnderlyingOf } from '../instrument-link.ts';
import { globalIdOf, worldIndexIdOf } from '../instrument-link.ts';
import { etfHoldingsOf } from '../instrument-link.ts';
import { aShareParamsOf, lixingerCompanyOf } from '../instrument-link.ts';
import { boardCodeOfInstrument, indexCodeOfInstrument } from '../instrument-link.ts';
import type { DetailTabDeps, DetailTabSpec } from './types.ts';

/** 目前注册的 tab；Phase 2/3 往这里加。 */
export const DETAIL_TABS: readonly DetailTabSpec[] = [
  {
    id: 'market:related-etfs',
    titleKey: 'detail.relatedEtfs',
    templates: ['index'],
    order: 25,
    when: (ctx) => indexCodeOfInstrument(ctx.target) !== undefined,
    render: (ctx, deps) => createElement(RelatedEtfsTab, { ctx, deps }),
  },
  {
    id: 'market:options',
    titleKey: 'detail.options',
    templates: ['etf', 'market:etf'],
    order: 110,
    when: (ctx) => optionUnderlyingOf(ctx.target) !== undefined,
    render: (ctx, deps) => createElement(OptionsTab, { ctx, deps }),
  },
  {
    id: 'market:global-quote',
    titleKey: 'detail.globalQuote',
    templates: ['market:quote'],
    order: 30,
    when: (ctx) => globalIdOf(ctx.target) !== undefined,
    render: (ctx, deps) => createElement(GlobalQuoteTab, { ctx, deps }),
  },
  {
    id: 'market:world-quote',
    titleKey: 'detail.worldQuote',
    templates: ['market:quote', 'market:index'],
    order: 30,
    when: (ctx) => worldIndexIdOf(ctx.target) !== undefined,
    render: (ctx, deps) => createElement(WorldQuoteTab, { ctx, deps }),
  },
  {
    id: 'market:fundamentals',
    titleKey: 'detail.fundamentals',
    templates: ['stock'],
    order: 22,
    when: (ctx) => lixingerCompanyOf(ctx.target) !== undefined,
    render: (ctx, deps) => createElement(FundamentalsTab, { ctx, deps }),
  },
  {
    id: 'market:index-valuation',
    titleKey: 'detail.valuation',
    templates: ['index'],
    order: 20,
    when: (ctx) => indexCodeOfInstrument(ctx.target) !== undefined,
    render: (ctx, deps) => createElement(IndexValuationTab, { ctx, deps }),
  },
  {
    id: 'market:etf-holdings',
    titleKey: 'detail.etfHoldings',
    templates: ['etf'],
    order: 95,
    when: (ctx) => etfHoldingsOf(ctx.target) !== undefined,
    render: (ctx, deps) => createElement(EtfHoldingsTab, { ctx, deps }),
  },
  /*
   * 详情页的 ETF 模板把「持仓」放在第一项：基金的持仓就是这只 ETF 的正文，
   * 盘口 tab 反而没有数据（腾讯 detail 只认 0/3/6 开头的 A 股，5/1 开头的
   * 场内基金不在其内），所以 market:etf 的默认 tab 集合里根本没有 core:depth。
   */
  {
    id: 'market:etf-holdings-view',
    titleKey: 'detail.etfHoldings',
    templates: ['market:etf'],
    order: 11,
    when: (ctx) => etfHoldingsOf(ctx.target) !== undefined,
    render: (ctx, deps) => createElement(EtfHoldingsTab, { ctx, deps }),
  },
  {
    id: 'market:ownership',
    titleKey: 'detail.ownership',
    templates: ['stock'],
    order: 100,
    when: (ctx) => aShareParamsOf(ctx.target) !== undefined,
    render: (ctx, deps) => createElement(OwnershipTab, { ctx, deps }),
  },
  {
    id: 'market:research',
    titleKey: 'detail.research',
    templates: ['stock'],
    order: 90,
    when: (ctx) => aShareParamsOf(ctx.target) !== undefined,
    render: (ctx, deps) => createElement(ResearchTab, { ctx, deps }),
  },
  {
    id: 'market:fund-flow',
    titleKey: 'detail.fundFlow',
    templates: ['stock', 'etf', 'market:etf'],
    order: 80,
    when: (ctx) => aShareParamsOf(ctx.target) !== undefined,
    render: (ctx, deps) => createElement(FundFlowTab, { ctx, deps }),
  },
  {
    id: 'market:sectors',
    titleKey: 'detail.sectors',
    templates: ['stock', 'etf', 'market:etf'],
    order: 70,
    when: (ctx) => aShareParamsOf(ctx.target) !== undefined,
    render: (ctx, deps) => createElement(SectorsTab, { ctx, deps }),
  },
  {
    id: 'market:constituents',
    titleKey: 'detail.constituents',
    templates: ['index', 'market:board'],
    order: 15,
    when: (ctx) => indexCodeOfInstrument(ctx.target) !== undefined
      || boardCodeOfInstrument(ctx.target) !== undefined,
    render: (ctx, deps) => createElement(ConstituentsTab, { ctx, deps }),
  },
];

/** 诊断出口。 */
export interface DetailTabRegistryOptions {
  readonly warn?: (message: string) => void;
}

/**
 * 注册所有详情 tab。
 * @param detail - 核心的详情面。
 * @param deps - 数据/缓存/语言面。
 * @param options - 诊断出口。
 * @returns 撤销函数（幂等）。
 */
export function registerDetailTabs(
  detail: InstrumentDetailFace,
  deps: DetailTabDeps,
  options: DetailTabRegistryOptions = {},
): () => void {
  const warn = options.warn ?? (() => { /* 没诊断出口时静默 */ });
  const disposers: Array<() => void> = [];
  for (const spec of DETAIL_TABS) {
    try {
      disposers.push(detail.slots.registerTab({
        id: spec.id,
        templates: spec.templates,
        ...(spec.order === undefined ? {} : { order: spec.order }),
        title: () => translateWith(deps.localeSource, spec.titleKey),
        when: (ctx) => {
          try {
            return spec.when === undefined ? true : spec.when(ctx);
          } catch {
            return false;
          }
        },
        render: (ctx) => createElement(
          MarketVisibilityContext.Provider,
          { value: ctx.visible },
          spec.render(ctx, deps),
        ),
      }));
    } catch (error) {
      warn(`详情 tab ${spec.id} 注册被拒：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose();
      } catch {
        /* 已撤销 */
      }
    }
    disposers.length = 0;
  };
}
