# 场景（scene）：应用声明槽位，插件自荐

场景解决的是「**一张固定卡片该由谁来供数**」。它和 dataset 不是一回事：

- **dataset** 是「一次命名、带参数的读取」。你拥有它的语义。
- **scene** 是「一个应用定义的语义槽位 + 载荷版本 + 校验函数」。语义属于**应用**，
  你只是候选人；换源、熔断、降级、打分由核心记账。

所以：**给行情页的固定卡片供数用 scene；给首页卡片供数用 dataset + 首页卡片注册表。**
首页卡片那一套在 `<skill_dir>/references/03-provide-ui/home.md` §3。

## 1 · 两张表，两个方向

```ts
// 应用插件（消费方）声明：这个槽位叫什么、载荷是什么形状、允许多少预算
interface SceneDeclaration {
  readonly id: string;                 // `market:global`，与 dataset id 同形
  readonly version: number;            // 载荷版本；形状变了就 +1
  readonly title: LocalizedText;
  readonly validate: (data: unknown) => true | string;   // 纯、快、不碰 IO
  readonly accept?: readonly string[]; // 白名单，只能收紧
  readonly order?: readonly string[];  // 先验顺序
  readonly budgetMs?: number;          // 缺省 2000
  readonly minIntervalMs?: number;     // 缺省 5000
}

// 你（provider）自荐：我能以这个版本供它
interface SceneBinding {
  readonly scene: string;
  readonly sceneVersion: number;       // 必须等于场景的 version
  readonly source: string;             // 你的 dataset id
  readonly plugin?: string;            // 诊断用包名
  readonly available?: () => boolean | Promise<boolean>;  // Token 配没配
  readonly supports?: (q: { params: unknown; workspace?: string }) =>
    boolean | Promise<boolean>;        // 这组参数归不归我
}
```

注册：

```ts
ctx.effect(() => ctx.invest.provideSceneBinding({
  scene: 'market:global',
  sceneVersion: 1,                     // 实际写法见 §3：从 scenes() 读回
  source: 'acme:global',
  plugin: 'dsh-invest-provider-acme',
  available: () => tokenConfigured(),
}), 'acme:scene');
```

规则：

- 同 id 场景重复声明 → 抛；`(scene, version, source)` 重复自荐 → 抛。
- 候选 = 自荐 ∩ 场景的 `accept` 白名单；**`accept` 只能收紧**，写进名单但没有自荐的
  source 不会凭空出现。
- `sceneVersion` 与场景 `version` 不等 → **静默退出候选**。所以别硬编码版本。
- `available()` / `supports()` 返回 false 的候选**不进选择、不记样本**。
- 候选 `source` 必须是已注册的 dataset id；只自荐、不注册 dataset 会在读时
  `not-covered` 并记一次失败样本。

## 2 · 已有的场景

行情页这批由**应用插件** `dsh-invest-market` 声明；首页榜单的 `home:ranking:*` 由
`dsh-invest-home` 按榜单目录批量声明。provider 只自荐：

| scene id | 载荷（`validate` 要求） | 自荐方（`source`） | 先验顺序 / 条件 |
|---|---|---|---|
| `market:global` | `{ quotes: [{ id, price, change, changePct }] }` | `sina:global` | `order: ['sina:global']` |
| `market:a-share-indices` | `{ marketStatus, quotes: [{ id, ticker, price, changePct }] }` | `tencent:index-quotes`、`eastmoney:index-quotes` | 腾讯在前 |
| `market:index-valuation` | `{ market, index, peTtm?, … }`（可选字段有值必须是有限数） | `lixinger:index-fundamental`、`tushare:index-valuation` | 两家都带 `available()`；tushare 另有 `supports()` 只认 A 股 6 位指数 |
| `market:breadth` | `{ rising, falling, flat }` | `eastmoney:breadth` | 无 `order`，单候选 |
| `market:crypto-top` | `{ rows: [{ id, symbol, rank, price, changePct24h }] }` | `coingecko:top-coins` | 无 `order` |

版本一律 `1`。`validate` 返回字符串（或抛错）= `malformed`，算一次失败；「这组参数不归我」
要用中性码，不要用 `upstream-error` 烧熔断（见 §4）。

`title` 写成界面路径：`行情 > 全球 > 全球指数九格`、`主页 > 榜单 > A股 > 涨幅`。场景选择
列表只显示这一行，只写槽位名看不出它属于哪一页、哪一类。

## 3 · 怎么自荐（完整形状）

```ts
import type { SceneInfo } from 'dsh-invest';

interface SceneSeam {
  scenes?(): readonly SceneInfo[];
  provideSceneBinding?(binding: SceneBinding): (() => void) | void;
}

ctx.inject(['invest'], (injected) => {
  const seam = injected.get('invest') as SceneSeam;
  if (typeof seam.provideSceneBinding !== 'function') return;      // 旧宿主：少一张卡片

  // 版本从账本读回，不复制应用插件里的常量
  const scene = seam.scenes?.().find((one) => one.id === 'market:global');
  if (scene === undefined) return;                                 // 应用没装：没有这个槽位

  return ctx.effect(() => seam.provideSceneBinding!({
    scene: scene.id,
    sceneVersion: scene.version,
    source: 'acme:global',
    plugin: 'dsh-invest-provider-acme',
    available: () => tokenConfigured(),
  }), 'acme:scene-binding');
});
```

