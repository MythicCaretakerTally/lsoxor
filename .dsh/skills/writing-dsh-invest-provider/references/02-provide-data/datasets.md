# dataset：榜单 / 资金流 / 任意 JSON

dataset 是**与 venue 平级**的第二条注册面：一份**命名、参数化**的 JSON 数据。它没有
venue / symbol / timeframe 轴，所以**不要**拿 venue 硬套。

**场景（scene）不是第二个 dataset**：应用插件声明「语义槽位」，provider 用
`provideSceneBinding` 自荐「我能以这个版本供它」。**行情页卡片走 scene**（见
`<skill_dir>/references/02-provide-data/scenes.md`）；**首页卡片走 dataset + 首页卡片注册表**（见
`<skill_dir>/references/03-provide-ui/home.md` §3），不要把每张卡片造成一个 scene。

先例：热榜/北向/涨停揭秘（ths）、全球行情快照（sina）、热股/板块/涨跌家数等横截面
（eastmoney）。

## 1 · 一份 dataset

```ts
import type { DatasetProvider } from 'dsh-invest';

export const hotList: DatasetProvider = {
  id: 'acme:hot-list',                 // <plugin>:<local>，两段都小写
  plugin: 'dsh-invest-provider-acme',  // 可选：/provider-status 按它归属
  title: { zh: '热度榜', en: 'Hot list' },
  description: { zh: '按成交额排序', en: 'Ranked by turnover' },
  delivery: 'latest',                  // 缺省 latest；日志/事件流用 journal
  params: { market: { type: 'string', description: 'cn | hk | us' } },  // 形状自由，只进目录
  async read(ctx) {
    const { status, body } = await ctx.port.fetchJson('https://api.example.com/hot');
    if (status === 429) throw new Error('rate-limited');
    if (status !== 200) throw new Error(`HTTP ${status}`);
    return { rows: body };              // 任何 JSON 可序列化的载荷
  },
  classifyError(error) { return /rate-limited/.test(String(error)) ? 'rate-limited' : 'upstream-error'; },
};
```

必填只有 `id` / `title` / `read`，其余都可以不写。`asOf` 由核心盖。

**参数名用用户/agent 会写的词，不要用上游字段名**：标的叫 `ticker`，日期叫 `date` /
`startDate`，行数叫 `limit`。上游的 `ts_code` 这类可以当**别名**收，但主名必须是前者 ——
参数名是调用方唯一看得见的接口；核心不解释它。

## 2 · id、参数、身份

| 判据 | 规则 |
|---|---|
| id 形状 | `/^[a-z0-9][a-z0-9._-]*:[a-z0-9][a-z0-9._-]*$/`，两段都非空、都小写 |
| 参数根 | **必须是普通对象**；数组/标量 `Date`/`Map` 一律拒 |
| 参数深度 | 最多 8 层，根对象算第 1 层 |
| 参数字节 | 规范化后 UTF-8 ≤ 2048，**超限是拒绝不是截断** |
| 参数取值 | 非有限数（NaN/Infinity）、`undefined`、函数都拒 |
| 键序 | 递归排序，同一份参数永远落成同一个键 |
| 身份 | `(id, canonicalParams, workspace)` → topic 键 `workspace\0dataset\0params` |

- **参数是身份的一部分**：参数变了就是另一次上游读取，不是翻页。别把 dataset 设计成
  分页接口 —— 每页一个参数 = 每页一次上游。
- 「没传参数」的三种写法（缺省 / `null` / `{}`）必须落成同一个键，否则布局 dataset 会
  因为调用方写法不同各开一条上游；非法参数用哨兵段，**绝不**与 `{}` 合并。

## 3 · 注册面

```ts
ctx.effect(() => ctx.invest.provideDatasets(
  acmeDatasets().map((provider) => ({ ...provider, plugin: PLUGIN_NAME })),
), 'acme:datasets');
```

- **`provideDatasets` 是全有或全无**：先整批校验再提交，不存在「插件加载失败但一半
  dataset 出现在 `/datasets` 里」。`provideDataset` 只是它的一元特例。
- **同 id 再注册抛错**，批内重复与批外重复分开报。
- 运行期形状还查两件类型管不到的事：`control` **只能写 `true`**（写 `false` 是**注册期
  抛错**，不是「当成数据源」）；`plugin` 若给必须是非空包名。
- **撤销按身份检查**：只删「现在挂着的还是这一项」的条目，迟到的清理不会误删别人
  后注册的同 id provider。
- **真撤掉了才通知宿主**：`onDatasetRemoved` 只在条目确实被删时回调；装配层把它接到
  `datasetHub.drop(id)`，drop 会停掉该 id 的全部 source 并给 sink 发 `down`。
- **`plugin` 的用途只有一个**：`/provider-status` 按它把 dataset 归到包；没有 venue 的源
  才能在状态表里出现。缺了不会被拒，只是没有归属。
