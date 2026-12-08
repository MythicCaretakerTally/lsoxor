// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * 引导页的正文：三步操作、五条示例提示词与页尾说明。
 *
 * 示例提示词是用户要整段复制的内容，不是界面装饰词，所以和按钮/状态文案分开放在
 * 这里，用双语的 `LocalizedText`（与榜单目录同形），不塞进 i18n 字典。
 *
 * 每条示例都按「位置 + 内容 + 数据 + 验收」四段写，用户改一段就能得到自己的页面；
 * 少了验收那句，agent 交出来的东西通常在装完之前就停住。
 *
 * @module dsh-invest-home/client/guide/content
 */

import type { LocalizedText } from 'dsh-invest';

/** 一步操作。 */
export interface GuideStep {
  readonly id: string;
  readonly title: LocalizedText;
  readonly detail: LocalizedText;
}

/** 一条可以照着改的示例。 */
export interface GuideExample {
  readonly id: string;
  readonly title: LocalizedText;
  /** 页面落在投资面板的哪一处。 */
  readonly where: LocalizedText;
  readonly summary: LocalizedText;
  /** 整段复制给创造模式的提示词。 */
  readonly prompt: LocalizedText;
}

/** 页面标题与开场。 */
export const GUIDE_TITLE: LocalizedText = {
  zh: '用创造模式加一页',
  en: 'Add a page with Creator mode',
};

export const GUIDE_INTRO: LocalizedText = {
  zh: 'DSH 的创造模式会写插件。说清页面放在哪里、显示什么、怎样验收，agent 就会实现、构建，并安装到当前 profile。它也能跑回测、按结果反复改策略，直到你给的停止条件成立。',
  en: 'Creator mode writes plugins. Say where the page belongs, what it shows, and how to check it; the agent implements it, builds it, and installs it into the current profile. It can also run backtests and revise a strategy round by round until your stop conditions hold.',
};

/** 顶部主按钮预填的提示词：先问清需求，再动手。 */
export const GUIDE_BASE_PROMPT: LocalizedText = {
  zh: '帮我给 dsh-invest 加一个新的页面。先问我它放在哪里、要显示什么、数据从哪里来，确认后再实现、构建并安装到当前 profile，最后说明是否需要重启 DSH。',
  en: 'Add a new page to dsh-invest. First ask me where it goes, what it shows, and where its data comes from; then implement it, build it, and install it into the current profile, and tell me whether DSH needs a restart.',
};

export const GUIDE_STEPS: readonly GuideStep[] = Object.freeze([
  {
    id: 'create',
    title: { zh: '新建任务，选「创造模式」', en: 'Create a task in Creator mode' },
    detail: {
      zh: '在 DSH 左侧新建任务，模式选「创造模式」。',
      en: 'Create a task on the left of DSH and choose Creator mode.',
    },
  },
  {
    id: 'describe',
    title: { zh: '说清位置、内容与验收', en: 'Name the place, the content, and the check' },
    detail: {
      zh: '位置指首页、发现页、标的详情页或一级导航；内容指显示哪些数据；验收指做成什么样算完成。',
      en: 'The place is the home page, Discover, an instrument page, or the main navigation; the content is the data it shows; the check is what counts as done.',
    },
  },
  {
    id: 'verify',
    title: { zh: '装好回来检查', en: 'Install, then check it here' },
    detail: {
      zh: '构建与安装由 agent 完成。回到投资面板刷新一次，在刚才说的位置找这一页。',
      en: 'The agent builds and installs the plugin. Refresh the invest panel and look for the page where you asked for it.',
    },
  },
]);

