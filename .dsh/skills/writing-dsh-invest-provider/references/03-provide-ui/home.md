# 首页：tab 与卡片

首页是 dsh-invest 里**唯一**给下游开内容口子的应用插件。它自己画页面，不用宿主的渲染席位；
下游注册的是**席位条目**，首页读**席位账本**自行渲染。

分册：`<skill_dir>/references/03-provide-ui/README.md`（总表）、
`<skill_dir>/references/03-provide-ui/data-in-ui.md`（取数）、`<skill_dir>/references/03-provide-ui/instrument-detail.md`（详情页）。

## 1 · 首页怎么工作

- 首页在 `shell.overlay` 里放一个**画 `null`** 的条目，只把子席位写进 `children` 表。
- 内建发现 tab（order 30）与热榜 tab（order 40）由首页自己注册，`priority: -1`。
- 读账本的规则三处共用：**同位置取 `priority` 最小的一条；相同 priority 取先注册的**。`id` 重复也按这条遮蔽。
- 读不出组件的条目（`component` 不是函数/对象）在入口就被丢掉；list 席位还要求非空 `id`。

五个席位（原热榜的 `hotboard` / `hotboard.cards` 两个席位已下线，别再往里注册）：

| 席位名 | kind | 谁声明 | 你往里放什么 |
|---|---|---|---|
| `dsh-invest-home.tabs` | list | **核心**（投资 tab 正文的 `children`） | 一个 tab（组件 + 标题 + 顺序） |
| `dsh-invest-home.discover` | single | 首页的发现 tab 条目 | 整页替换发现面（默认面 priority 1000） |
| `dsh-invest-home.cards` | list | 首页的默认发现面条目 | 一张卡片的**组件**（id 与宿主元数据对齐） |
| `dsh-invest-home.card-details` | list | 首页挂在 `shell.overlay` 的空条目 | 卡片详情组件 |
| `dsh-invest-home.rankings` | list | 首页的热榜 tab 条目 | 一条榜：描述符挂在组件 `.ranking` 上 |

⚠️ **先声明后注册**：宿主的席位系统要求席位已声明，`slots.register` 才不抛。所以一律用
`ctx.slots.inject(NAME, () => ctx.slots.register(...))`，不要直接 `register`。

## 2 · 注册一个 tab

真实先例：viben 的「关注 / 推荐」。

```tsx
import { createElement } from 'react';
import type { HomeTabsSlotName, InvestHomeTabProps } from 'dsh-invest-home/client/service';

// t 是你自己的翻译函数（ctx.locale.bind 或本地字典回退），首页不传 t。

export const inject = ['slots'];

// 类型钉住字面量：首页改名时 typecheck 当场红
const HOME_TABS_SLOT: HomeTabsSlotName = 'dsh-invest-home.tabs';

export function apply(ctx: ClientCtx): void {
  ctx.effect(() => ctx.slots!.inject(HOME_TABS_SLOT, () => {
    try {
      return ctx.slots!.register({
        name: HOME_TABS_SLOT,
        id: 'acme:feed',        // 稳定 id；见下
        order: 10,              // 升序；内建发现 30、热榜 40
        label: () => t('acme.feed'),   // thunk 才跟随语言
      }, FeedTab);
    } catch (error) {
      console.warn(`[acme] 首页 tab 注册被拒：${String(error)}`);
      return undefined;
    }
  }), 'acme:home-tab');
}

function FeedTab(props: InvestHomeTabProps) {
  // props.active 为假时停掉订阅/定时器
  return createElement(Feed, { active: props.active, locale: props.locale });
}
```

规则：

| 字段 | 语义 |
|---|---|
| `id` | **没有命名空间校验**。内建与 viben 用裸 slug（`discover` / `following`）；建议用 `<plugin>:<local>` 避免跨插件撞名 —— 撞了按 priority 决定谁赢 |
| `priority` | 缺省 0。同 id 取**最小**；内建发现/热榜是 **-1**，想覆盖得 `<= -2` |
| `order` | 升序，缺省 0。`order` 缺省会排到最前面，甚至成为默认落点 |
| `label` | 字符串或 thunk；thunk 抛错会**回退成 id**（不是空标题） |
| 组件 props | `InvestHomeTabProps`：`locale?` / `active` / `warm?` / `sessionId?` / `workspace?` / `renderSlot?` / `search` / `onSignIn?` |

`search` 目前**恒为空串**（首页的搜索改成了模态浮层）：按它过滤当前 tab 的代码不会被触发。

### 2.1 tab 里怎么取数

首页**不传数据端口**。要取数只有三条路：

1. **自己的 host 路由**（viben 的做法）：host 半注册 `/dsh-invest-<plugin>` 前缀，客户端
   同源相对路径 `fetch`，结果用判别联合 `{ ok: true } | { ok: false, code, status }`。