- **与 venue 分开注册**：用一个独立的 `ctx.effect`，这样一块坏了另一块还在。
- ⚠️ **`dsh-invest:*` 是核心命名空间**，已被占满：detail 的三个 section 与执行会话的
  view/journal。抢这些 id 会撞注册抛错。

## 4 · 硬规则

| 规则 | 数值 / 行为 |
|---|---|
| 轮询地板 | `max(5000, minIntervalMs ?? 5000)`；坏声明（NaN/负数）退回 5000 |
| 控制数据 | `control: true` → 地板 0、不读缓存、没有 last-good |
| 读缓存 | `max(5000, cacheTtlMs ?? 5000)`；正缓存 128 条、整缓存 512 KiB |
| 失败回退 | 失败 5s 内不再打同一 key；有 last-good 时给带 `stale` 的旧值，不覆盖它 |
| 读超时 | 8s 折成可重试的 `upstream-error`，并 abort 你的 signal |
| 载荷上限 | 524288 B（可用 `maxBytes` 调）；超限/不可序列化 = 失败，不截断 |
| 参数上限 | 规范化后 2048 B、8 层 |
| topic / 轮询上界 | 同时 64 个 topic、32 条轮询上游；到顶给 `rate-limited` |

- **`minIntervalOf(params)` 只在建 source 时生效**；目录里的
  `DatasetInfo.minIntervalMs` 是**不带参数**算出来的，所以实际订阅节奏可能比目录值大。
- **被限流时给 `rate-limited`，不是 `upstream-error`** —— 界面据此显示「稍后重试」而不是
  「源坏了」。

## 5 · read / subscribe / delivery / control

```ts
subscribe(ctx, emit) {
  const timer = setInterval(() => void tick(emit), ctx.minIntervalMs); // 已取过地板
  const stop = () => clearInterval(timer);
  ctx.signal.addEventListener('abort', stop);
  return { stop };
}
```

- `read` **必选**；`subscribe` 可选，不实现就由宿主按地板轮询，页面看到的仍是同一条 WS。
- `ctx.minIntervalMs` **已经取过地板**，别再自己取一次。
- `ctx.signal` 在退订/卸载时 abort；你的上游请求要响应它。
- **`control: true` 必须实现 `subscribe`**，否则订阅当场 `not-covered`：控制数据没有推送
  能力就没有意义。
- **`delivery: 'journal'`** = 不合并、按序、有界队列 64（超了 reset），且 emit **跳过
  5s 地板**。缺省 `latest`。日志/事件流用它，横截面数据别用。
- `refresh` 只对轮询源有效；`control`/`push` 的 `refresh` 是空操作。

**错误码**：

| 你给什么 | 折成什么 |
|---|---|
| `classifyError` 返回 `rate-limited` / `not-covered` / `unconfigured` / `upstream-error` | 原样 |
| 抛错带 `code: 'bad-args'` \| `'cancelled'` | `bad-request` |
| 抛错带别的 code（含 `__proto__` 这类原型键） | `upstream-error` |
| 超时 / 载荷不可序列化 / 超限 / 校验器抛错 | `upstream-error`（核心给，不走你的 `classifyError`） |
| 核心自己：参数非法、hub 无此 id、`control` 无 `subscribe`、topic 到顶 | `bad-request` / `not-covered` / `rate-limited` |

## 6 · 版本面（`current` / `versions` / `project` / `columns`）

```ts
const provider: DatasetProvider = {
  id: 'acme:rows',
  title: { zh: '…', en: '…' },
  current: 2,
  versions: {
    1: { schema: z.object({ rows: z.array(LegacyRow) }), columns: [{ key: 'rows', label: { … }, type: 'number' }] },
    2: { schema: z.object({ rows: z.array(Row) }) },
  },
  project: (data, to) => (to === 1 ? downgrade(data) : data),
  read: async () => ({ rows: … }),
};
```

- 缺省 `current: 1`、`versions: { [current]: {} }`（形状 opaque）。
- **注册期校验 4 条**：`current` 必须是正整数；`versions` 必须包含 `current`；每个版本号
  必须是正整数；非 `current` 的版本**必须有 `project`**。
  schema 为 `unknown` 结构，必须是 zod 4（结构探测 `safeParse` + `_zod`，跨 zod 副本
  可用）。
- **运行期**：订阅者要旧版本 → `project` 投影 → 用**目标版本**的 schema 复验，任何一步
  失败只坏那一条订阅；要一个没声明的版本 → `schema-version-unsupported`。
- **版本不进身份**：v1 与 v2 的订阅共用一次上游读。
- 目录下发：`schemas` 是 `toJSONSchema(..., { target: 'draft-2020-12', io: 'output' })`
  的产物，不可表示时该版按 opaque；`columns` 一并下发。`columns.type` 只有
  `string|number|percent|time|currency|boolean`。
