# dsh-invest-home

**首页**：DSH 投资 tab 里的第一个一级页面（`home`，`order: 0`）。

第一行是**登录头像 / 横跨中间的搜索输入框 / 消息**；第二行是一条可被下游插件注入的 **tablist**；
下面是当前 tab 的详情。左右滑动切换 tab，上下滚动时 tablist 粘滞在顶部，头部按
滚动距离做视差与淡出。

首页自己**不认任何具体内容**：关注 / 推荐由 provider 注册进来
（例如 [`dsh-invest-provider-viben`](../../integrations/dsh-invest-provider-viben)）；
首页**内建**的「发现」tab 是一张卡片面：期望目录 + 宿主 join + 布局持久化 + 自定义
弹窗 + masonry 容器。载荷契约共享的通用卡由首页自己画（组件、详情、样式都在本包），
数据源插件只供数据；载荷是 provider 私有口径的卡仍由 provider 注册（宿主侧元数据 +
浏览器侧组件）。
「热榜」tab 是一个**分类榜单页**：A 股 / 板块 / ETF / 可转债 / 期货 / 港股 / 美股 /
指数 / 加密 / 黄金商品 / 全球，每条榜一次读完整、滚到底自动加载到全部；榜单由
`dsh-invest-home.rankings` 席位注入，宿主按场景解析来源并把快照缓存到 SQLite。
「引导」tab 讲的是用 DSH 创造模式给投资面板加页面：三步操作 + 五条可整段复制的
示例提示词，主按钮直接开一个创造模式任务。

## 运行

```bash
pnpm install
pnpm --filter dsh-invest-home run check:all   # build + typecheck + verify + verify:plugin + test
pnpm dev:register                             # 把核心与子插件注册进 profile（见根 README）
pnpm dev:web                                  # 重启 dsh web
```

## 首页结构

| 区域 | 是什么 | 谁提供 |
|---|---|---|
| 头部 | 登录头像 / 搜索输入框 / 消息（同一行） | 首页自己 |
| tablist | `dsh-invest-home.tabs` 席位里的条目 | provider 注册，首页画 |
| 发现 tab（order 30） | masonry 卡片网格 + 卡片详情栈 + 自定义布局 | **首页内建**（priority `-1`），卡片由数据源插件注册 |
| 热榜 tab（order 40） | 二级类目 tablist + 类目内榜单 chips + 通用列表 | **首页内建**（priority `-1`），榜单由数据源插件注册 |
| 引导 tab（order 50） | 创造模式的三步操作 + 五条示例提示词 + 「在创造模式里新建任务」 | **首页内建**（priority `-1`） |
| 关注 / 推荐（order 10 / 20） | provider 自己的面板 | Viben 等 provider |

## 发现页（0.2.0）

### 十张真卡 + 0 个占位

内建发现 tab 的目录由首页的**期望目录**（`src/shared/catalog.ts`）给出 10 个位置，
随本版全部交付真数据：九张的组件在首页（今天炒什么 / 热门股票 / 热门板块 / 涨停聚焦 /
主力资金 / 成交趋势 / 全球机会 / 财经日历 / 热榜），一张仍由东财画（数据中心，静态
入口）；行情数据按场景从东财、新浪、腾讯、同花顺里选：

- **今天炒什么**（`dsh-invest-home:today`，双列）：要闻的导语 + 快读列表，
  数据订阅 `home:today` 场景（`eastmoney:headlines` 主源、`sina:news-roll` 第二源）；
  卡片与详情都在首页，标题有原文地址时直接开新标签页；
- **热门股票**（`eastmoney:hot-stocks`）：涨幅榜，带成交额与代码；
- **热门板块**（`eastmoney:hot-sectors`）：行业板块涨幅、领涨股、主力净流入；
- **涨停聚焦**（`eastmoney:limit-up`）：涨停池，带首封时间、连板与原因；
- **主力资金**（`eastmoney:capital-flow`）：主力净流入榜，带表头、列与表头对齐；底部「查看更多」与整卡点击进详情，行内点击进标的详情；
- **成交趋势**（`dsh-invest-home:turnover`，双列）：近 30 个交易日两市成交额（沪 + 深）
  的柱状走势 + 最新成交额/日期；详情是放大图与逐日列表。数据来自 `home:turnover`
  场景（腾讯日线主源、东财第二源）；
