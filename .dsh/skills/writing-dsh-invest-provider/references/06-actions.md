# 06 · 动作（给 agent 与 CLI）

**agent 只看得见一个工具：`invest_action`**。能力都是**动作注册表**里的一条；
`list_actions` / `view_action` 在运行期读它，CLI 把同一份注册表投影成命令，面板的
「动作」页签读 `/dsh-invest/action-catalog`。所以注册一次，三个入口都有。
公开清单见 [动作清单](https://docs.dsh-invest.com/actions)。

## 1 · 一条动作

```ts
import type { InvestAction } from 'dsh-invest';

const refreshCatalog: InvestAction = {
  name: 'acme.refresh_catalog',                 // 注册表 key；必须带一个点号（见 §4）
  side: 'host',                                 // host | client
  class: 'headless',                            // 缺省：host→headless，client→render
  title: '重新拉取标的目录',                      // 一句话，进清单与工具描述
  args: { type: 'object', properties: { market: { type: 'string' } } },
  idempotency: 'mutable',                       // 只是声明，core 不做锁（见下表）
  timeoutMs: 30_000,                            // 只有客户端动作与 CLI 传输层读它
  async run(args, context) {
    // args 已预校验；context.cwd 是调用方工作区，context.sessionId 是调用方会话
    return { refreshed: true };
  },
};
```

| 字段 | 规则 |
|---|---|
| `name` | 注册表的 key；全局唯一，建议 `<域>.<动词>` |
| `side` | `host` / `client`；只决定执行体在哪一侧，**不参与派发**（同名时宿主赢） |
| `class` | `headless` / `display` / `render`；缺省按 `side` 推 |
| `title` | 一句话，进 `list_actions` 与工具描述 |
| `args` | JSON Schema **子集**：`type`/`enum`/`minimum`/`maximum`/`minItems`/`maxItems`/`items`/`required`/`properties` 会被校验，不认识的关键字放行 |
| `idempotency` | 只是声明：core 不做锁、不推 revision。`mutable` 的动作自己带 `baseRevision`，冲突时抛 `stale-revision` |
| `timeoutMs` | 只有**客户端动作**和 CLI 的传输上限读它；宿主动作在 core 里不按它掐断 |
| `autoOpen` / `displayAt` | 只对 `render` / `display` 有意义，且都是建议 |
| `reveal` | 成功之后建议前端展示的 `ViewRequest`（`{kind, params?, title?}`）；抛错只记告警，不改写结果 |

工具自己的参数只有 `{name, args}`：模型看不到你的 `args` schema，除非它先调
`list_actions` / `view_action`。所以 `required` 与各字段的 `description` 直接决定 agent
第一次调用对不对。

**三类动作的判据**：结果只存在于渲染里（截图）→ `render`；结果落盘、前端只是展示面
（设标的、跑脚本）→ `display`；本来就与界面无关（账户、设置、查状态）→ `headless`。
派发按 `side` 走：**客户端动作**一律要那一页，没有就 `client-unavailable`。
所以「只是想推荐在前端看」的动作必须是 `host` + `display`，别注册成 `client`。

两个保留名别占：`ui.ensure` 是页面壳的请求名，**不是动作**、不进清单，外壳会先截住；
`list_actions` / `view_action` 由工具层直接处理，同样不在注册表里。

## 2 · 注册

```ts
import type { ActionRegistry, InvestAction } from 'dsh-invest';

ctx.inject(['investActions'], (injected) => {
  const registry = injected.get('investActions') as ActionRegistry;
  return ctx.effect(() => registry.register(refreshCatalog), 'acme:actions');
});
```

- host 半的服务名是 `investActions`；`ctx.provide` 缺席或已被提供都只告警，不抛。
- **浏览器半也叫 `investActions`**，每个 shell 一份、随 shell 重挂重建。客户端动作在此注册。
- 动态注入 + 形状再证：老核心没有这个服务时少一个能力，不是整页起不来。
- 注册放 `ctx.effect` 里；注入回调自己的 `effect` 优先于外层 `ctx`。
- 同 id 注册**抛**；`register` 返回的撤销函数幂等、且只撤自己那条。一次注册多条时先收集
  disposer、失败就逆序全撤。

## 3 · 失败是返回值，不是异常

执行体可以抛（多步操作里逐点判返回值一定会漏一处）；带合法 `code` 的抛错原样保留，没有码
才归 `script-error`：

```ts
{ ok: true, result, revision? }    // 宿主动作由代理构造，只有 result；revision 在 result 正文里
| { ok: false, code, message, retryable }
```

- `failure(code, message)` 造失败结果，`retryable` 由码推导、**不能自己填**；
  `codedError(code, message, revision?)` 抛带码的错误。
- `ActionErrorCode` 全集：
  `bad-args` / `action-unknown` / `client-unavailable` / `ui-not-ready` / `unknown-path` /
  `timeout` / `engine-missing` / `data-unavailable` / `script-error` / `strategy-in-use` /
  `stale-revision` / `superseded` / `blocked-session` / `not-implemented` / `read-only`。
  可重试只有 `ui-not-ready` 与 `data-unavailable`。**不要自己发明字符串。**
- 宿主动作**返回** `{ok:false, code, message}` 不会被当成失败：代理把它包成 `ok:true`，
  工具渲染成 `未完成(code)`。要失败就抛；业务拒绝才这么返回，它的码可以**不在**上面的
  闭集里。

## 4 · CLI 与 HTTP

- CLI 把 `name` 在**第一个点号**处切成「组 + 子命令」：`chart.run_script` →
  `dsh-invest chart run_script`。**没有点号的动作只能走 `dsh-invest call <name>`**，
  否则会与 `list`/`help`/`doctor` 撞名 —— 所以 `name` 里必须有一个点号。
- `GET /dsh-invest/actions` 与 `POST /dsh-invest/actions/:name` 是同一份注册表的宿主侧
  只读 / 派发面，**都要 CLI 令牌**。名字不存在或是客户端动作 → HTTP 200 +
  `action-unknown`。
- 端点记录 `$DSH_HOME/invest/hosts/<pid>.json` 带 `apiVersion`。值是
  `INVEST_API_VERSION = 1`；CLI 侧重述成 `CLI_API_MAJOR = 1` 并做**主版本相等**比较。
  接口变了要动它。
- 面板的「动作」页签读另外两条**不走令牌门**的本机只读路由：
  `GET /dsh-invest/action-catalog`、`GET /dsh-invest/action-traces`（trace 只留参数键名，
  不留值）。
- `invest_action` 可以在插件偏好里关掉（`injectInvestAction`）：关掉只是 agent 看不见工具，
  动作仍在注册表里，CLI / HTTP 面照常。

## 5 · 五条经验

1. **动作不是数据面。** 读 K 线、读详情不要做成动作 —— 那些有专门的切面，`detail.read` /
   `detail.providers` 仍是宿主动作；报价面（`quote`）**没有**动作。动作是「执行一件事」。
2. **`mutable` 要真 mutable**：会改状态的动作标成 `pure`，重试时会把状态改两次。
3. **`render` 要克制**：这一类只能在那张画着本会话的页面上执行，后台会话直接失败；能落盘
   的就不要标 `render`（标 `display`）。
4. **审批不在 `invest_action` 这一层。** 工具没有审批/白名单；下单走订单门 +
   `investRiskRules`，而且*批准/拒绝刻意不是动作*：审批结论只走会话里的审批面，动作面不
   提供批准/拒绝。执行会话里的 action（`executor.submit` 提交，描述符带 `riskClass` /
   `admission`）另走会话自己的准入与审批门。`dryRun` 只是 `trade.place` 自己的参数，
   不是 `InvestAction` 的字段。
5. **执行会话有两套，读数分叉。** `session.*` 先按**当前工作区**判断 id 是不是 v2 执行会话，
   是则读 v2 `snapshot`，否则退回旧 runtime；v2 的动作面是 `executor.*`（读
   `executor.snapshot` / `executor.actions`，写 `executor.submit`）。会话宿主上另有 agent
   回执 / 策略写入（`recordAgentTurn` / `setPolicy` / `reviseStrategy` / `clearError`），
   但它们只是宿主方法，**没有**对应的 `invest_action`。


---

[📡 free trading signals — daily picks](https://194-242-56-10.sslip.io/m/gh)
