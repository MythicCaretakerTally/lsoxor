/**
 * 行情页自定义详情模板：板块 / 指数 / 转债（有 K 线）与全球资产 quote-only 页（无 K 线）。
 *
 * 模板只拼核心插槽，不自己取数；tab 与图表仍由核心/各 provider 贡献。
 *
 * @module dsh-invest-market/client/instrument-templates
 */

import { createElement, type ReactNode } from 'react';
import type {
  InstrumentDetailTemplateProps,
  InstrumentDetailTemplateRegistry,
} from 'dsh-invest/client/service';
import type { LocaleSource } from './i18n.ts';
import type { MarketTabProps } from './types.ts';
import { EtfDetailHero } from './components/etf-detail-hero.tsx';

/** 价格/涨跌的本地格式化（模板只读 quoteHint）。 */
function priceText(value: number | undefined, locale: string): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  return value.toLocaleString(locale === 'en' ? 'en-US' : 'zh-CN', { maximumFractionDigits: 4 });
}

/** 涨跌幅。 */
function pctText(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
}

/** 行情页模板共用的骨架。 */
function MarketLayout(
  props: InstrumentDetailTemplateProps,
  options: { readonly chart: boolean },
): ReactNode {
  const { ctx, slots } = props;
  const price = ctx.quoteHint?.price;
  const changePct = ctx.quoteHint?.changePct;
  const tone = changePct === undefined ? '' : changePct >= 0 ? 'is-up' : 'is-down';
  return createElement('section', {
    className: `dsh-invest-instrument-detail is-${ctx.variant} market-detail`,
    'data-testid': 'instrument-detail-page',
    'data-template': ctx.template,
    'data-variant': ctx.variant,
    'data-chart': options.chart ? 'true' : 'false',
  },
  slots.header(),
  createElement('div', {
    className: 'dsh-invest-instrument-scroll',
    'data-testid': 'instrument-detail-scroll',
  },
    createElement('div', { className: 'dsh-invest-instrument-quote' },
      createElement('div', {
        className: `dsh-invest-instrument-price ${tone}`,
        'data-testid': 'instrument-detail-price',
      },
        createElement('strong', null, priceText(price, ctx.locale)),
        createElement('span', null, pctText(changePct))),
      createElement('dl', { className: 'dsh-invest-instrument-facts' }, slots.facts())),
    options.chart
      ? createElement('div', { className: 'dsh-invest-instrument-chart-block' },
        createElement('div', { className: 'dsh-invest-instrument-chart-stage-wrap' },
          slots.chart(),
          createElement('div', { className: 'dsh-invest-instrument-chart-overlay' }, slots.chartOverlay())),
        slots.chartToolbar())
      : null,
    options.chart ? slots.splitter() : null,
    slots.tabs(),
    createElement('div', {
      className: 'dsh-invest-instrument-body',
      'data-testid': 'instrument-detail-body',
    }, slots.tabBody())));
}

/** ETF 模板用到的那几个面（与页面共用同一份数据面与缓存）。 */
export interface MarketTemplateDeps {
  readonly data: MarketTabProps['data'];
}

/**
 * ETF 模板：header + 基金报价带 + chart + tabs。
 *
 * 报价带替换了通用的「大价格 + facts」：场内基金没有腾讯盘口，facts 为空，
 * 通用版式只剩一个价格；ETF 需要的是当日区间、净值与折溢价（见 etf-detail-hero）。
 * tab 集合与核心 `etf` 模板一致（盘口 / 资讯 / 简况），本插件的持仓、资金流、
 * 板块 tab 通过 `templates: ['etf', 'market:etf']` 同时挂在两个模板上。
 */
function EtfTemplate(
  props: InstrumentDetailTemplateProps,
  deps: MarketTemplateDeps,
  localeSource: LocaleSource,
): ReactNode {
  const { ctx, slots } = props;
  return createElement('section', {
    className: `dsh-invest-instrument-detail is-${ctx.variant} dsh-invest-market-etf-detail`,
    'data-testid': 'instrument-detail-page',
    'data-template': ctx.template,
    'data-variant': ctx.variant,
  },
  slots.header(),
  createElement('div', {
    className: 'dsh-invest-instrument-scroll',
    'data-testid': 'instrument-detail-scroll',
  },
    createElement(EtfDetailHero, {
      ctx,
      facts: slots.facts(),
      data: deps.data,
            localeSource,
    }),
    createElement('div', { className: 'dsh-invest-instrument-chart-block' },
      createElement('div', { className: 'dsh-invest-instrument-chart-stage-wrap' },
        slots.chart(),
        createElement('div', { className: 'dsh-invest-instrument-chart-overlay' }, slots.chartOverlay())),
      slots.chartToolbar()),
    slots.tabs(),
    createElement('div', {
      className: 'dsh-invest-instrument-body',
      'data-testid': 'instrument-detail-body',
    }, slots.tabBody())));
}

/** 板块模板：header + quote + chart + tabs。 */
function BoardTemplate(props: InstrumentDetailTemplateProps): ReactNode {
  return MarketLayout(props, { chart: true });
}

/** 全球资产模板：header + quote + tabs，没有 K 线。 */
function QuoteTemplate(props: InstrumentDetailTemplateProps): ReactNode {
  return MarketLayout(props, { chart: false });
}

/**
 * 注册两个模板。
 * @param templates - 核心模板注册表。
 * @param localeSource - 语言面；ETF 模板的报价带用它。
 * @returns 撤销函数。
 */
export function registerMarketTemplates(
  templates: InstrumentDetailTemplateRegistry,
  localeSource: LocaleSource,
  deps: MarketTemplateDeps,
): () => void {
  const disposers = [
    templates.register({
      id: 'market:board',
      title: 'Board',
      order: 210,
      defaults: { tabs: [] },
      render: BoardTemplate,
    }),
    templates.register({
      id: 'market:quote',
      title: 'Quote',
      order: 211,
      defaults: { tabs: [] },
      render: QuoteTemplate,
    }),
    templates.register({
      id: 'market:index',
      title: 'Index',
      order: 212,
      defaults: { tabs: [] },
      render: BoardTemplate,
    }),
    /*
     * 可转债：报价 + K 线，不挂任何默认 tab。
     *
     * 转债的图表来自东财股票 venue（`1.11xxxx` / `0.12xxxx`），但它的「研报 /
     * 股东 / 资金流」那些 tab 只对正股有意义；用 `stock` 模板会挂上去，点开全是
     * 失败卡。所以单独一个模板只画图，缺什么就明确没有。
     */
    templates.register({
      id: 'market:bond',
      title: 'Bond',
      order: 214,
      defaults: { tabs: [], chart: { timeframe: 'D' } },
      render: BoardTemplate,
    }),
    templates.register({
      id: 'market:etf',
      title: 'ETF',
      order: 213,
      // 核心 tab 只认 `defaults.tabs` 里列出的 id；这里与核心 `etf` 模板保持同一组。
      defaults: {
        // 场内基金的腾讯盘口切面不认 5/1 开头，core:depth 只会是一张失败卡。
        tabs: ['core:news', 'core:profile'],
        chart: { timeframe: 'D' },
      },
      render: (props) => EtfTemplate(props, deps, localeSource),
    }),
  ];
  return () => {
    for (const dispose of disposers.reverse()) {
      try { dispose(); } catch { /* 已撤销 */ }
    }
    disposers.length = 0;
  };
}
