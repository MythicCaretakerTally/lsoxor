# dsh-invest-executor-ticket

[English](README.en.md) | 中文

**执行会话里的下单票**：一个品种一张票，从 `compose.actions()` 选中的那个 variant 派生 `TicketModel`，
把草稿校验成一条锁死 executor/account 的 `ActionCall`，并在右侧画五档盘口。

在 executor 体系里，它只回答「票长什么样、什么输入算合法、按下去发什么」。
「现在该给哪个 executor 出票、出几张」是
[`dsh-invest-executor-session-ui`](../dsh-invest-executor-session-ui) 的事；
「这条 call 之后发生了什么」是 session log 与 projection 的事。

## 职责

它**拥有**四件事：四个品种的产品参数（`perp` / `spot` / `hk` / `ashare` 的数量单位、价格单位、
整手、tick、订单类型、是否支持 TP/SL）、草稿的唯一合法性判据（`validate.ts`）、
草稿到 `ActionCall` 的唯一构造器（`call.ts`）、以及票与盘口的渲染加一份作用域 CSS。

它**不拥有**：执行器与品种的选择、标的的来源（标的菜单只画 capability 给的 `instruments`，
会话由 `...-session-ui` 用订单/持仓里见过的标的补齐）、盘口的抓取（`loadBook` 首屏 + `subscribeBook` 后续推送，均由调用方注入；
core 的 `src/client/executor-depth.ts` 把 `/dsh-invest/detail/.../depth` 快照与 `/dsh-invest/detail/ws` 的 depth 推送都折成 `OrderBookLevel[]`）、
下单之后的回执与订单状态、以及任何网络请求或 Cordis 生命周期。它不 import 任何 provider，
不读 session log，不注册任何席位。

## 在依赖图中的位置

| 方向 | 包 | 说明 |
|---|---|---|
| 上游 | [`dsh-invest-executor-api`](../../api/dsh-invest-executor-api) | **只有类型**：`ActionView`、`ActionCapabilities`、`ActionCall`（`import type`，运行期不加载） |
| 上游 | `react` / `react-dom` | peer dependency，18.x |
| 下游 | [`dsh-invest-executor-session-ui`](../dsh-invest-executor-session-ui) | 用 `createTicketModel` / `createTicketDraft` / `resolveTicketVariant` / `Ticket` 组装下单 tab |
| 下游 | [`dsh-invest`](../../dsh-invest)（浏览器半） | `src/client/executor-session.tsx` 调 `ensureTicketStyles()`；`src/client/executor-depth.ts` 把 depth 折成 `OrderBookLevel[]` |

跨包引用一律走包名（`import { Ticket } from 'dsh-invest-executor-ticket'`），没有 deep import
进 `src/*` 的先例。`package.json` 是 `private: true`、`main`/`types` 指向 `src/index.ts` 的
工作区内联库：不发布，也不是 Cordis 插件，由 core 的 esbuild 打进去。

## 公共出口

`src/index.ts` 逐文件 `export *`，因此下面就是全部出口。

**产品参数与模型**

```ts
type TicketKind = 'perp' | 'spot' | 'hk' | 'ashare';
type QuantityUnit = 'coin' | 'quote' | 'share' | 'lot';
type OrderSide = 'buy' | 'sell';
type OrderType = 'limit' | 'market';
type TicketCapability = ActionCapabilities;

// 键是品种，值是该品种的默认字段（模型里除身份与标的之外的部分）
const TICKET_VARIANTS: Readonly<Record<TicketKind, Omit<TicketModel,
  'executorId' | 'accountId' | 'mode' | 'pluginId' | 'instruments' | 'priceLimit'>>>;
function createTicketModel(
  action: ActionView,
  capability?: TicketCapability,
  options?: { readonly allowEmptyInstruments?: boolean },
): TicketModel;
class ExecutorTicketError extends Error { readonly code: 'unsupported-kind' | 'missing-target' | 'missing-instruments' | 'mode-mismatch' }
```

**校验**

```ts
type TicketErrorCode = 'missing-instrument' | 'unsupported-type' | 'bad-qty' | 'lot-size'
  | 'missing-price' | 'bad-price' | 'price-limit' | 'bad-tp-sl' | 'tp-sl-not-supported';
type TicketValidation = { readonly ok: true } | { readonly ok: false; readonly code: TicketErrorCode };
function validateTicket(model: TicketModel, input: TicketInput): TicketValidation;
function orderValueOf(input: TicketInput): string | null;
```

**草稿与调用**

```ts
function createTicketDraft(model: TicketModel): TicketDraft;
function ticketActionCall(model: TicketModel, input: TicketInput, actionId: string): TicketCallResult;
```

**渲染**

`Ticket`（props 类型 `TicketProps`）、`OrderBook`（`OrderBookProps` / `OrderBookLevel`）、
`TICKET_CSS`、`ensureTicketStyles(doc?: Document): () => void`。

**执行器自定义票**