2. **`invest.data`**：在 `apply` 时 `ctx.inject(['invest'])` 闭包进来，传给你的组件；
   只能订阅 dataset / scene，**没有一次性读**。
3. **`invest.quotes`**：一批标的的现价，同样闭包（`subscribe` 可能返回 `undefined`）。

**没有 `ctx.market`** —— dsh-invest 没有这个服务。要 bars 只能在详情页插槽或图表接缝里拿
`ctx.market`（`MarketApi`），或在 host 半自己取数。

打开标的详情与压页面栈也要闭包：

```ts
let openInstrument: ((id: string, template?: string, name?: string) => void) | undefined;
ctx.inject(['invest'], (injected) => {
  const invest = injected.get('invest') as InvestWorkbenchServiceLike;
  openInstrument = (id, template, name) => {
    if (!invest.openInstrument(id, template, name)) invest.instrumentDetail?.open({ instrumentId: id });
  };
  return () => { openInstrument = undefined; };
});
```

## 3 · 注册一张发现页卡片（两半）

卡片是**两处注册按同一个 id 对齐**：宿主半写元数据，浏览器半写组件。缺任何一半，
界面上都不会出现这张卡。

### 3.1 宿主半：元数据

```ts
import type { HomeCardRegistration } from 'dsh-invest-home';

interface HomeCardsFace { register(card: HomeCardRegistration): () => void }

ctx.inject(['investHomeCards'], (injected) => {
  const cards = injected.get('investHomeCards') as HomeCardsFace | undefined;
  if (cards === undefined || typeof cards.register !== 'function') return;
  return ctx.effect(() => cards.register({
    id: 'acme:hot-stocks',                     // 与浏览器半同 id，<plugin>:<local>
    name: { zh: '热门股票', en: 'Hot stocks' }, // 必填：点开详情时直接读 card.name.zh
    description: { zh: '…', en: '…' },
    source: { zh: 'Acme', en: 'Acme' },        // 可选：来源标注
    defaultSpan: 1,                            // 1 | 2
    dataset: { id: 'acme:hot-stocks' },        // 数据来源；见 §3.2
    target: { kind: 'detail' },                // 见 §3.4
  }), 'acme:home-card');
});
```

⚠️ `investHomeCards` 是首页的 host 服务，**不在 `InvestSeam` 上**：要用 `ctx.inject`
（`InvestHostCtx` 没有这个方法，真实包用一个更宽的本地 `HostCtx`）。

字段全集（`HomeCardRegistration`）：

| 字段 | 说明 |
|---|---|
| `id` | `<plugin>:<local>`；**同 id 只能注册一次**，重复抛错 |
| `board` | 缺省发现页；旧热榜面的 `'hotboard'` 已不再有界面声明 |
| `name` / `description` | `LocalizedText`（中英都必填）。`name` 漏写不会在注册期报错，但点开标题时会抛 TypeError（`card.name.zh` 无可选链） |
| `source` | 来源标注，可省 |
| `defaultOrder` / `defaultSpan` | 覆盖 seed 的默认顺序/跨度；新 id 按注册顺序追加 |
| `dataset` | `{ id, params? }`；声明后 dataset 未注册 → 卡片 `available:false, reason:'dataset-missing'` |
| `target` | 整卡点击目标，见 §3.4；不写 = 不可点 |

### 3.2 数据：容器替你订阅

卡片组件**不取数**。默认容器按 `card.dataset` 用 `ctx.invest.data` 订阅，把结果折成
`HomeCardData` 交给你：

```ts
type HomeCardData =
  | { status: 'static' }                                   // 没有 dataset
  | { status: 'loading' }
  | { status: 'ready'; value: unknown; asOf: number; stale?: true; cached?: true }
  | { status: 'empty' }
  | { status: 'error'; code: string; message: string; retry: () => void };
```

容器负责：可见性/一屏预取（`IntersectionObserver`）、300ms 挂载防抖、10s 首帧超时、
`stale` 阈值（`3 × 有效刷新间隔`，地板 15s）、快照缓存（`cached`）。你要做的是：
**`ready` 画内容、`empty` 画空态、`error` 画重试、`stale` 标旧、`cached` 说明是上次看到的**。

### 3.3 浏览器半：组件

```tsx
import type {
  HomeCardDetailsSlotName,
  HomeCardsSlotName,
  HomeCardProps,
} from 'dsh-invest-home/client/service';

const HOME_CARDS_SLOT: HomeCardsSlotName = 'dsh-invest-home.cards';
const HOME_CARD_DETAILS_SLOT: HomeCardDetailsSlotName = 'dsh-invest-home.card-details';

ctx.effect(() => ctx.slots!.inject(HOME_CARDS_SLOT, () =>
  ctx.slots!.register({ name: HOME_CARDS_SLOT, id: 'acme:hot-stocks' }, HotStocksCard),
), 'acme:card');

ctx.effect(() => ctx.slots!.inject(HOME_CARD_DETAILS_SLOT, () =>
  ctx.slots!.register({ name: HOME_CARD_DETAILS_SLOT, id: 'acme:hot-stocks' }, HotStocksDetail),
), 'acme:card-detail');
```

