# 标的详情页：插槽与模板

「在别人已经画好的详情页里加一块」的唯一正路是插槽（`invest.instrumentDetail.slots`），
**不要**再造一个详情面板。详情页的容器、header、报价、K 线、tab 条都由核心负责；
你只贡献某个位置的一段 UI。

类型在 `dsh-invest/client/service`（纯类型入口）。

## 1 · 八个插槽

| 方法 | 传入 | 排序 | 出现在哪 |
|---|---|---|---|
| `registerTab(tab)` | `DetailTabContribution`：`title`（string 或 thunk）/ `icon?` / `render(ctx)` | `order` 升序，缺省 100 | tab 条；正文只在选中时渲染 |
| `registerTabFilter(filter)` | `hide(tab, ctx) => boolean`（true = 隐藏） | `order` 升序 | 解析 tab 列表时 |
| `registerHeader(header)` | chain：`render(ctx, parts)`，返回 `null` 弃权、`false` 否决 | `priority` **降序** | header 整块 |
| `registerHeaderAction(action)` | `icon(size)` / `label` thunk / `run(ctx)` | `order` 升序 | header 右侧动作 |
| `registerFact(fact)` | `render(ctx)` | `order` 升序 | 报价旁的一条 |
| `registerChart(chart)` | chain：`render(ctx)` | `priority` **降序** | 整块图表 |
| `registerChartOverlay(overlay)` | `render(ctx)`；`interactive` 缺省 false（不吃指针） | `order` 升序 | 画在 canvas 之上 |
| `registerChartToolbar(action)` | `icon` / `label` / `run(ctx)` / `active?(ctx)` | `order` 升序 | 图表与 tab 条之间 |

公共字段：

- `id`：**必须** `<plugin>:<local>`（`^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$`）；`core:` 是核心保留。
- `order?`、`templates?`（`'*'` / 省略 = 所有模板；数组 = 只在列出的模板下出现）。
- `requires?`：按 `INVEST_FEATURES` 校验（就是 `invest.features` 那张表，不是第二张）。
- `when?(ctx)`：必须快、纯；抛错按隐藏。

**注册失败是抛错**：id 不合规、`requires` 不满足、同 id 重复都当场抛。所以注册要包
`ctx.effect` + try/catch，别让一个 tab 拖垮同一次 `apply` 的其它面。

**list 与 chain 的区别**：
list 跳过 `null/undefined/false`，每项包错误边界；chain 遇到 `null/undefined` 弃权、遇到
`false` **直接否决整条链**。header 与 chart 是 chain。

## 2 · 注册一个 tab

真实先例：market 的成分/资金流 tab、东财「分时」。

```tsx
import { createElement } from 'react';
import type {
  DetailTabContribution,
  InstrumentDetailFace,
  InvestDataApi,
  InvestWorkbenchServiceLike,
} from 'dsh-invest/client/service';   // 纯类型入口，没有值导出

export function apply(ctx: ClientCtx): void {
  ctx.inject(['invest'], (injected) => {
    const invest = injected.get('invest') as InvestWorkbenchServiceLike | undefined;
    if (invest === undefined || !invest.features.includes('instrumentDetailSlots')) return;  // 旧宿主：少一个 tab
    const detail = invest.instrumentDetail as InstrumentDetailFace | undefined;
    if (detail === undefined) return;

    const contribution: DetailTabContribution = {
      id: 'acme:fund-flow',                     // 必须 <plugin>:<local>，否则抛错
      title: () => t('acme.fundFlow'),          // thunk 才跟随语言
      order: 60,                                // 缺省 100
      templates: ['stock', 'etf'],              // 省略 / '*' = 所有模板
      when: (ctx) => ctx.target.instrumentId.startsWith('tencent.'),
      render: (ctx) => createElement(FundFlow, {
        target: ctx.target,
        visible: ctx.visible,                   // false 时必须停订阅
        market: ctx.market,                     // 只读行情端口
        data: invest.data,                      // 只有推送；闭包进来
        openSymbol: ctx.openSymbol,
      }),
    };

    return ctx.effect(() => {
      try {
        return detail.slots.registerTab(contribution);
      } catch (error) {
        console.warn(`[acme] 详情 tab 注册被拒：${String(error)}`);
        return undefined;
      }
    }, 'acme:fund-flow-tab');
  });
}
```

## 3 · tab 正文能用什么

`DetailContext`：

| 字段 | 说明 |
|---|---|
| `target` / `symbols` / `quoteHint?` | 标的与横向序列；`quoteHint` 是主表先拿到的价格 |
| `quote?` | ticker 投影（渲染期才有，解析期没有） |
| `locale` / `template` / `variant` / `tab` | 语言、模板 id、`page/pane/dock`、当前 tab |
| `visible` | 可见性；**false 时停掉自己的订阅** |
| `sections` | 核心三段 section 的状态（`loading/ready/empty/error` + `data/asOf/stale/message`） |
| `market` | 只读行情端口（`MarketApi`，与图表接缝同一个类型） |
| `colors` / `chrome` | 涨跌色与返回/搜索/翻页开关 |
| `setTab` / `openSymbol` / `refresh` / `back` / `search` / `pager` / `loadMore` / `attachChart` | 实例动作 |
| `toast(message, kind?)` | **可见 toast**（核心已接到通知面），可以当用户反馈 |
| `headerSlot?` | 只有 dock 变体给 |