三个细节：

- **`available` 每次读之前现问**，允许异步（凭据解析跨异步边界）。不要在这里发上游请求。
- **`supports` 是请求相关的覆盖范围**，例如「我只覆盖 A 股指数」。返回 false 不算质量、
  不记样本。
- **同一个包里的两个 dataset 要分开自荐**：候选身份是 `source`（dataset id），不是包名。

## 4 · 选择、打分与失败

核心侧的结论（不用背算法，但要知道后果）：

| 机制 | 后果 |
|---|---|
| `sceneSelection: 'auto'`（默认） | 按 `reliability × speed × freshness` 选；冷启动先探测，30 分钟后重探 |
| 现任粘滞 60s + δ=0.05 | 不会因为一次抖动就换源 |
| 失败一次软降级 30s；连续 2 次硬熔断 60s 起、翻倍到 10 分钟 | 源坏了会被暂时跳过，不必自己实现 |
| `rate-limited` 用上游 `retryAfterMs` 起冷却 | 被限流时给这个码，别给 `upstream-error` |
| 一次读最多两个候选，剩余预算不足 300ms 就停 | 回退不是无限的 |
| 手动 pin 的源不换 | 部署方/用户可以钉死源 |
| `sceneSelection: 'declared'`（`cordis.yml`） | 只取 `order` 第一个、不探测、不记账 |

失败码：

| 你给什么 | 语义 | 进打分吗 |
|---|---|---|
| `not-covered` / `bad-args` / `unavailable` | 中性：这组参数不归我 / 参数不对 / 我没配好 | 记一次尝试，不进打分、不熔断 |
| `upstream-error` / `rate-limited` | 真失败 | 进打分，可能熔断 |
| `validate` 返回字符串 / 抛错 | `malformed`：载荷不符合应用契约 | 算失败 |

全部候选都 `available() === false` → 场景返回 `unconfigured`，卡片据此**默认隐藏**，
不要画成「源坏了」。

## 5 · 界面怎么消费

浏览器侧有两个**显式**入口，不按 id 形状猜：

```ts
data.subscribe(datasetId, {}, onData, onError, onStatus);          // 只收 dataset id
data.scene.subscribe(sceneId, {}, onData, onError, onStatus);      // 只收 scene id
```

两者都落到 mux 的 `dataset` kind；场景那条的 wire key 带 `scene: true`。
`DatasetHub.subscribe` 的 `via` 是显式参数，没有「先按场景解析、没有同名场景再回落
dataset」这条规则。因此：

- **应用客户端不得直订同义多源槽位的候选 dataset id**，也不得自己排来源顺序/写回退；
  候选 id 只出现在 `provideSceneBinding` 里。单源 dataset 仍可直订。
- 帧上的 `source`（实际供数的 dataset id）与 `degraded`（现场发生了回退）只有场景路径
  才有；
- **`GET /dsh-invest/datasets/:id` 读不到 scene id**（那只是 dataset 诊断口）；
- `/datasets` 目录里没有场景；发现场景只能 `GET /dsh-invest/scenes`。

## 6 · 三条判据

| 你手里的东西 | 用 | 为什么 |
|---|---|---|
| 应用声明的固定卡片（涨跌家数、全球快照、指数估值…） | scene binding | 换源、熔断、降级、`unconfigured` 都由核心记账 |
| 一张自己设计的榜单/横截面，给首页卡片或自己的 tab | dataset | 你拥有语义与参数，没有第二方定义槽位 |
| 有 symbol 与 K 线/报价轴 | venue 切面 | 别把 OHLCV 摊平成 JSON 字段 |

**不要**：给每张卡片造一个 scene（scene 只能由应用声明）；把 scene id 当 dataset id
注册（同名两面都注册时，mux 与 Hub 会选到不同实现）；用 `upstream-error` 表达
「没覆盖」。

## 7 · 自检

- [ ] `sceneVersion` 是从 `ctx.invest.scenes()` 读的，不是复制来的常量。
- [ ] `source` 指向的 dataset 确实在同一个 `apply` 里注册了。
- [ ] `available()` 只查本地配置，不发上游请求。
- [ ] 载荷符合应用 `validate` 的全部必填字段；可选字段有值时是有限数。
- [ ] 没覆盖/没配好时给中性码，不给 `upstream-error`。
- [ ] `GET /dsh-invest/scenes` 里能看到你的 dataset，`next` 或候选清单里有它。
- [ ] 真实页面上确实是这张卡在变，而不是同页的另一个 dataset（看帧上的 `source`）。
