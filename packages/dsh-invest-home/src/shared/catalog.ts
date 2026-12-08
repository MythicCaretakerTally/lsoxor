/**
 * 发现页的**期望目录**:10 张同花顺式卡片的 id / 双语文案 / 默认顺序与跨度 /
 * 所需 dataset / 期望提供方。
 *
 * 它不是卡片实现:真卡的组件、详情组件与宿主元数据在注册方(首页自己或数据源插件),
 * dataset provider 在数据源插件里。home 从不 import 任何 provider 的代码,只留这份
 * 种子 —— 插件没装时默认布局仍开箱有 10 个位置,并显示「待安装数据源」。
 *
 * 顺序按 Spec §6.4 的表;`defaultOrder` 与数组下标一致(1 基),给外部工具读。
 *
 * @module dsh-invest-home/shared/catalog
 */

import type { HomeCardSeed } from './cards.ts';

/** seed 的归属插件（注册并画这张卡的那一个）；缺省首页自己。 */
export function seedOwnerOf(seed: HomeCardSeed): string {
  return seed.owner ?? 'dsh-invest-home';
}

/** 内置的 10 张期望卡片,顺序即默认布局顺序。 */
export const HOME_CARD_SEED: readonly HomeCardSeed[] = Object.freeze([
  {
    local: 'today',
    name: { zh: '今天炒什么', en: "What's hot today" },
    description: { zh: '今日要闻与市场热点', en: "Today's headlines and market talking points" },
    defaultOrder: 1,
    defaultSpan: 2,
    dataset: { id: 'eastmoney:headlines', scene: 'home:today', params: { limit: 10 } },
    provider: 'dsh-invest-provider-eastmoney',
  },
  {
    local: 'hot-stocks',
    name: { zh: '热门股票', en: 'Hot stocks' },
    description: { zh: '按涨跌幅排序的 A 股列表（附成交额）', en: 'A-shares ranked by change, with turnover' },
    defaultOrder: 2,
    defaultSpan: 1,
    dataset: { id: 'eastmoney:hot-stocks', scene: 'home:hot-stocks', params: { limit: 20 } },
    provider: 'dsh-invest-provider-eastmoney',
  },
  {
    local: 'hot-sectors',
    name: { zh: '热门板块', en: 'Hot sectors' },
    description: { zh: '板块涨幅与领涨股', en: 'Sector moves and their leaders' },
    defaultOrder: 3,
    defaultSpan: 1,
    dataset: { id: 'eastmoney:hot-sectors', scene: 'home:hot-sectors', params: { limit: 12 } },
    provider: 'dsh-invest-provider-eastmoney',
  },
  {
    local: 'limit-up',
    name: { zh: '涨停聚焦', en: 'Limit-up focus' },
    description: { zh: '涨停池与连板梯队', en: 'Limit-up pool and streak ladder' },
    defaultOrder: 4,
    defaultSpan: 1,
    dataset: { id: 'eastmoney:limit-up', scene: 'home:limit-up', params: { limit: 20 } },
    provider: 'dsh-invest-provider-eastmoney',
  },
  {
    local: 'turnover',
    name: { zh: '成交趋势', en: 'Turnover trend' },
    description: { zh: '两市成交额趋势', en: 'Market turnover trend' },
    defaultOrder: 5,
    defaultSpan: 1,
    dataset: { id: 'tencent:turnover', scene: 'home:turnover', params: { limit: 30 } },
    provider: 'dsh-invest-provider-tencent-finance',
  },
  {
    local: 'capital-flow',
    name: { zh: '主力资金', en: 'Main funds' },
    description: { zh: '主力资金流向与净流入', en: 'Main-fund flows and net inflows' },
    defaultOrder: 6,
    defaultSpan: 1,
    dataset: { id: 'eastmoney:capital-flow', scene: 'home:capital-flow', params: { limit: 20 } },
    provider: 'dsh-invest-provider-eastmoney',
  },
  {
    local: 'global',
    name: { zh: '全球机会', en: 'Global opportunities' },
    description: { zh: '全球市场与跨境机会', en: 'Global markets and cross-border opportunities' },
    defaultOrder: 7,
    defaultSpan: 1,
    dataset: { id: 'sina:global', scene: 'market:global' },
    provider: 'dsh-invest-provider-tencent-finance',
  },
  {
    local: 'ma',
    name: { zh: '并购重组', en: 'M&A and restructuring' },
    description: { zh: '并购重组事件与进展', en: 'Merger and restructuring events' },
    defaultOrder: 8,
    defaultSpan: 2,
    dataset: { id: 'eastmoney:ma', params: { limit: 20 } },
    owner: 'dsh-invest-provider-eastmoney',
    provider: 'dsh-invest-provider-eastmoney',
  },
  {
    local: 'calendar',
    name: { zh: '财经日历', en: 'Financial calendar' },
    description: { zh: '重要财经事件与数据发布', en: 'Key events and data releases' },
    defaultOrder: 9,
    defaultSpan: 1,
    dataset: { id: 'eastmoney:calendar', scene: 'home:calendar', params: { limit: 20 } },
    provider: 'dsh-invest-provider-eastmoney',
  },
  {
    local: 'data-center',
    name: { zh: '数据中心', en: 'Data center' },
    description: { zh: '公告、研报与数据入口', en: 'Filings, research and data entry points' },
    defaultOrder: 10,
    defaultSpan: 1,
    owner: 'dsh-invest-provider-eastmoney',
    provider: 'dsh-invest-provider-eastmoney',
  },
]);