### 3.1 取数只有三条路

1. **`ctx.market`（`MarketApi`）**：`bars` / `symbols` / `symbolInfo` / `capabilities` /
   `subscribe` / `book?`。⚠️ 详情端的实现里 `symbols()` 恒 `[]`、`symbolInfo()` 恒
   `undefined`、`capabilities()` 固定 `{enumerate:false,stream:true,symbolInfo:false}`；
   `book` 只在 mux 端口存在时可用。
2. **`invest.data`**：dataset / scene 的**推送**（闭包进来）。东财「分时」就是订阅自己的
   dataset，而不是拉 bars。
3. **`ctx.sections`**：只读核心已经取好的资讯/公告/简况，不要再请求一遍。

**没有「tab 专属取数面」**。要展示一份 JSON 卡片，正路是先注册 dataset，再在 tab 里订阅它
（`<skill_dir>/references/02-provide-data/datasets.md`）；要 K 线就用 `ctx.market`。

## 4 · 模板（什么时候需要自己注册）

内置 **6 个**模板：`stock`（10）/ `etf`（20）/ `index`（30）/ `crypto-spot`（40）/
`crypto-perp`（50）/ `default`（100）。
`dock` **不是模板**，它是 `variant`，布局由 `DockLayout` 接管。

解析顺序：

```
显式 template（已注册）
 → match 链（priority 降序 → order 升序 → 注册序）
 → assetClass → venue 投影（/sources，600ms 超时） → catalog → default
```

`match` 的声明式字段（`assetClasses` / `families` / `venues`）必须全部满足；`test` 返回
`false` 直接否决、`true` 直接命中。显式模板**没注册时不会 warn**，静默落回判定链。

`defaults.tabs` **只对 `core: true` 的 tab 生效**：
插件 tab 不看它，只能靠自己的 `when` / `templates` 过滤。`defaults.chart` 与
`defaults.chrome` 目前**没有消费者**，别指望它改周期或 chrome。

什么时候自己注册模板：版式与内置的完全不同（无 K 线的报价页、ETF 报价带），或者要给
自己的 tab 一个专属模板 id 做过滤。先例：market 的 `market:quote` / `market:etf`。

**模板的 `render` 必须调用 `slots.*()` 渲染器**（`header` / `headerActions` / `facts` /
`chart` / `chartOverlay` / `chartToolbar` / `tabs` / `tabBody`），否则插件贡献不会出现。

## 5 · 三个「打开详情」的入口

| 入口 | 行为 | 失败 |
|---|---|---|
| `invest.openInstrument(id, template?, name?)` | 压核心页面栈的 `instrument` 页 | 返回 `false`（没有页面栈时不抛） |
| `invest.instrumentDetail.open(input?)` | 全局详情实例（浮层/页面变体）；无参恢复最后一只 | 返回 `{ ok:false, code }` |
| `invest.pages.open({ kind:'instrument', params })` | 通用压栈 | 未知 kind **抛错** |

先例：首页优先 `openInstrument`、失败退 `instrumentDetail.open()`；market 在 tab 席位
用页面栈、在全局面板用浮层回退。

## 6 · 详情页上还有什么来自 provider

- **三个 section**：`news` / `announcements` / `profile`，来自 manifest 的 `detail` 切面。
  「没有数据」答 `not-covered`，不要编（`<skill_dir>/references/02-provide-data/detail-quote-stream.md` §1）。
- **盘口**：**不是 detail section**。核心 depth tab 走 mux 的 `orderbook` kind；
  插件用 `ctx.market.book?`（只有详情端有，且要 mux 端口存在）。
- **报价**：header 的价格是 ticker 投影；tab 解析期**拿不到** `quote`。

## 7 · 坑

1. **`when` 有两个 ctx**：解析期没有 `quote` / `headerSlot`；
   当前 tab 正文在渲染前会用渲染 ctx **再判一次**。按价格决定 tab 是否存在会失效。
2. **解析期 `visible` 通常是 false**（面板没打开时）：`when: (ctx) => ctx.visible` 会把 tab
   永久隐藏，因为解析只在模板/插槽变化时重算。
3. **`requires` 在详情是「注册时抛」**，在工作台是「打开时抛」——两种面的时机不同。
4. **详情插槽不能用 `entrySeated` 去重**：它只读宿主 `slots.entries()`，详情插槽是核心
   自己 `createRegistry` 的账本，永远查不到。同 id 重复注册会抛错；要防自家重注册就先看
   `slots.snapshot()`。
5. **`toast` 是可见的**：核心已接到通知面，可以当用户反馈用。
6. **没有 `ctx.tabTitle`**：`DetailContext` 里不存在这个字段。
7. **`templates` 过滤的是解析后的模板 id**：自带模板的插件要写自己的 id，写 `['stock']`
   不会命中 `market:etf`。
8. **`dock` 不是模板**：给它写 `defaults` / `match` 没有意义。

## 8 · 验证

```ts
// 注册 → 打开详情 → 断言 tab 条里出现、点击后正文出现、隐藏时停止订阅
const dispose = detail.slots.registerTab({ id: 'acme:fund-flow', title: () => '资金流', render: … });
```

真实页面：打开一只真实标的的详情 → 切到你的 tab → 断言真实文本/数字 → 截图自己看过。
至少覆盖一个「有数据」与一个「空态」（步骤见 `<skill_dir>/references/08-testing.md` §4）。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