- **全球机会**（`dsh-invest-home:global`，双列）：上证 / 恒生 / 纳指 / 韩综 / 日经 /
  布伦特 / 纽约金七个资产的最新价 + 涨跌；详情是八列表（多出今开/最高/最低/
  行情时间）。数据订阅 `market:global` 场景（新浪主源、腾讯第二源）；没有标的行，
  整卡点击进详情；
- **财经日历**（`eastmoney:calendar`，双列）：重要财经事件与数据发布，带重要度、
  地区与公布值/预期/前值，整卡点击进详情；
- **并购重组**（`eastmoney:ma`，双列）：最近披露的并购事件，带交易标的/买方/进展/
  金额，整卡点击进详情（并购标的未必上市，没有行内标的动作）；
- **数据中心**（`eastmoney:data-center`）：**静态入口**，没有 dataset；卡片 body 画
  公告/研报/数据/资讯四个入口，每个入口与整卡标题都切到行情页（`market`，由
  `dsh-invest-market` 注册），没有详情组件。

0 个占位位置。没有数据源插件时，首页仍按 seed 画「待安装数据源 + 需要安装哪个
插件」；数据源注册了但客户端卡片没跟上时显示「卡片组件未加载」——那是「插件没装/
版本不匹配」的降级，不是本版留了空位。

### 卡片 = 宿主元数据 + 浏览器组件

两半按同一个 id（`<plugin>:<local>`）对齐，写错一个字的表现是「装了但卡片一直
显示组件未加载」，所以 id 只存一份。卡片有两种归属：

- **通用卡**（`src/shared/catalog.ts` 里有 seed 的那些）：首页注册元数据、画组件、
  持有详情，provider 只把 dataset 绑到场景上。换源不改界面。
- **provider 私有口径的卡**（东财的并购重组、龙虎榜等）：provider 两边都注册。

provider 注册私有卡时只写 seed 没有的东西（`target`、`dataset`），标题与说明可以省 ——
注册项缺这两项时按 seed 的文案合成：

```ts
// host 半：注册卡片元数据（dataset / 打开目标；名字沿用 seed）
ctx.inject(['investHomeCards'], (injected) => {
  const cards = injected.get('investHomeCards') as InvestHomeCardsService;
  return cards.register({ local: 'ma', dataset: { id: 'eastmoney:ma' }, target: { kind: 'detail' } });
});

// 浏览器半：注册卡片 body 与详情组件（只 import type 首页的契约）
ctx.effect(() => ctx.slots.inject('dsh-invest-home.cards', () => ctx.slots.register({
  name: 'dsh-invest-home.cards',
  id: 'dsh-invest-provider-eastmoney:ma',
}, MaCard)), 'eastmoney: ma card');
```

卡片组件只画 **body**：标题、状态点、整卡点击、拖拽把手都在首页的 `CardFrame` 里，
每张卡的可达性行为只有一份实现。组件收到的是五态数据视图
（`HomeCardData`：`static` / `loading` / `ready` / `empty` / `error`，`ready` 可能带
`stale` / `cached`），**没有**自己的轮询 —— 数据只从页面的唯一 WS 推送；`cached`
只表示「这一帧来自宿主快照缓存」，WS 首帧到达后消失。

可用性由**宿主**算，不由组件猜：没装 provider 是 `no-provider`，声明了 dataset 但
没有注册是 `dataset-missing`。所以「装了数据源但没装首页卡片组件」与「没装数据源」
在界面上是两句不同的话。

### 布局

发现页的布局是**全局文件**（`$DSH_HOME/invest/home/home.sqlite`，跨工作区共享），
不是宿主的 domain，也不在浏览器 localStorage：

- 每张卡是一行 `{ id, enabled, span }`，数组顺序就是显示顺序；
- 写入带 `baseRevision` 的乐观并发检查，冲突回 409 且**不清**用户弹窗里的草稿；
- 页面读布局只走核心的控制 dataset `dsh-invest-home:layout`（WS 推送、无 5s 地板、
  无读缓存），不 GET、不轮询；写只有一次 `PUT /dsh-invest-home/layout`，
  `POST /dsh-invest-home/reset` 恢复默认。`GET /dsh-invest-home/layout` 与
  `/health` 只给诊断/curl；