- `HomeCardProps`：
  `id` / `locale?` / `sessionId?` / `workspace?` / `active` / `card`（视图：含 `available` / `span` /
  `position` / `minIntervalMs`）/ `data` / `open()` / `openInstrument(id, template?, name?)` /
  `openPage(id)`。
- 组件只画 **body**；外框（标题、点击、状态点、拖拽把手）归容器。
- **id 写错一个字符**的表现是「卡片一直显示组件未加载」——两边只存一份 id 常量。
- `HomeCardDetailProps`：
  `card` / `locale?` / `sessionId?` / `workspace?` / `data`（与卡片同一份视图）/ `close()` /
  `openInstrument` / `openPage`。

### 3.4 点击目标（`target`）

```ts
type HomeCardTarget =
  | { kind: 'detail' }                                       // 有详情组件就进详情页
  | { kind: 'instrument'; instrumentId: string; template?: string; name?: string }
  | { kind: 'page'; pageId: string }                         // 一级导航页
  | { kind: 'stack'; pageKind: string; params?: unknown; title?: string | (() => string) };
```

`stack` 压进核心的**页面栈**：`pageKind` 必须是你自己 `pages.register` 过的 kind，否则
`open` 抛错。详见 `<skill_dir>/references/03-provide-ui/pages.md` §2。

### 3.5 真实先例与一个反例

| 先例 | 说明 |
|---|---|
| 东财 15 卡 / 14 详情 | 最全：元数据 + 组件 + 详情 + dataset |
| 腾讯 2 卡 | 演示「注册时换 dataset id 不继承 seed 的 params」 |
| 卡片数据来自别家 provider | 腾讯「全球机会」用 `sina:global` —— dataset 归属与卡片归属可以不同包 |

⚠️ **viben 的 `viben:today` 卡片没有接线**：组件文件在，但 `apply` 只注册账号协议与
两个 tab，没有 `investHomeCards` 注入。别把它当卡片先例。

## 4 · 热榜：分类榜单席位

热榜 tab（id `hot`，order 40）是一个分类榜单页，不再是卡片网格。原热榜的三张卡
（同花顺热榜 / 全市场龙虎榜 / 东财人气榜）留在发现面当预告；旧 `home:hot` 整页已退役。

### 4.1 一条榜

席位 `dsh-invest-home.rankings`（list），**一条榜一个条目**。描述符挂在注册组件的
`.ranking` 上：宿主的 list 席位只保留 `options` 的 `id / order / priority`，其余字段
注册时被丢掉；`label` 只收 string/thunk，所以双语文案也在描述符里。

```tsx
import type {
  HomeRankingsSlotName,
  RankingPanelComponent,
  RankingPanelProps,
} from 'dsh-invest-home/client/service';

const SLOT: HomeRankingsSlotName = 'dsh-invest-home.rankings';

const entry = {
  id: 'acme:limit-up',
  label: { zh: '涨停', en: 'Limit up' },
  order: 40,
  category: 'a-share',                    // 已知类目见下文
  dataset: { id: 'acme:limit-up', params: { limit: 100 } },
  itemsPath: 'rows',
  row: { idPath: 'ticker', namePath: 'name', codePath: 'ticker', subtitlePath: 'reason' },
  columns: [
    { key: 'changePct', label: { zh: '涨跌', en: 'Change' }, path: 'changePct', kind: 'percent', tone: 'change' },
    { key: 'streak', label: { zh: '连板', en: 'Streak' }, path: 'streak', kind: 'integer', tier: 'secondary' },
  ],
  instrumentOf: (row) => ({ id: `acme.stock:${String(row['ticker'])}`, name: String(row['name']) }),
} as const;

const Panel: RankingPanelComponent = Object.assign(
  (props: RankingPanelProps) => props.renderDefault(),
  { ranking: entry },
);

ctx.effect(() => ctx.slots.inject(SLOT, () => ctx.slots.register({
  name: SLOT, id: entry.id, order: entry.order,
}, Panel)), 'acme:ranking');
```

- 列 `kind`：`price` / `percent` / `money` / `integer` / `delta` / `text`；`tier` 控制
  窄容器下是否隐藏。
- `normalize` 在取列之前跑；`sort` 是客户端排序；`unavailablePath` + `section` 区分
  「这组没取到」与「真的没数据」。