```ts
interface TicketVariant { readonly pluginId: string; readonly kind?: string; readonly Component: ComponentType<TicketVariantProps> }
function registerTicketVariant(variant: TicketVariant): () => void;
function resolveTicketVariant(pluginId: string, kind: string | undefined): ComponentType<TicketVariantProps> | undefined;
function ticketVariantKeys(): readonly string[];
```

## 使用

派生模型 → 校验 → 造 call（摘自 `tests/validate.spec.ts` 与 `tests/ticket.spec.tsx`；
`actionView` 是 `tests/helpers.ts` 的夹具，生产里这里是一份真实的 `ActionView`）：

```ts
import { createTicketModel, validateTicket, ticketActionCall } from 'dsh-invest-executor-ticket';

const model = createTicketModel(actionView({
  kind: 'ashare',
  capabilities: { instruments: [{ symbol: '600519.SH' }], priceLimit: { up: '1867.80', down: '1528.20' } },
}));
// { kind: 'ashare', quantityUnit: 'lot', priceUnit: 'CNY', lotSize: 100, ... }

validateTicket(model, { instrument: '600519.SH', side: 'buy', type: 'limit', qty: '150', price: '1698' });
// { ok: false, code: 'lot-size' }

ticketActionCall(model, { instrument: '600519.SH', side: 'buy', type: 'limit', qty: '2', price: '1698' }, 'act-1');
// { ok: true, call: {
//     actionId: 'act-1', name: 'order.place', actor: 'human', admission: 'next-step',
//     target: { kind: 'executor', executorId: 'paper:binance:linear-usdt', accountId: 'a-perp' },
//     args: { instrument: '600519.SH', side: 'buy', type: 'limit', qty: '2', price: '1698' },
// } }
```

渲染这一侧是**完全受控**的——草稿由调用方持有，组件自己只留两个局部状态：
是否已经动过（决定错误提示显不显示）与盘口（`loadBook` 的首屏 / `subscribeBook` 的后续快照）。

```tsx
<Ticket
  model={model}
  draft={draft}
  onChange={setDraft}
  onSubmit={(call) => submit(call)}
  loadBook={async (venue, instrument) => levels}
  subscribeBook={(venue, instrument, onLevels) => /* 通常接 sharedDetailStream */ {}}
/>
```

`onChange` 收到的是下一份完整草稿，必须存下来重新传回；`onSubmit` 只在
`newActionId`（缺省 `crypto.randomUUID`）拿到 id 之后触发。

## 不变量

- **只有四个品种**。未知 `kind` 在 `createTicketModel` 抛 `ExecutorTicketError('unsupported-kind')`，
  不会退化成通用票；`target.kind` 不是 `'executor'` 抛 `missing-target`，`mode` 不是
  `paper`/`live` 抛 `mode-mismatch`。
- **标的行的入口可替换**：默认是原生 `select`（测试与旧调用方）；调用方传 `onPickSymbol` 时，标的行变成按钮，点击打开调用方的标的搜索弹窗（核心的 symbol search 按 executor 的 market 作用域）。弹窗返回 ticker；取消返回 `undefined`，草稿不动。选中后盘口、订单价值与摘要跟着新标的刷新。
- **票一次只对一个 executor/account**：`executorId`、`accountId`、`mode` 从 `ActionView` 复制进模型，
  再写入每一条 `ActionCall.target`；调用方没有覆盖点。
- **单位不换算**。`legalUnit` 只把不合法的 capability 单位夹回品种默认值（perp/spot 只认
  `coin`/`quote`，hk 只认 `share`/`lot`，ashare 恒为 `lot`），数量不做乘除：A 股 `qty` 按「手」
  原样提交，港股按 capability 声明的 `share` 或 `lot` 提交。
- **市价单不带价格**。`ticketActionCall` 对 `type: 'market'` 完全不把 `price` 放进 `args`，
  `Ticket` 也把 `price` 传成 `undefined`——上一次限价单留下的数字泄不进市价单。
- **校验顺序固定**：`missing-instrument` → `unsupported-type` → `bad-qty` → `lot-size` →
  `missing-price` → `bad-price` → `price-limit` → `tp-sl-not-supported` → `bad-tp-sl`，只返回第一个失败。
- **数字文法只有 `/^\d+(\.\d+)?$/`**：负数、科学计数法、`1,000`、`.5` 都算格式错。摘要里
  订单价值的千分位只影响显示，不影响校验。
- **整手规则**：`share` 单位必须整数且是 `lotSize` 的整数倍；`lot` 单位必须整数，且要么小于一手、
  要么是整手倍数（A 股 `qty: '150'` 报 `lot-size`，不四舍五入）。`coin`/`quote` 只要求正数。
- **涨跌停只在 capability 同时给出可解析的 `up`/`down` 时生效**；缺失就放行。
- **TP/SL 以 capability 为准**：`supportsTpSl: false` 时 `Ticket` 把开关画成禁用，
  `validateTicket` 自己也会返回 `tp-sl-not-supported`——不能只靠 UI 禁用。