- 卡片**数据快照**走核心的 dataset 缓存：宿主 `$DSH_HOME/invest/cache/datasets.sqlite`
  与浏览器 IndexedDB `dsh-invest:datasets`。页面启动时先画出上次那一份（带
  `cached`/`stale`），WS 首帧到了就地覆盖；读不到只是晚一拍出数，不影响订阅；
- **拖拽**走卡片把手（pointer 手势），保存时把可见卡的新顺序摊回完整目录顺序；
  禁用卡没参与拖拽，占住原位置。把手的键盘等价物是「打开自定义弹窗」。

「自定义首页」弹窗（宿主 `Modal`）可以调顺序、开关、单/双列，保存发**完整 order**
+ 用户真的改过的 per-card 补丁 + 保存那一刻的 `baseRevision`；读不到布局时整份
只读，把默认值画成「当前布局」是在告诉用户一个还没读到的答案。

### 卡片详情栈

点卡片标题进**发现 tab 里的栈**（不是浮窗、也不是一级页）：同一内容区换成详情，
返回回到原来的滚动位置与焦点。打开顺序是固定的：

1. 卡片注册了详情组件（`dsh-invest-home.card-details`，同 id）→ 进栈；
2. 否则卡的 `target.kind === 'instrument'` → 核心的标的详情；
3. `target.kind === 'page'` → 一级导航页；
4. 都没有 → 标题画成 `<h3>`，不做「可点但没反应」的假按钮。

栈归**发现面外壳**而不是默认容器：替换面调同一个 `openCardDetail`，行为不随版式变。
`Esc` 只关栈顶，pop 后焦点还给打开它的控件。

### 搜索

头部的搜索是一个**夹在头像与消息之间、横跨中间的输入框样式按钮**（它自己不接收输入）。
点击时按**视口宽度**分面，判定只做一次、resize 不会换掉已经打开的面：

- **宽屏（≥ 640px）**：打开核心的通用 **symbol search 弹窗**；与自选页「添加标的」
  是同一份 `SymbolSearchPanel`（搜索、市场 tab、venue 筛选、交易所列表与价格）。
- **窄屏（< 640px）**：压核心页面栈的 `symbol-search` 整页（`openSymbolSearchSurface`），
  正文嵌同一个面板的 `panel` 模式；搜索框就是页头，左侧是返回键，不再有「搜索标的」
  标题；Esc / 返回手势 / 浏览器后退都退栈。选中标的后详情页替换搜索页（过渡页），
  不会把详情压在搜索页上、也不会刚打开就把详情退掉。
- 市场 tab 由当前数据源打平生成（A 股 / 港股 / 美股 / ETF / 加密…），始终单行、
  横向滑动；右侧是 **venue 单选 + 全部市场**，选中后只向服务端请求该源的目录。
- 首页用**单选模式**：点交易所行 → 打开标的详情并关闭弹窗/退栈；没有多选复选框、
  手动添加、自选星标与底栏添加按钮。
- 没有真实 logo 时按**类别**画图标（A 股 `A`、港股 `HK`、美股 `US`、ETF、加密…），
  不再拿代码首字当图标。
- **预测市场按事件聚合成一行**：左侧是 event 列表，右侧列出该 event 的 multi outcome（结果名 + 价格）；多选模式勾选 event 会选中它的全部 outcome。
- 股票行的主文案是**名称**，代码退到副行；副行单行省略。
- 同一只股票在不同源的代码形态会先规范化再聚合：`hk09988` / `09988` / `09988.HK` / `9988.HK` 归到 `hk:9988`，`000002` / `000002.SZ` 归到 `cn:000002`；市场 + 规范代码相同才算同一行。
- 多市场预测事件的右侧 outcome 用候选名（如 Alice / Bob），不是每个 market 的 Yes。
- 目录来自核心的 `/sources`、`/catalog/search`、`/data/:venue/symbols` 与
  `/catalog/warm`，会话/工作区头由核心的 `withSessionHeader()` 在请求时读。
- 老的 `ctx.investHome.registerSearch` 协议保留为下游兼容，但头部不再走那条浮层。

### 替换与逃生口