- ⚠️ **当前版载荷今天没有 zod 校验**：读路径只查「JSON 可序列化 + 字节上限」。所以
  `read` 自己要做形状检查，别指望宿主替你拦。
- 声明过的版本是长期承诺：删版本只能换新 id。

## 7 · 场景（scene）

场景不是第二个 dataset：它是**应用插件**声明的语义槽位，你只是候选。行情页的固定卡片
（`market:global` / `market:breadth` / …）走这条面，首页卡片不走。

契约、现有场景、自荐写法、选择与失败码全部在 `<skill_dir>/references/02-provide-data/scenes.md`。这里只留三条
与本篇有关的结论：

- 订阅侧两者同形：`ctx.invest.data.subscribe('market:global', …)` 与订阅 dataset 是同一个
  方法，Hub 先判场景再回落 provider。
- **`GET /datasets/:id` 读不到 scene id**，`/datasets` 目录里也没有场景；发现场景只能
  `GET /dsh-invest/scenes`。
- **别把 dataset 命名成 scene id**：两面同名时 mux 的 planner 先取 provider，而
  `DatasetHub.subscribe` 先判场景，两条路径会选到不同实现。

## 8 · 浏览器与目录（消费侧）

页面**不读** dataset，只**订阅**：

```ts
if (!invest.features.includes('datasets')) return;      // 旧宿主少一个功能，不是崩
const off = invest.data?.subscribe('acme:hot-list', { market: 'cn' }, onData, onError, onStatus);
```

- 面只有四个方法：`subscribe` / `refresh` / `peek` / `status`，**没有 `read`**。退订幂等。
- `peek` 只在 `lastTtlMs`（30s）内有效 —— 页面切回来时先用它画，再等新帧。断线时卡片
  显示旧值，不会偷偷补拉。
- **两个 `datasets` 语义不同**：host 的 `features` 是「注册面」，client 的 `features`
  是「有 `ctx.invest.data` 这一层」。别用一个 `includes` 同时判两件事。
- 帧上 **`stale: true`** = 上游这次没刷新成功、这是 last-good。
  **不许把旧的说成新的**：卡片要么显示「更新于 …」，要么标灰。
- **`source`** = 实际供数的 dataset id，**`degraded: true`** = 发生了现场回退 —— 两个
  都由场景选择层写，直连 dataset 时没有。
- **目录**：`GET /dsh-invest/datasets` 给 `DatasetInfo[]`，`GET /datasets/:id?params=`
  读一份。两者都是**诊断口**：浏览器不读目录、CLI 完全不碰 dataset。
- `DatasetInfo` 里 `minIntervalMs` / `control` / `delivery` / `hasSubscribe` / `plugin` /
  `current` / `versions` / `schemas` / `columns` 都有。
- ⚠️ **`ready.datasets` 只列 dataset，不列 scene**，要发现场景只能走
  `GET /dsh-invest/scenes`。而且浏览器解析 `ready` 时只保留
  `id/current/versions/schemas/columns/control/hasSubscribe`，**丢掉**
  `title/description/params/plugin/minIntervalMs/delivery`：卡片要标题和节奏得自己知道，
  别指望从目录项里读。
- `/health` 的 `datasets` 是**计数**（providers/control/topics/sinks/cache 命中），不是
  目录；`/health.scenes` 报场景条数与样本账本。

## 9 · 什么时候**不该**用 dataset

| 你有 | 该用 | 为什么 |
|---|---|---|
| symbol + K 线 | venue `history`（`<skill_dir>/references/02-provide-data/venue-manifest.md` / `<skill_dir>/references/02-provide-data/bars.md`） | OHLCV/周期/缺口语义会被摊平成字段表 |
| 要出现在图表标的选择器 | venue `catalog` | 目录有市场/代码规则 |
| 「一只标的的详情」 | venue `detail` 切面（`<skill_dir>/references/02-provide-data/detail-quote-stream.md`） | 核心已把三个 section 包成 core-owned dataset（`dsh-invest:detail-*`）；**别自己注册这三个 id** |
| 「自选这几行的报价」 | venue `quote` 切面 | 批量报价有 `caps.batch`、未覆盖的 id 放 `missing`；页面消费走 `ctx.invest.quotes`。**为每只标的开一份 dataset 就是返工** |
| 「全市场 24h 涨跌/成交额」 | venue `snapshot` 切面 | 一次全量；不是一次命名读取 |
| 应用页面的卡片槽位（涨跌家数/指数估值/全球快照…） | scene（`<skill_dir>/references/02-provide-data/scenes.md`） | 换源、熔断、`degraded` 由核心记账；造成 dataset 就得自己实现一遍 |
| 给 agent 一个「读某份数据」的动作 | 动作（`<skill_dir>/references/06-actions.md`） | dataset 没有动作族 |

一句话：**没有标的轴的横截面 JSON** → dataset；**有标的轴** → venue 的对应切面；
**别人（应用）定义的语义槽位** → scene。
