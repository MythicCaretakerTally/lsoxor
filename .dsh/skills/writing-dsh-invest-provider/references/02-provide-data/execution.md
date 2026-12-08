# 06 · 执行面（账户 / 下单 / 持仓）

执行面是**风险最高**的面：它的 bug 代价是真金白银。
这一页只写「不写下来就会亏钱」的约束。公开类型是 `dsh-invest` 的
`TradingExecutor` / `ExecutorScope` / `ExchangeAdapter` / `ExecutionFacet`；
字段说明见 [交易执行](https://docs.dsh-invest.com/provider-execution)。

## 1 · 一份最小执行切面

```ts
const acme: VenueManifest = {
  id: 'acme',
  /* … markets … */
  facets: {
    execution: {
      caps: {
        modes: ['paper', 'live'],
        markets: ['stock'],
        methods: ['createOrder', 'cancelOrder', 'fetchBalance', 'fetchPositions'],
      },
      credential: [{ key: 'apiKey', label: 'API Key', secret: true, required: true, env: 'ACME_API_KEY' }],
      adapter: acmeAdapter,           // live/testnet 必填；paper-only 可省（§2）
      executorId: (mode, market) => `${mode}:acme:${market}`,   // 可省，缺省就是这个式子
      modesFor: (market) => (market === 'stock' ? ['paper', 'live'] : ['live']),
      perMarket: true,                // caps.markets > 1 时必须
      instrumentIdOf: (ticker) => acmeInstrument(ticker),
      createIn: (mode, market, scope) => acmeExecutor(mode, market, scope),
    },
  },
};
```

只有 paper 的变体不声明 adapter 也合法（判据见 §2）：

```ts
execution: {
  caps: { modes: ['paper'], markets: [SPOT], methods: ['createOrder'] },
  credential: [],
  modesFor: () => ['paper'],
  // 四段 id：执行器必须自带 marketType，否则 /executors 不从 id 推导（§3）
  executorId: (mode, market) => `${mode}:acme:${market}:1d`,
  createIn: (mode, market, scope) => acmeDailyPaper(mode, market, scope),
}
```

市场键由 `marketKey(family, contract)` 生成（`stock`、`linear-usdt`…），必须是
`manifest.markets` 声明过的键。`credential` 是字段**描述**不是值，`label` 是普通字符串。

## 2 · adapter：live/testnet 必填，paper-only 可省

`ExecutionFacet.adapter` 类型上可选，但注册期与一致性套件**都在查**：没有 adapter 且
**不是** paper-only → `invalid-manifest`。

**paper-only 的判据**：`caps.modes` 非空且全是 `paper`，且 `caps.markets` 里**每个**市场
按 `modesFor(market)` 收窄后也全是 `paper`。`caps.modes` 里留着 `live`、只把
`credential` 写空，**不算** paper-only。

**adapter 自己也有形状要求**：`id` 匹配 `/^[a-z][a-z0-9_-]{0,31}$/`、`label` 非空、
`modes` 非空且只有 `live`/`testnet`（**没有 `paper`**）、`executorIds` 非空且不重复、
`credentialFields` 的 key 不重复、`capabilities` 的 id/market/kind/label 各自合法。

adapter 由 manifest 自动注册，不用再调一次注册面；同一个 adapter id 挂两份 manifest 会抛
`already registered`，并让整批 `provideVenues` 回滚。

| 成员 | 必填 | 语义 |
|---|---|---|
| `id` / `label` / `modes` | 是 | 连接的归属；`modes` 只有 live/testnet |
| `executorIds` | 是 | 会创建的执行器 id 全集；V6 闭集的一半（§3） |
| `credentialFields` | 是 | 连接表单的字段描述；`required: true` 缺值会拒建连接 |
| `capabilities` | 是 | 静态目录；探针失败时界面也要能逐项显示 |
| `probe(input)` | 是 | 输入里**已经带着值**；失败折进 `capability`，不抛网络错误 |
| `cards(input)` | 是 | 纯函数，折账户卡/数据源卡；卡上的 `executorId` 必须是真注册过的执行器，否则账户页 `executor-missing` |
| `venue(source)` | 是 | 派生数据源 → HostFeed 的 venue；不认识的返回 `undefined` |
| `credentials?` | 否 | 适配器自己的凭据读写面；有它核心才在连接上读写 |

探针有一条硬边界：**至少一项能力可用才建连接**，全不可用直接 422。
「只读行情 Key」是合法用法，但把能力报全假 = 连接建不起来。

## 3 · caps 与身份

| 字段 | 注册期规则 |
|---|---|
| `caps.markets` | 非空，且 ⊆ `manifest.markets` |
| `caps.modes` / `caps.methods` | 非空 |
| `caps.markets` > 1 | **必须** `perMarket: true`（否则只投影第一个市场） |
| `createIn` | `perMarket: true` 时**必须有** |
| `create` | 非 perMarket 时**必须有** |
| `credential` | 必须是数组 |
| `executorId(mode, market)` | 给了就必须是函数 |
| `modesFor(market)` | **返回值不校验** |
| `instrumentIdOf(ticker)` | **完全不校验** |

由此三条容易踩的：

- **`modesFor` 的返回值没人替你查**。返回值不在 `ExecutionMode` 里时，投影出的 id 会在
  注册期被 V6 拦下，但「能建不能跑」V6 看不见。它是**注册期静态数据** —— 别读设置、别读
  探测结果。注册期它会被逐市场调一次，抛错就让 `provideVenues` 失败。
- **`methods` 只进 `VenueInfo` 展示，不拦调用**。写多写少都不会在注册期报错，所以
  「别多报」是纪律，不是校验。
- **四段以上的 id 必须由执行器自带 `marketType`**：`/executors` 只在 id 恰好三段时从
  id 推导市场，四段 id 会得到 `stock:1d` 这种不存在的市场。

V6（闭集）的准确方向：**manifest 会创建的执行器 ⊆ `adapter.executorIds`**。
反方向不查 —— 一个 adapter 可以被多份 manifest 共用。

`instrumentIdOf` 是**行情 ticker → 交易 instrumentId** 的纯函数，运行时被两处消费：
`/trading/instrument` 解析与 agent 下单入参归一。抛错/返回空串都折成 `undefined`，
界面退回「按 ticker 猜」。它在请求路径上，**不要在里面发请求**。

## 4 · 执行器（`TradingExecutor`）

必填只有 `id` / `modes` / `place`。其余是让界面与 agent 少猜一层的声明：

| 字段 | 缺省 / 含义 |
|---|---|
| `mode?` | id 前缀（`<mode>:<venue>:<marketType>`） |
| `orderTypes?` | 缺省 `['limit']`；只有 HTTP 下单门按它拦市价 |
| `credentialFields?` | 账户页按它渲染 |
| `credentials?` | 执行器自己的凭据面（§5） |
| `market?` | `spot` / `perp`，决定要不要显示杠杆字段 |
| `venue?` | 行情 venue；paper 按 venue 拆分时必填 |
| `marketType?` | 自定义 id 必须自带（§3） |
| `timeframe?` | 只读某个周期（`1d` 变体） |
| `settleCurrency?` / `accountKind?` / `supportsLeverage?` / `maxLeverage?` / `supportsShort?` | 记账币与账户性质 |
| `fees?` / `lotSize?` / `settlementDays?` | 只给估算与提示，不参与撮合 |
| `description?` | 双语人读名 |
| `selectable?` | 只从「可新建」列表隐藏，不移出注册表 |

可选方法（每个对应一段核心会走的路）：

| 方法 | 核心拿它做什么 |
|---|---|
| `orderStatus(account, resting)` | 恢复时把挂单收敛成最新状态；`filledQty`/`filledNotional` 是**累计**值 |
| `snapshot(account)` | 账户页/组合/风控读的现金与持仓；`equity` 只对衍生品有意义 |
| `snapshotExecutorSession(account, id)` | 账本按会话记的执行器（paper）用 |
| `readState` / `restoreState` | 账本归你时，核心只负责原样落盘与交回 |
| `openOrders(account)` | 恢复与对账的挂单来源（行的形状见 §6） |
| `cancel(account, clientOrderId)` | 撤单；返回是否真撤了 |
| `reconcile(account)` | 周期性账户对账的一条输入 |
| `probe(account)` | 人点「测试」时探连接 |
| `watch(account, onEvent)` | 交易所用户数据流；返回值必须是退订函数 |

`place` 的返回值只有一个判据：**`resting: true` 是挂单，其余按成交处理**。
核心具体怎么读：

- 认 `qty` + `price`，或 `qty` + `notional`；读不到价就退回 intent 的价。
- `resting: true` 写 `order/ack`；同时带 `filledQty`/`filledNotional` 时先记一笔部分成交。
- 返回 `null` / `undefined` **= 状态未知**，既不是成功也不是失败。
- 抛错时只有 venue 明确拒单（`error.status === 'rejected'` 或 `error.code === 'rejected'`）
  才记 rejected，其余一律记 unknown。
- 错误码是**封闭集合** `unauthorized` / `not-covered` / `rejected` / `venue-error` /
  `unknown`。私有诊断串放 `message`、封闭码放 `error.code`。
- 抛错的 `message` 会被核心按 `token/apiKey/secret/password/authorization/cookie` 的
  `key=value` 形态脱敏后才落日志 —— 只兜这一种形态，别把密钥拼进别的样子。

市价单有两道不同的门：HTTP 下单门拒 live 市价、并要求 `orderTypes` 含 `market`；
动作路径只校验入参形状。**`place` 里自己按 `intent.type` 兜底。**

## 5 · `ExecutorScope`：宿主给你什么

`ExecutorScope` 按**工作区**实例化：

| 成员 | 用法 |
|---|---|
| `root` | 该工作区根（要写本地文件才用） |
| `egress(connectionId?)` | 出站面。**每次请求重新取**：用户在线改代理要下次生效 |
| `now()` | 注入时钟 |
| `paper?` | 湖的只读数据面：`bar` / `instrument` / `funding` |
| `connect?(url)` | 已应用代理的 WebSocket |
| `credentialStore(options)` | 造你自己的凭据存储 |

`paper` 是**数据不是计算**：手续费、保证金、资金费入账仍在你这边。

凭据怎么读、怎么掩码、env 怎么兜底见
`<skill_dir>/references/05-config-credentials.md`（「凭据：读三层，写一处」与「五条禁令」）；
这里只强调执行面特有的两条：

- **核心把用户填的值递过来只有三个口子**：`adapter.credentials.write(...)`（建连接）、
  `probe(input).credentials`、`executor.credentials.write(...)`（建账户）。其余时刻值只在
  你这边。
- `scope.credentialStore(...)` 与 `ctx.invest.credentialStore(...)` 是同一份宿主实现，
  不是两套存储。

工厂只注册一次、`create(scope)` 每工作区一次。工厂 `create` 抛错**不会**让注册失败，
只进失败表，表现为 `executor-missing: <原因>`。

## 6 · 核心替你做了什么（你只需要配合这几条）

| 核心做的事 | 你能依赖的行为 |
|---|---|
| 先落地意图再出网 | 动作路径先写 `intent` + `ack` 再调 `place`；HTTP 门先写 `intent` 再调 `place`。落盘失败就不发单 |
| 去重 | 按 **`actionId`** 拒重复动作 —— **不是**按 `clientOrderId` |
| 重启后恢复账本 | `readState` 的东西在装配前原样交回 `restoreState` |
| 重启后不重发订单 | 只按 `orderStatus` / `openOrders` 补状态，查不到写 `unknown` |
| 停会话时撤挂单 | **只在你实现了 `openOrders` + `cancel` 时**：对你返回的每一行调一次 `cancel(account, clientOrderId)` |
| 周期对账 | 你实现 `reconcile` 或 `openOrders` 才参与；只覆盖 `intent`/`ack`/`partial` |
| 对账差异的处置 | `adopt` 补一条 `order/adopted`；`halt` 拉总闸（kill switch） |
| 风控前置 | 会话选中的那条规则在门前跑；抛错/超时 = deny |
| paper 账本让位 | 你实现 `snapshot` 或 `readState` 时，核心不再记自己那本纸面账 |
| 触发器 | `trigger/fired` 只决定「叫醒一次 agent」，下单仍走同一条动作通道 |

「落盘」是**真的刷了盘**：append 在 `handle.sync()` 之后才 resolve。

配套义务：

1. **同一张单可能被调两次**（去重键是 `actionId`）。幂等要么压到交易所的
   `clientOrderId`，要么自己在执行器里认单号。
2. **未知状态要能收敛**：实现 `orderStatus` 或 `openOrders`。两个都没有时，`unknown`
   只能靠人确认。
3. **`openOrders` 的每一行要同时带两个 id**：恢复路径读 `clientOrderId`，对账路径读
   `id`，停会话时的 `drain` 又按 `clientOrderId` 撤单。
4. **`openOrders` 返回什么，停会话时就撤什么**。别把「别人的单/手工单」混进来，除非你的
   `cancel` 明确能把它们撤掉。
5. **别在 `place` 里判断「是不是触发来的」，也别在 `place` 里做仓位/频率上限** ——
   那是另一条链（§10）。
6. **测试里永远不下真单**：假 adapter / 假执行器；真实凭据只在 opt-in 的只读验收里用
   （`<skill_dir>/references/10-checklists/05-execution.md` §6）。

## 7 · 私有流：同一个凭据，另一个面

`balance` / `orders` / `positions` / `myTrades` 是 **stream 切面的四个通道**，不是执行切面
的一部分。与执行器的关系只有一条：**同一个凭据存储**。

- `credentialRef` 是**连接 id**（或 `testnet:<连接 id>`），不是密钥；宿主按工作区校验归属，
  没有授权回调或校验不过一律 `forbidden`，空 ref 直接 `bad-args`。
- `ConnectionInit` **不带凭据**—— 你的 driver 自己按 `spec.credentialRef` 读 store，
  与执行器同一份存储。
- 这四个通道**目前没有浏览器消费者**：能用 ≠ 用户看得见。通道细节与 `connKey` 见
  `<skill_dir>/references/02-provide-data/detail-quote-stream.md`。

## 8 · 注册顺序

```ts
export function apply(ctx: InvestHostCtx): void {
  // 先造凭据存储：adapter 与执行器工厂都会用它
  const store = typeof ctx.invest.credentialStore === 'function'
    ? (options: CredentialStoreOptions) => ctx.invest.credentialStore(options)
    : undefined;
  ctx.effect(() => ctx.invest.provideVenues(acmeManifests(store)), 'acme:venues');
}
```

`ctx.invest.credentialStore` 与 `ExecutorScope.credentialStore` 是两个入口，宿主实现是
同一份。旧核心上没有前者，先 `typeof` 探测再传，不然是 `undefined is not a function`。

## 9 · 真实实现里可复用的做法

| 场景 | 做法 |
|---|---|
| 一个切面只做 paper 变体 | `modesFor: () => ['paper']` + `credential: []` + 不挂 adapter |
| 一 venue 多市场、身份按市场不同 | `perMarket: true` + `executorId` + `createIn` |
| 自定义四段 id（日线变体） | 执行器自带 `marketType` + `timeframe` |
| 上游没有限速、但交易所会踢 | 执行器内串行化 + 30 次/30 秒令牌桶 |
| 一个源要有测试网身份 | 拆成**两个** manifest（数据不能混），不是两个 mode |

## 10 · 风控规则（另一个面，别混）

下单前的硬规则（仓位上限、频率、黑名单）不是执行面的一部分：注册在
`ctx.investRiskRules`，由订单门在调用 `place` 之前跑。见
`<skill_dir>/references/07-engines.md` §3。

一句边界：**agent 动作路径上的 gate 只判 `human-approval`**，硬上限只在 HTTP 下单门那条
路上生效 —— 别把「核心会拦」当成你的安全边界。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
