# dsh-invest-asset

**资产页**：DSH 投资 tab 里的一个一级页面（`assets`）与 `asset:overview` 工作台窗口。
它把核心的**组合派生视图**画成「账户 / 策略」两种切片：权益、现金、敞口、持仓、
已实现/未实现盈亏，以及账户的对账残差。

数据只有一条来源：核心的组合订阅 `ctx.invest.portfolios`（`portfolios` kind，
只读派生视图 `PortfolioView`）。本插件**不重算组合**、不拥有账户、不写文件、
不碰凭据，也不自己轮询 `/trading/portfolios`。

## 运行

```bash
pnpm install
pnpm --filter dsh-invest-asset run check:all   # build + typecheck + verify + verify:plugin + test
pnpm dev:register                              # 把核心与子插件注册进 profile（见根 README）
pnpm dev:web                                   # 重启 dsh web
```

`dev:register` 注册的是**包目录**（`packages/dsh-invest-asset`），不是仓库根；
仓库根没有 `dsh` 元数据，宿主会跳过整个 bundle。

## 页面

版面按「一本账」组织,不再用描边卡片分区:

- **hero**:账户切片的主数字是**权益**,策略切片是**毛敞口**(策略不拥有资金)。副行是
  现金(多于一个账户时带账户数),或「净敞口 + N 个策略合计」。策略合计是各策略账面
  毛敞口之和,同一标的在两个策略里会被加两次 —— 副行写明了口径,不与账户切片的真实
  敞口混为一谈;只有一个组合时副行不重复计数。
- **多空构成带**:按 `notional` 算,空头取绝对值。刻意不用 `weight`:账户以权益为分母、
  策略以 gross 为分母,两者不可比。没有持仓时整条不画 —— 持仓表的空行已经说过一次。
- **数字行**:毛敞口、净敞口、未实现、已实现、敞口/权益、最大单一标的。集中度按同一
  标的跨组合合并后取绝对值最大;分母随切片(账户=权益,策略=毛敞口),缺失时不编造。
- **组合账目**:只有一个组合时直接铺开,不要求先点一下;多个组合时每个组合一行
  (权益/毛敞口 + 未实现),点开才是补足的数字行与持仓。展开体不再重复行头已经画过的数。
- **持仓**:四列 —— 标的(方向 + `数量 @ 均价`、现价副行)、市值、权重(带条)、未实现
  (金额 + 盈亏率)。标的名可点开核心详情。
- **排序 / 筛选**:表头工具条换排序(敞口 / 盈亏)与方向(全部 / 多 / 空)。两个选择是
  整页镜头 —— 切组合、切切片都保持;筛选**只作用于这张表**,hero 与构成带仍是整本账。
  筛选后计数是 `可见 / 总数`;没有持仓时不画工具条,筛到空时说「没有符合筛选的持仓」。
- **对账残差**:升到页级一张表(账户 | 标的 | 本地 | 场所 | 差额),只列差额非零的行;
  多于一个账户时才画账户列。设置里可关掉。
- **读取失败**:横幅给出宿主的 `code` 与 `message`,可重试;已有数据时保留旧数据并
  明确说「可能已过期」,不把整页压成空白。宿主 `failures[]` 逐条显示,不吞掉。
- **默认切片跟随数据**:偏好 `defaultSlice` 仍生效,但那一侧没有组合时落到另一侧,并
  用一行状态说明。只决定一次 —— 之后另一侧长出数据也不会在用户看的时候把页面挪走。

数据态约定见根 [`AGENTS.md`](../../AGENTS.md):展示面 fail open,每次读取都落到
「数据」或可重试的失败说明,不落进永恒转圈。

## 窄屏 / 移动端

- **同一份 DOM**,只靠容器查询分档:宽档是四列表格;表格拿到的宽度 ≤520px 时一行持仓
  改成两行卡片(表头隐藏,每个数值格用 `data-label` 当字段名),字段一个不少,不需要
  横向滚动。
- 页面头与 hero 在 ≤480px 时收紧字号、允许账目行换行。
- 触屏能力查询 `(pointer: coarse)` 下:刷新/重试/页签/空态按钮至少 40px,账目行 44px,
  设置卡片的文本输入与下拉至少 16px(避免 iOS 聚焦放大整页)。