发现面是 `dsh-invest-home.discover` 席位（single，priority 最小者生效）。首页的默认
容器以 priority `1000` 注册；下游用更低的 priority 可以整页替换发现面，卸载后自动
回到默认面。`?dsh-invest-home=default` 是只在本次页面生命周期内生效的逃生口，不写盘。

## 热榜（分类榜单）

tab 名「热榜」，id `hot`，order 40。内容不再是卡片网格，而是一个**分类榜单页**：

- 二级 tablist：A 股 / 板块 / ETF / 可转债 / 期货 / 港股 / 美股 / 指数 / 加密 /
  黄金商品 / 全球；二级与类目内 chips 在放得下时水平居中，放不下时横向滚动；
- 每个类目下一条或多条榜（如 A 股的涨幅 / 人气 / 跌幅 / 主力净流入 / 主力净流出 /
  涨停 / 龙虎榜），多条时用 chips 切换；
- 每条榜一次读取 dataset 的完整载荷（不逐页订阅），首屏显示 20 行，滚到底自动补到
  全部；没有「加载更多」按钮，也没有第二层榜单详情页；
- 行是标的时整行可点，打开核心的标的详情（个股/ETF/可转债/港股/美股/指数/加密/板块）；
  期货合约没有单合约 venue，这些行保持静态；
- 只有当前可见的榜（首页 tab 活跃 + 类目选中 + 文档可见）才订阅；切走立即退订，
  切回来先画缓存；不可见的类目不做预取。
- 类目面板**懒挂载**：首屏只挂当前类目；点开新类目时先骨架，再命中 SQLite 缓存，
  最后由实时帧覆盖。访问过的类目保留在 DOM 里但不订阅。
- 类目条最右侧有「榜单显示设置」：可逐类目/逐榜隐藏，偏好存 localStorage；隐藏的
  类目不渲染，全部隐藏时仍保留齿轮入口和空态。
- 内置目录在 `src/shared/rankings.ts`。宿主把它投影成控制 dataset
  `dsh-invest-home:rankings`：每条榜带 `resolved`（场景或 dataset）、可用性与刷新
  下限；宿主优先选场景的候选源，没有候选才退回 dataset。下游可以只注册客户端
  条目，也可以用 `ctx.investHomeRankings.register` 补宿主元数据；
- `data.peek` 先同步取 store 的上一帧；没有才读宿主 SQLite 缓存（标「上次更新」）。
  缓存只写有行的帧；完整载荷缓存，参数含分页的 dataset 按页各存一条。
- 断线/上游重试时保留旧行并标「旧数据」，按 `minIntervalMs` 的 3×（地板 15s）本地
  标旧；重试走 `data.refresh`，不重开订阅。

发现页还保留三张原热榜卡（同花顺热榜 / 东财龙虎榜 / 东财人气榜）作为前 10 名预告；
发现页的热榜卡没有「查看更多」，旧 `home:hot` 整页已经退役。

## 引导（创造模式）

tab 名「引导」，id `guide`，order 50。这个 tab 不订阅任何 dataset，内容全部是本包
自己的双语正文（`src/client/guide/content.ts`）：

- **三步操作**：新建任务选创造模式 / 说清位置、内容与验收 / 装好回来检查；
- **五条示例提示词**：一级导航的复盘页、首页的公告标签页、发现页的持仓分布卡片、
  标的详情页的财务摘要页签，以及图表页的策略迭代循环（写 Pine 策略 → 回测 → 按结果改，
  带达标线、轮次上限与样本外验证）。每条都按「位置 + 内容 + 数据 + 验收」写，用户在原文上
  改一句就能交给创造模式；
- **两个动作**：主按钮把开场提示词交给创造模式；每条示例可以整段复制，也可以在
  创造模式里打开。提示词只预填进输入框，发送仍由用户确认；
- 新建任务走核心导出的 `startCreatorSession`（宿主 `uiWorkspace.startSession` +
  `agentPreset: 'cordis'`）。部署没有这个能力时，在按钮下方说明原因并给复制这条退路，
  按钮不伪装成可用。

## 对外契约
## 对外契约

### 1. tablist 席位 `dsh-invest-home.tabs`

一个 `list` 席位。下游插件在**自己的** `ctx.effect` 里注册条目：