- 数据行为（预取、分段渲染、状态、重试）由首页统一做，插件不要在面板里再订阅一次。
- 内置类目：`a-share` / `sector` / `etf` / `convertible` / `futures` / `hk` / `us` /
  `index` / `crypto` / `commodity` / `global`。新类目仍随条目带 `categoryLabel` +
  `categoryOrder`。
- **场景优先**：`dataset` 可写 `{ id, scene, params, sceneParams }`；首页宿主在半边声明
  场景并把解析后的 `resolved` 下发。想让别人也能供这条榜，优先走场景，不要只写死
  dataset。下游新榜的宿主元数据用 `ctx.investHomeRankings.register({ id, category,
  label, itemsPath, dataset, order? })`，客户端条目照旧走席位。
- **缓存自动做**：首页按解析后的 identity + 规范化参数把每一帧写宿主 SQLite；打开/
  切换先画缓存。插件不要在面板里再读缓存或轮询。
- 完整描述符见 `dsh-invest-home/client/service` 里与排行相关的类型。
## 5 · 整页替换一个面

```ts
ctx.effect(() => ctx.slots!.inject('dsh-invest-home.discover', () =>
  ctx.slots!.register(
    { name: 'dsh-invest-home.discover', priority: 0, id: 'acme:feed' },  // 必须 < 1000
    MyDiscoverSurface,
  ),
), 'acme:surface');
```

- 默认面是 priority **1000** 的兜底条目；`== 1000` 会被首页自己的兜底挡住，必须更小。
- 替换面收到 `DiscoverSurfaceProps`：
  `board?` / `cardsSlot?` / `active` / `locale?` / `sessionId?` / `workspace?` / `data` /
  `openCardDetail` / `openInstrument` / `openPage` …；**不收** `config` / `components` /
  `detailIds` / `onSaveLayout` / `renderSlot`（那几项只给默认面）。
- 替换面抛错由 `SurfaceBoundary` 接住并回退默认面；发现页另有 `?dsh-invest-home=default`
  逃生口。
- 没有第三方先例，接口在但未经实战。

## 6 · 布局：读、写、订阅

- 布局的唯一写路径：`ctx.investHome.saveLayout(patch)`（浏览器）或
  `PUT /dsh-invest-home/layout`（本机）。host 侧对应 `ctx.investHomeCards.setLayout`。
- **`patch.order` 必须是目录的完整排列**（seed + 注册 id 各出现一次，含禁用的）；
  少一个、重复、未知 id 都是 `bad-args`。`cards` 补丁的键只能是目录 id。
- 缺省 `board` 是 `discover`；`'hotboard'` 仍被宿主接受但已没有界面消费它（旧布局行原地保留）。
- `subscribeLayout(listener)` **只通知变化、不带 board、也没有配套的 `readLayout`**。
  要读布局就订阅控制 dataset `dsh-invest-home:layout`（`params.board` 区分两个面），
  或退到 host 半的 `ctx.investHomeCards.readLayout`。
- 布局与卡片目录的 DB 在 `$DSH_HOME/invest/home/home.sqlite`；`GET /dsh-invest-home/layout`
  只是诊断口。

## 7 · 坑

1. **list 席位条目缺 `component` 会被静默丢弃**：`register` 不抛，tab/卡片永不出现。
2. **`label` thunk 抛错回退成 id**，不是空标题。
3. **priority 越小越优先**；内建 tab 是 -1，`order` 缺省会排到最前。
4. **默认面靠 `priority === 1000` 识别，不靠「没有 id」**。
5. **卡片的元数据不能在席位 `options` 里写**：读取方只认 `id`/`priority`/`label`/`order`；
   标题、dataset、target 必须进 host 的 `investHomeCards.register`。
6. **`dsh-invest-home.tabs` 由核心声明**。核心声明失败时首页读到空账本 → 显示「还没有
   内容来源」，插件侧毫无异常。
7. **默认发现面注册失败 → 下游卡片组件永远注册不进来**（它的 `children` 没被声明），
   只有一句 warn。
8. **卡片 id 不能当标的 id 打开**：两者同形但语义不同，首页明确不猜。
9. **`renderSlot` 不透传给替换面**：替换面要自己按组件账本画卡槽（或别画）。

## 8 · 验证

```ts
// 单测：注册 tab → 渲染首页 → 断言 tablist 里有这一项、点击后正文出现
slots.register({ name: 'dsh-invest-home.tabs', id: 'acme:feed', order: 10, label: () => 'Acme' }, FeedTab);

// 卡片：两半都注册 → 断言卡片标题与 dataset 数据出现；dataset 缺失时断言占位文案
```

真实页面：打开投资面板 → 首页 → 切到你的 tab / 找到你的卡片 → 断言真实文本与数字 →
截图自己看过（步骤见 `<skill_dir>/references/08-testing.md` §4）。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