- hover 只在 `(hover: hover)` 下生效;刷新图标的旋转在 `prefers-reduced-motion` 下停掉。
- 桌面端(细指针、宽容器)的表格、按钮尺寸与 hover 行为保持不变。

## 订阅

- 组合结构来自 `ctx.invest.portfolios`：首帧 + 成交/账户写入推送，没有轮询。
- 现价来自 `ctx.invest.quotes`：按**当前切片**的持仓标的订阅，标记价合进组合视图。
  报价键取自持仓的结构化 venue / market / ticker（`instrumentRefKey`），不从拼出来的串反解。
- 页面不可见（tab 切走、面板收起、窗口最小化）时两条订阅都退订，恢复时重订。
- 一条订阅等 12 秒还没有帧，就落成可重试的失败（宿主对连续失败去重，页面不能只等事件）；
  现价订阅被判死/拒绝时给「现价已停」，不装作行情还在。
- 手动刷新让宿主重读一次账本，不改变节奏；成功后给一条通知。

## 偏好

| 字段 | 默认 | 作用 |
|---|---|---|
| `density` | `comfortable` | 行高与间距（`comfortable` / `compact`） |
| `defaultSlice` | `account` | 打开时默认切片（`account` / `strategy`）；该侧没有组合时落到另一侧 |
| `showReconciliation` | `true` | 是否显示对账残差 |

host 半的 `Config` 与客户端 `src/shared/prefs.ts` 是同一组字段；「一致」由
`tests/host/config.spec.ts` 逐项比对来守。

## 入口

- 导航组：`assets`（`order: 25`，宽屏在左、窄屏在底）。
- 工作台窗口：`asset:overview`（单例），与页面同一个展示面：实盘入口、标的详情与
  空态引导都在；它只有作用域的 **id**，没有工作区路径，所以不带 `workspace` 订阅。
- 输入框命令：`/assets`。
- 快捷键：`dsh-invest-asset.open`，**不声明默认键位**（宿主在默认值重叠时会让
  required entry 整体失败，第三方插件不该预占键位），在「设置 → 快捷键」里自行绑定。

命令会先展开右侧栏再切页；老核心没有 `nav` 能力时退回打开窗口。

## 对外服务面

浏览器半在 `apply` 里 `ctx.provide('investAsset', ...)`，给其它插件一条组合订阅：

```ts
import type { InvestAssetService } from 'dsh-invest-asset/client/service';

ctx.inject(['investAsset'], (injected) => {
  const asset = injected.get('investAsset') as InvestAssetService | undefined;
  const sub = asset?.subscribe({ workspace }, {
    onPortfolios(frame, meta) { /* frame.portfolios 是同形的持仓切片 */ },
    onError(code, message) { /* 可重试 */ },
  });
  // 页签不可见 / 卸载时 sub?.stop()
});
```

- `subscribe()` 转发核心的 `ctx.invest.portfolios`：宿主按工作区合流一条上游、按变更
  推送；同一工作区的资产页与持仓页签共用这条订阅，不会各发一轮 HTTP。
- 帧形状 `{ portfolios: [{ id, label, scope, asOf, positions[] }], failures[] }`；
  没有组合订阅能力时返回 `undefined`，调用方据此显示「不支持」而不是空转。
- 契约是**纯类型**入口（`./client/service`），没有值导出；下游只 `import type`。
- 服务不持有状态与节奏：退订/重订归读它的那一侧。
- 没有 `ctx.provide` 的旧宿主只少这个服务，资产页仍完整。

## 边界

- 对核心只有**类型**依赖（`dsh-invest/client/service`），运行期产物里没有核心代码。
- 风格与自选插件一致：样式作用域 `.dsh-invest-asset-*`、容器查询、主题令牌带
  fallback。不注册右侧栏 tab，不 value-import 宿主 UI 原语。
- 不注册 `asset.*` 宿主动作：核心已有 `portfolio.list` / `portfolio.status`，重复
  注册只会让 agent 在两张表里看到同一个东西。