```ts
ctx.effect(() => ctx.slots.inject('dsh-invest-home.tabs', () => ctx.slots.register({
  name: 'dsh-invest-home.tabs',
  id: 'following',        // 稳定 id：切页、诊断、去重都用它
  order: 10,              // 升序；平手保持注册顺序
  label: () => t('tab.following'),  // thunk 才会跟随语言
}, FollowingPanel)), 'viben: following tab');
```

面板组件收到
[`InvestHomeTabProps`](src/client/tab.ts)：`locale` / `active` / `sessionId` /
`workspace`。**没有** `t` —— 文案属于 provider 自己的字典，首页只传环境。

首页是**自己**画 tablist 的（原生 `role="tablist"` + pointer 手势），所以下游拿到
的是「往席位里注册」，而不是「让宿主画一个按钮」。

> 宿主的席位核心要求**先声明后注册**，而声明可以挂在任何一个条目的 `children` 表里：
> `dsh-invest-home.tabs` 由核心的投资 tab 正文条目声明；发现 tab 的条目声明
> `dsh-invest-home.discover`；热榜 tab 的条目声明 `dsh-invest-home.rankings`；
> 默认面声明自己的卡片 list 席位；`dsh-invest-home.card-details` 挂在
> `shell.overlay` 的空条目上。页面渲染仍然由首页接管。

五个席位：

| 席位 | 形状 | 下游注册什么 |
|---|---|---|
| `dsh-invest-home.discover` | single | 整页替换的发现面（priority 更低的赢） |
| `dsh-invest-home.cards` | list | 单卡组件，id = 卡 id |
| `dsh-invest-home.card-details` | list | 单卡详情组件，id = 卡 id |
| `dsh-invest-home.rankings` | list | 一条榜：描述符挂在组件 `.ranking` 上 |

### 2. 榜单席位 `dsh-invest-home.rankings`

一个 `list` 席位，**一条榜一个条目**。描述符挂在注册组件的 `.ranking` 上：宿主的
list 席位只保留 `options` 的 `id / order / priority`，其余字段注册时会被丢掉。

```ts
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
  category: 'a-share',                 // 已知类目；新类目带 categoryLabel/categoryOrder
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
  name: SLOT,
  id: entry.id,
  order: entry.order,
}, Panel)), 'acme:ranking');
```

- 列 `kind`：`price` / `percent` / `money` / `integer` / `delta` / `text`；`tier` 控制
  窄容器下是否隐藏。
- `normalize` 在取列之前跑（期货用它把 `close/prevSettle` 算成涨跌幅）；`sort` 在
  客户端排序；`unavailablePath` + `section` 区分「这组没取到」与「真的没数据」。
- 类目 id 见 `src/shared/rankings.ts`；新类目在条目里带 `categoryLabel` +
  `categoryOrder`。
- 数据行为由首页统一做：按可见性订阅、分段渲染、状态、重试；不要在自己的面板里再订阅一次。

### 3. 服务面 `ctx.investHome`



首页提供 `ctx.investHome`（旧名 `InvestHomeRegistry`，类型就是 `InvestHomeService`）：

```ts
interface InvestHomeService extends InvestHomeAccountRegistry {
  readonly features: readonly string[];   // cards / cardDetails / surfaces / rankings / search / layout
  subscribeLayout(listener: () => void): () => void;
  saveLayout(patch: HomeLayoutPatch): Promise<HomeLayoutSnapshot>;
  registerSearch(provider: InvestHomeSearchProvider): () => void;
  registerAccount(protocol: InvestHomeAccountProtocol): () => void;
}
```

**登录协议**：下游注册「登录态 + 认证面板（登录与注册）+ 退出」。头像点开的是
**宿主的 `Modal`**（portal 到 `body`、遮罩、只关最上层的 Esc、焦点归还都由宿主
负责），插件只提供面板内容：

```ts
ctx.inject(['investHome'], (injected) => {
  const home = injected.get('investHome') as InvestHomeService;
  return home.registerAccount({
    id: 'dsh-invest-ai',
    label: () => t('account.label'),
    getSnapshot: () => ({ status: 'anonymous' }),   // 引用要稳定
    subscribe: (listener) => store.subscribe(listener),
    AuthPanel: TokenPlanAuthPanel,                  // 登录表单(注册跳站点网页)
    signOut: () => store.logout(),
    refresh: () => store.refresh(true),
  });
});
```

