// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 投资全生命周期的领域模型 —— **双半共享的单一真源**。
 *
 * host 半(`src/index.ts`)用它提供 /dsh-invest/stages;浏览器半
 * (`src/client/invest-page.tsx`)用它渲染右侧栏。两半都从这一个文件 import,
 * 所以阶段表不可能漂移。
 *
 * 文案是**双语的**(见 `./locale.ts`),因为这份模型也是 HTTP 契约的一部分:
 * 文案若只活在客户端字典里,HTTP 消费者就得依赖客户端实现才能读懂阶段表。
 *
 * 这里刻意**只有类型与静态数据**:没有 IO、没有宿主依赖,因此它既能被 node20 的
 * ESM 产物内联,也能被浏览器产物内联。
 * @module dsh-invest/shared/stages
 */

import type { LocalizedText } from './locale.ts';

/** 投资全生命周期的一个阶段。 */
export interface LifecycleStage {
  /** 稳定 id(路由 / 界面都按它引用,不要改)。 */
  id: string;
  /** 阶段显示名。 */
  title: LocalizedText;
  /** 语言无关的短名(工具链、文件名、路由参数用)。 */
  slug: string;
  /** 这个阶段要回答的核心问题。 */
  question: LocalizedText;
  /** 这个阶段的产出物。 */
  artifacts: readonly LocalizedText[];
  /** 这个阶段最常踩的坑。 */
  pitfalls: readonly LocalizedText[];
}

/**
 * 三个阶段。顺序有意义:它既是界面的展示顺序,也是推进顺序。
 *
 * 每个阶段都同时给出 `artifacts`(该产出什么)与 `pitfalls`(常见错误)——
 * 这是投资流程里最容易丢的两端:只记动作不记产出,流程会退化成仪式;
 * 只记产出不记错误,同类亏损会重复发生。
 *
 * 为什么「决策 / 建仓 / 持有」合成一个 `trade`:它们是**同一个动作的三个时点**——
 * 下判断、把判断变成仓位、看着仓位走。拆成三段会让人以为换了一个阶段就可以
 * 重新决定一次,而实际上「计划外的追高」正是从这种错觉里来的。合成一段之后,
 * 一段之内必须同时交代买入理由、失效条件与跟踪清单,这也是它 `artifacts`/`pitfalls`
 * 比另外三段长的原因:被合并的两段内容都还在,只是不再假装它们是独立的关卡。
 *
 * 为什么**没有** `review`(复盘)这一段:它和「决策/建仓/持有」不是一类情况 ——
 * 复盘是**用户自己的一类任务**:他要复盘时,
 * 用的仍是发现/研究/交易这三段的动作与产出物。把它做成并列的第四段会暗示
 * 「换一个阶段就可以重新决定一次」,而回测/模拟/实盘都只是**交易环节的执行方式**
 * (见 docs/architecture/11-layering.md#d-12)。归因记录这类产出物
 * 将来由复盘类的**窗口/插件**承载,不占阶段的位子 —— 这也是契约层的一次变更:
 * 0.1.0 预览版曾把 `review` 作为第四段发出去,现已按
 * `docs/architecture/11-layering.md#d-14` 收回(三段见 `#d-12`)。
 */
export const LIFECYCLE_STAGES: readonly LifecycleStage[] = [
  {
    id: 'discover',
    slug: 'discover',
    title: { zh: '发现', en: 'Discovery' },
    question: {
      zh: '哪些标的值得进入观察范围?',
      en: 'Which names deserve a place on the watchlist?',
    },
    artifacts: [
      { zh: '观察池', en: 'Watchlist' },
      { zh: '线索来源', en: 'Lead sources' },
      { zh: '初筛规则', en: 'Screening rules' },
    ],
    pitfalls: [
      { zh: '把「听过」当「研究过」', en: 'Mistaking “heard of it” for “researched it”' },
      { zh: '观察池只进不出', en: 'A watchlist that only ever grows' },
    ],
  },
  {
    id: 'research',
    slug: 'research',
    title: { zh: '研究', en: 'Research' },
    question: {
      zh: '它的生意是什么,值多少钱?',
      en: 'What is the business, and what is it worth?',
    },
    artifacts: [
      { zh: '基本面笔记', en: 'Fundamentals notes' },
      { zh: '行业对比', en: 'Peer comparison' },
      { zh: '估值区间', en: 'Valuation range' },
    ],
    pitfalls: [
      {
        zh: '只找支持自己结论的证据',
        en: 'Collecting only the evidence that supports the conclusion',
      },
      {
        zh: '估值给单点数字而不是区间',
        en: 'Quoting a single valuation number instead of a range',
      },
    ],
  },
  {
    id: 'trade',
    slug: 'trade',
    title: { zh: '交易', en: 'Trading' },
    question: {
      zh: '买不买、买多少、什么价格买,买入之后什么时候认错?',
      en: 'Buy or not, how much, at what price — and when do you admit you were wrong?',
    },
    artifacts: [
      { zh: '买入理由与失效条件', en: 'Thesis and invalidation conditions' },
      { zh: '目标仓位', en: 'Target position size' },
      { zh: '分批计划', en: 'Staged entry plan' },
      { zh: '成交记录与持仓成本', en: 'Fills and cost basis' },
      { zh: '跟踪清单', en: 'Tracking checklist' },
      { zh: '再平衡记录', en: 'Rebalancing log' },
    ],
    pitfalls: [
      {
        zh: '没写清「什么情况下认错」',
        en: 'Never writing down what would prove the thesis wrong',
      },
      { zh: '仓位由情绪而不是风险决定', en: 'Sizing set by emotion instead of by risk' },
      { zh: '一次性满仓', en: 'Going all-in in a single order' },
      { zh: '计划外的追高', en: 'Chasing a price the plan never allowed' },
      { zh: '把波动当逻辑变化', en: 'Reading volatility as a change in the thesis' },
      { zh: '只在上涨时看账户', en: 'Only checking the account when it is up' },
    ],
  },
];

/**
 * 包的对外身份。`version` 是**回退值**:构建产物读的是 esbuild 从 package.json 注入的
 * `__PLUGIN_VERSION__`(见 shared/about.ts),这里只在没注入的运行环境与测试里生效。
 */
export const INVEST_IDENTITY = {
  name: 'dsh-invest',
  version: '0.2.0',
  tagline: { zh: '投资全生命周期', en: 'Investment lifecycle' },
} as const;