export const GUIDE_EXAMPLES: readonly GuideExample[] = Object.freeze([
  {
    id: 'nav-page',
    title: { zh: '复盘页', en: 'Review page' },
    where: { zh: '一级导航', en: 'Main navigation' },
    summary: {
      zh: '把当天的交易记录、已实现盈亏与持仓变化收成一页。',
      en: 'Collect the day’s trades, realized profit and loss, and position changes on one page.',
    },
    prompt: {
      zh: `在 dsh-invest 的投资面板里加一个一级页面「复盘」。

位置：左侧一级导航，排在「首页」后面，图标用日历。
内容：按交易日列出当天的交易记录、已实现盈亏与持仓变化，顶部显示本周合计；没有交易的日子显示「今天没有交易」。
数据：用 dsh-invest 执行会话已有的交易记录与持仓接口，不要新开数据源。
验收：打开页面能看到今天与本周的数据；切换日期能换一天；构建、安装到当前 profile 后告诉我是否需要重启 DSH。`,
      en: `Add a top-level page called Review to the dsh-invest panel.

Place: the left main navigation, right after Home, with a calendar icon.
Content: for each trading day, list that day’s trades, realized profit and loss, and position changes; show a week-to-date total at the top; on days without trades show "No trades today".
Data: use the trade record and position interfaces the dsh-invest executor session already has; do not add a new data source.
Check: opening the page shows today’s and this week’s data; switching the date moves to another day; build it, install it into the current profile, and tell me whether DSH needs a restart.`,
    },
  },
  {
    id: 'home-tab',
    title: { zh: '公告', en: 'Announcements' },
    where: { zh: '首页标签页', en: 'Home tab' },
    summary: {
      zh: '把关注标的的公告聚合成一个标签页。',
      en: 'Collect announcements for the instruments you follow into one tab.',
    },
    prompt: {
      zh: `给 dsh-invest 的首页加一个标签页「公告」。

位置：首页的标签条，排在「热榜」后面。
内容：按时间倒序列出关注标的的公告，每条显示标的名称、公告标题与时间；点标题打开这只标的的详情页。
数据：用详情页已经接入的公告数据；没有关注标的时显示空态。
验收：首页能看到这个标签页；有公告时能点开标的详情；没有数据时显示空态。构建、安装到当前 profile 后告诉我是否需要重启 DSH。`,
      en: `Add an Announcements tab to the dsh-invest home page.

Place: the home tab strip, right after the hot list.
Content: list announcements for the instruments I follow, newest first; each row shows the instrument name, the announcement title, and the time; clicking a title opens that instrument’s page.
Data: use the announcement data the instrument page already includes; show an empty state when I follow no instruments.
Check: the tab appears on the home page; with announcements, a row opens the instrument page; without data, the empty state appears. Build it, install it into the current profile, and tell me whether DSH needs a restart.`,
    },
  },
  {
    id: 'home-card',
    title: { zh: '持仓分布', en: 'Positions card' },
    where: { zh: '发现页卡片', en: 'Discover card' },
    summary: {
      zh: '按市场与资产类别拆开看持仓占比。',
      en: 'Break positions down by market and asset class.',
    },
    prompt: {
      zh: `给 dsh-invest 的发现页加一张卡片「持仓分布」。

内容：按市场与资产类别汇总当前持仓的市值占比，画环形图，图例列出每一类的金额与占比；没有持仓时显示「还没有持仓」。
数据：用资产页已有的持仓接口。
验收：卡片出现在发现页，能在「自定义首页」里隐藏和排序；有持仓时图例数值与资产页一致。构建、安装到当前 profile 后告诉我是否需要重启 DSH。`,
      en: `Add a Positions card to the dsh-invest Discover page.

Content: group current positions by market and asset class, show the share of market value in a donut chart, and list each group’s amount and share in the legend; show "No positions yet" when there are none.
Data: use the position interface the asset page already has.
Check: the card appears on Discover, can be hidden and reordered in Customize home, and its legend matches the asset page. Build it, install it into the current profile, and tell me whether DSH needs a restart.`,
    },
  },
  {
    id: 'detail-tab',
    title: { zh: '财务摘要', en: 'Financials tab' },
    where: { zh: '标的详情页签', en: 'Instrument page tab' },
    summary: {
      zh: '在标的详情页列出最近八期的财务数据。',
      en: 'List the latest eight reporting periods on the instrument page.',
    },
    prompt: {
      zh: `给 dsh-invest 的标的详情页加一个页签「财务摘要」。

位置：标的信息下面的页签栏，排在「基本面」后面。
内容：按报告期列出营业收入、净利润、毛利率与同比，显示最近八期；窄屏可以横向滚动。
数据：用标的详情页「基本面」已有的财务数据。
验收：打开一只 A 股的详情能看到八期数据；没有财务数据的市场显示「暂无财务数据」，不报错。构建、安装到当前 profile 后告诉我是否需要重启 DSH。`,
      en: `Add a Financials tab to the dsh-invest instrument page.

Place: the tab strip under the instrument summary, right after Fundamentals.
Content: list revenue, net profit, gross margin, and year-over-year change for the latest eight reporting periods; allow horizontal scrolling on narrow screens.
Data: use the financial data the Fundamentals tab already has.
Check: an A-share instrument shows eight periods; a market without financial data shows "No financial data" instead of an error. Build it, install it into the current profile, and tell me whether DSH needs a restart.`,
    },
  },
  {
    id: 'strategy-loop',
    title: { zh: '策略迭代循环', en: 'Strategy iteration loop' },
    where: { zh: '图表页', en: 'Chart page' },
    summary: {
      zh: '写 Pine 策略、跑回测、按结果改，直到收益、回撤与夏普同时达标。',
      en: 'Write a Pine strategy, backtest it, and change it from the results until return, drawdown, and Sharpe all clear the bar.',
    },
    prompt: {
      zh: `在图表页做一个策略迭代循环：写 Pine 策略、跑回测、按结果改，直到达标。

位置：图表页的主图，用 Pine 编辑器与回测。
样本：600519（贵州茅台），日线，2020-01-01 到 2025-12-31；最后一年留作样本外验证。
每一轮：
1. 先说明这一轮要改什么、为什么改；
2. 写或改一版 Pine 策略，需要时用指标确认信号（例如均线方向、RSI 过滤），并挂到图上；
3. 跑一次回测，读收益率、最大回撤、夏普与交易数；
4. 把这一轮记进表格：轮次、改动、收益率、最大回撤、夏普、交易数；
5. 按结果决定下一轮：收益不够就换入场条件，回撤太大就加过滤或减仓，交易太少就放宽条件。
停止条件：收益率 ≥ 30%、最大回撤 ≤ 15%、夏普 ≥ 1.2、交易数 ≥ 30 同时成立就停；最多 10 轮，连续 3 轮没有改善也停。
结束时：把最好的一版脚本留在图上，给出逐轮表格与样本外验证结果，并说明这套参数在样本外可能失效的原因。`,
      en: `Run a strategy iteration loop on the chart page: write a Pine strategy, backtest it, change it from the results, repeat until it clears the bar.

Place: the main chart, using the Pine editor and backtest.
Sample: 600519 (Kweichow Moutai), daily bars, 2020-01-01 to 2025-12-31; keep the last year as an out-of-sample check.
Each round:
1. Say what this round changes and why;
2. Write or change one Pine strategy, using an indicator to confirm signals when it helps (a moving-average direction or an RSI filter, for example), and put it on the chart;
3. Run one backtest and read return, max drawdown, Sharpe, and trade count;
4. Record the round in a table: round, change, return, max drawdown, Sharpe, trades;
5. Decide the next round from the result: weak return calls for different entries, deep drawdown for more filtering or smaller size, too few trades for looser conditions.
Stop when: return ≥ 30%, max drawdown ≤ 15%, Sharpe ≥ 1.2, and trades ≥ 30 all hold; also stop after 10 rounds or 3 rounds without improvement.
At the end: leave the best script on the chart, show the round table and the out-of-sample result, and explain why these parameters may fail out of sample.`,
    },
  },
]);

/** 页尾说明。 */
export const GUIDE_NOTE: LocalizedText = {
  zh: '创造模式会安装插件，可能消耗较多 token。不想要了，可以在「插件」页移除。',
  en: 'Creator mode installs a plugin and may use many tokens. Remove it from Plugins when you no longer want it.',
};