状态四种：`loading` / `anonymous` / `authenticated` / `unavailable`。首页为**每一种**
都写了可断言的文案（不存在转圈到底）；`unavailable` 时若协议给了 `refresh`，面板里
会出现重试。

**布局**：`subscribeLayout` / `saveLayout` 给「不在发现页上但想读写布局」的插件
（例如 agent 动作的界面预览）；`features` 只增不减，消费方用 `includes()` 探测。

## 交互

- **切页**：点标签、方向键（`←` / `→` / `Home` / `End`）、左右滑动，三种入口同一个
  状态。手势在 `touch-action: pan-y` 下只接管横向，纵向留给根节点滚动 —— 翻页器**不是**
  第二个滚动容器。
- **粘滞 + 视差**：`tablist` 是 `position: sticky; top: 0`；头部内容按 `0.35×`、光晕按
  `0.18×` 跟随滚动，并在 64px 内淡出。滚动处理器只写 CSS 变量与 `data-scrolled`，
  不触发 React 重渲染。
- **默认落点**：提供方用 `ctx.investHome.setDefaultTab('discover')` 提名初始 tab；首页
  不认识 tab 名，没有提名时退回注册顺序第一项。
- **发现页的落点**：布局控制 dataset 还没有快照（首帧之前，或 WS 被代理拦掉）时
  **先画 seed 默认布局**（10 张卡按「待安装数据源」画，末尾仍可打开自定义弹窗，但没有
  写入口、整份只读），并在网格上方说明「正在同步布局，先显示默认布局」/「布局同步
  不可用，显示默认布局」。默认布局不是假数据：它说的是「布局还没到」，不是「你的布局
  长这样」；占位只留给「连默认面都没有注册」这一种情况。
- **搜索**：见上文；`Cancel`/`Esc`/关闭键都退出，切 tab 不保留浮层。
- **消息**：调用核心 `openOutbox()` 把 `invest:outbox` 页压进宿主页面栈；不再把 tab 条推下去。
- **未登录的关注流**：卡片里直接给「登录」按钮（`onSignIn`），点了打开账号弹窗。
- **窄屏**：容器查询只改间距；触屏下输入框 16px、触控目标 ≥40px，hover 只在
  `(hover: hover)` 下生效。发现页的 masonry 在窄容器里压成一列。

## 边界

- 首页只画壳与布局，**不取数、不碰凭据**：卡片数据来自数据源插件注册的 dataset，
  经核心的页面唯一 WS 推来；登录与 tab 内容都在 provider 里。
- 不注册右侧栏 tab，不占宿主的任何渲染席位（除了那个画 `null` 的声明条目）。
- 布局是唯一会写的东西：`$DSH_HOME/invest/home/home.sqlite`（宿主给的 `invest.homeDir`），
  原子写 + revision 冲突检查；坏库/锁库折成「布局同步不可用」，界面只读。
- 不声明快捷键：本仓库的插件一律不预占键位。

## 数据态

见根 [`AGENTS.md`](../../AGENTS.md)。首页要回答的几种「自己没有数据」：

| 情况 | 界面 |
|---|---|
| 一个 tab 都没有 | 「还没有内容来源」+ 下一步（装一个带首页 tab 的插件） |
| 没有登录协议 | 头像仍可点，弹窗说「还没有插件提供登录方式」+ 下一步 |
| 布局首帧还没到 | seed 默认布局（10 张卡按「待安装数据源」）+「正在同步布局，先显示默认布局」；自定义弹窗只读 |
| 布局同步不可用 | seed 默认布局 +「布局同步不可用，显示默认布局」；自定义弹窗只读 |
| 卡片的数据还没到 | 卡片 body 画「正在读取」；10s 没首帧转「读取失败」+ 重试（订阅不拆） |
| 数据源没装 / 组件没跟上 | 「待安装数据源 + 装哪个」/「卡片组件未加载」 |
| 搜索来源缺席 | 「搜索暂不可用」+ 缺什么；目录还在建时画「标的库正在准备」 |

tab 内容自己的加载/失败由 tab 回答（那是 provider 的数据）。