- **模型是冻结的**（`Object.freeze`，含 `instruments`、`orderTypes`、`priceLimit`）：换标的就换模型，
  不要就地改。
- **盘口不排序**。`OrderBook` 把 `ask` 的最后一行当最优卖、`bid` 的第一行当最优买，两边各取
  `maxLevels`（默认 5）条；所以传入的 asks 必须价格递增、bids 递减，否则中价与价差是错的。
- **没有盘口就画空态**（「暂无盘口」），不编价格。`loadBook` 失败折叠成 `[]`，所以「拉不到」
  与「真没有」在界面上是同一句话。
- **样式只有一份**：`ensureTicketStyles` 每个 `Document` 只插一个
  `<style data-dsh-invest-executor="ticket">`，disposer 幂等；CSS 里每个顶层选择器都以
  `.dsh-invest-ticket` 开头，响应式只走 `@container`（560px / 380px 两档），没有视口 media query。
- **盘口恒在提交按钮之后**：DOM 顺序如此（桌面是右列，`≤560px` 单列时落到下方），
  `tests/order-book.spec.tsx` 钉住这个顺序。盘口标题带标的与计价币，行内不再重复单位；
  数量单位取自标的 base（`BTC/USDT` → `BTC`），只影响显示。价格统一补到至少一位小数并带千分位，
  中价/价差同一套格式；买/卖占比下面还有一条 3px 的双色比例条。
- **深度条上下相连**：asks/bids 的每行 `flex: 1`、无内外边距，柱子从行顶铺到行底，相邻两根之间没有空白；
  盘口重取时柱子宽度用 `.36s` 过渡衔接，价格/数量变化用一次 `.22s` 淡入，`prefers-reduced-motion` 下全部关闭。
- **快捷金额只在限价、perp/spot 且价格 > 0 时出现**：按金额/价格算 base 数量，向下取 6 位小数；
  金额按钮用计价币符号（USDT → `$`）。
- **变体注册是进程级 `Map`**：同键重复注册抛 `duplicate-ticket-variant`，disposer 幂等；
  `resolveTicketVariant` 先精确 `kind`、其次该 plugin 的 `kind` 缺省通配、最后 `undefined`
  （调用方回退通用 `Ticket`）。这个包不提供清空整表的入口。

## 已知限制与后续

- **文案在 `src/i18nZh.ts` / `i18nEn.ts`**（key 以 `executor.` 开头）。单位、品种、方向、错误提示、
  盘口空态都走 `t`；组件接受 `t?: Translate`，缺省用本包中文文案。`locale/*.json` 仍只是包元数据
  （`meta.title` / `meta.description`），不参与渲染。
- **摘要有四行**：订单价值、当前仓位、执行器、模式。保证金、预估强平、手续费、TIF、杠杆
  仍未投影；`reduceOnly` 已经是 `supportsReduceOnly` 声明的开关（永续默认开、其它品种默认没有），
  会随 `ticketActionCall` 进 `args`。
- **票脚是 sticky 的**：摘要、错误与主按钮包在 `.dsh-invest-ticket-footer`，粘在 dock 的滚动视口底部；
  盘口仍然在 DOM 里排在提交之后（桌面右列）。
- **订单类型只有 `market` / `limit`**。capability 里其它取值在建模时被静默过滤掉而不是报错，
  所以「该执行器只支持高级单」在界面上表现为只剩两个按钮。
- **双击的第二下靠调用方挡**。`Ticket` 内部不记「正在提交」，`disabled` 是唯一机制；
  父组件既不传它、也不在 `onSubmit` 之后立刻禁用，就可能拿到两次 `onSubmit`。
- **盘口不轮询**：`loadBook` 只在标的/挂载变化时取一次 HTTP 首屏，后续更新走 `subscribeBook`（核心接图表详情面板同一条 `/dsh-invest/detail/ws` 的 depth）；订阅缺席时保留 HTTP 快照。
- **一旦 `loadBook` 返回过结果，`props.book` 就不再被使用**，只有 `loadBook` 缺席或标的为空时
  才回落到它。

## 开发

```bash
pnpm --filter dsh-invest-executor-ticket exec tsc --noEmit -p tsconfig.json
pnpm --filter dsh-invest-executor-ticket exec tsc --noEmit -p tsconfig.tests.json
pnpm --filter dsh-invest-executor-ticket exec vitest run
```

- spec：[`docs/invest/index.html`](../../../docs/invest/index.html) §5.5（product ticket matrix）、
  §5.6（响应式与盘口落位）、§11.2 的 I7 / I10（分账与 1 executor = 1 account）
- plan：[`2026-11-21-invest-executor-11-client-ticket.md`](../../../docs/superpowers/plans/2026-11-21-invest-executor-11-client-ticket.md)
- 相邻包：上层容器 [`dsh-invest-executor-session-ui`](../dsh-invest-executor-session-ui)、
  类型来源 [`dsh-invest-executor-api`](../../api/dsh-invest-executor-api)、
  浏览器半装配 [`dsh-invest`](../../dsh-invest)
