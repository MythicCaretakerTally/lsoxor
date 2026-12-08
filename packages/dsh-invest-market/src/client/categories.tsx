/**
 * 十个分类的注册表：纯数据（`category-meta.ts`）+ 图标 + 页面组件。
 *
 * 页面组件在这里一次性绑定，避免「全部分类」页反向 import 注册表造成循环。图标只
 * 出现在全部分类页与未来的设置页，tab 条是纯文字（十个中文标签再加图标会挤爆）。
 *
 * @module dsh-invest-market/client/categories
 */

import { createElement, type ReactNode } from 'react';
import {
  Activity,
  Bitcoin,
  Building2,
  ChartCandlestick,
  Clock,
  Coins,
  Flag,
  Globe,
  LayoutGrid,
  Layers,
  ScrollText,
} from 'lucide-react';
import { CATEGORY_META } from './category-meta.ts';
import type { MarketCategory, MarketCategoryId, MarketTabProps } from './types.ts';
import { AShareTab } from './tabs/a-share-tab.tsx';
import { AllCategoriesTab } from './tabs/all-categories-tab.tsx';
import { ConvertibleTab } from './tabs/convertible-tab.tsx';
import { CryptoTab } from './tabs/crypto-tab.tsx';
import { EtfTab } from './tabs/etf-tab.tsx';
import { GlobalTab } from './tabs/global-tab.tsx';
import {
  FUTURES_QUOTE_CONFIG,
  GOLD_QUOTE_CONFIG,
  QuoteTab,
} from './tabs/quote-tab.tsx';
import { HkTab, UsTab } from './tabs/market-pages.tsx';

/** 每个分类的页面组件。 */
const COMPONENTS: Readonly<Record<MarketCategoryId, (props: MarketTabProps) => ReactNode>> = {
  global: GlobalTab,
  'a-share': AShareTab,
  hk: HkTab,
  us: UsTab,
  crypto: CryptoTab,
  etf: EtfTab,
  futures: (props) => createElement(QuoteTab, { ...props, config: FUTURES_QUOTE_CONFIG }),
  gold: (props) => createElement(QuoteTab, { ...props, config: GOLD_QUOTE_CONFIG }),
  convertible: ConvertibleTab,
  all: AllCategoriesTab,
};

/** 分类图标（尺寸由调用方给：全部分类页用 18，别的场合可以不同）。 */
const ICONS: Readonly<Record<MarketCategoryId, (size: number) => ReactNode>> = {
  global: (size) => createElement(Globe, { size, strokeWidth: 1.75, 'aria-hidden': true }),
  'a-share': (size) => createElement(Activity, { size, strokeWidth: 1.75, 'aria-hidden': true }),
  hk: (size) => createElement(Building2, { size, strokeWidth: 1.75, 'aria-hidden': true }),
  us: (size) => createElement(Flag, { size, strokeWidth: 1.75, 'aria-hidden': true }),
  crypto: (size) => createElement(Bitcoin, { size, strokeWidth: 1.75, 'aria-hidden': true }),
  etf: (size) => createElement(Layers, { size, strokeWidth: 1.75, 'aria-hidden': true }),
  futures: (size) => createElement(ChartCandlestick, { size, strokeWidth: 1.75, 'aria-hidden': true }),
  gold: (size) => createElement(Coins, { size, strokeWidth: 1.75, 'aria-hidden': true }),
  convertible: (size) => createElement(ScrollText, { size, strokeWidth: 1.75, 'aria-hidden': true }),
  all: (size) => createElement(LayoutGrid, { size, strokeWidth: 1.75, 'aria-hidden': true }),
};

/** 十个分类（顺序 = tab 顺序）。 */
export const MARKET_CATEGORIES: readonly MarketCategory[] = CATEGORY_META.map((meta) => ({
  ...meta,
  icon: ICONS[meta.id],
  component: COMPONENTS[meta.id],
}));
