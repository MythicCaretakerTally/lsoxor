// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * 五个内置布局模板 + default，以及核心 tab / header / chart 的注册。
 *
 * 五个模板共用 `StandardLayout`，只在默认 tab 集合与匹配条件上不同；所以
 * 「大体布局与现有详情页一样」是构造保证，不是约定。
 *
 * @module dsh-invest/client/instrument/builtin/templates
 */

import { createElement, type ReactNode } from 'react';
import type {
  InstrumentDetailSlotRegistry,
  InstrumentDetailTemplate,
  InstrumentDetailTemplateProps,
  InstrumentDetailTemplateRegistry,
} from '../types.ts';
import { CoreChart } from './chart.tsx';
import { CoreHeader } from './header.tsx';
import { StandardLayout } from './layout.tsx';
import { registerCoreTabs } from './tabs.tsx';

const ALL_TABS = ['core:depth', 'core:news', 'core:profile'] as const;

/**
 * 个股模板的 tab：多一个「公告」。
 *
 * 公告目前只有巨潮（沪深京个股），所以它**不能进 ALL_TABS** —— 加密/指数/ETF
 * 模板拿到它会永远是一个空 tab。
 */
const EQUITY_TABS = ['core:depth', 'core:news', 'core:announcements', 'core:profile'] as const;

function StandardTemplate(props: InstrumentDetailTemplateProps): ReactNode {
  return createElement(StandardLayout, props);
}

/** 内置注册参数。 */
export interface BuiltinRegistrationOptions {
  readonly templates: InstrumentDetailTemplateRegistry;
  readonly slots: InstrumentDetailSlotRegistry;
  /** 字典 key → 当前语言；核心 tab 的标题用它。 */
  readonly translate: (key: string) => string;
}

function template(
  id: string,
  patch: Partial<InstrumentDetailTemplate> = {},
): InstrumentDetailTemplate {
  return {
    id,
    title: id,
    defaults: { tabs: [...ALL_TABS], chart: { timeframe: 'D' } },
    render: StandardTemplate,
    ...patch,
  };
}

/**
 * 注册内置模板与核心插槽贡献。
 * @param options - 模板表、插槽表与翻译函数。
 * @returns 撤销函数（幂等）。
 */
export function registerBuiltinTemplates(options: BuiltinRegistrationOptions): () => void {
  const disposers: Array<() => void> = [];
  const { templates, slots, translate } = options;
  registerCoreTabs((tab) => { disposers.push(slots.registerTab(tab)); }, translate);
  disposers.push(slots.registerHeader({
    id: 'core:header',
    priority: -100,
    render: (ctx, parts) => createElement(CoreHeader, { ctx, parts }),
  }));
  disposers.push(slots.registerChart({
    id: 'core:chart',
    priority: -100,
    render: (ctx) => CoreChart(ctx),
  }));
  disposers.push(templates.register(template('stock', {
    order: 10,
    match: { priority: 10, assetClasses: ['equity'] },
    defaults: { tabs: [...EQUITY_TABS], chart: { timeframe: 'D' } },
  })));
  disposers.push(templates.register(template('etf', {
    order: 20,
    match: { priority: 10, assetClasses: ['etf'] },
  })));
  disposers.push(templates.register(template('index', {
    order: 30,
    match: { priority: 10, assetClasses: ['index'] },
    defaults: { tabs: ['core:news', 'core:profile'], chart: { timeframe: 'D' } },
  })));
  disposers.push(templates.register(template('crypto-spot', {
    order: 40,
    match: { priority: 10, assetClasses: ['crypto'], families: ['spot'] },
  })));
  disposers.push(templates.register(template('crypto-perp', {
    order: 50,
    match: { priority: 10, assetClasses: ['crypto'], families: ['perp', 'future', 'option'] },
  })));
  disposers.push(templates.register(template('default', {
    order: 100,
  })));
  return () => {
    for (const dispose of disposers.reverse()) dispose();
    disposers.length = 0;
  };
}
