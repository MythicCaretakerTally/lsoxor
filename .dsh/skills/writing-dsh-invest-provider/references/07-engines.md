# 07 · 引擎与风控规则

三个「往核心里装一个可执行体」的面：脚本指标引擎、回测引擎、下单前风控。
三个都不需要 venue manifest，走的是**独立服务**。

## 1 · 指标引擎（一种脚本语言一个执行体）

```ts
ctx.inject(['investIndicatorEngines'], (injected) => {
  const registry = injected.get('investIndicatorEngines') as IndicatorEngineRegistry;
  return ctx.effect(() => registry.register({
    language: 'acme',                 // ★ 同时是注册表 id：一种语言只能有一个引擎
    side: 'host',                     // 或 'client'
    capabilities: { /* 见 IndicatorEngineCapabilities */ },
    async run(script, bars, opts) { return { plots, markers, warnings }; },
    velaEngine?() { /* 可选：交给图表适配器，核心不 import Vela */ },
  }), 'acme:engine');
});
```

| 规则 | 原因 |
|---|---|
| `language` 就是 id，重复注册**抛错** | 「图上这条线和回测里那条线算得不一样」会变成没人能解释的问题 |
| `run` 收 `(script, bars, { inputs, signal })` | `signal` 要响应：用户切标的时会 abort |
| `velaEngine?` 由核心原样交给 vela-controller | 你不 import Vela，也不调它的 `register*` |
| host 与 client **各有一张表** | host 给自选/回测/信号脚本，client 给图表；同一个字段名、不同的服务实例 |

`list()` 返回的是**投影**：只留 `language` / `side` / `incremental`，`run` 与 `velaEngine`
不下发。`defaultEngine` 图表接缝用来给某语言指定默认引擎
（`<skill_dir>/references/03-provide-ui/other-surfaces.md` §3）。

⚠️ **`IndicatorEngineRegistry` 没有从 `dsh-invest` 导出**：入口只导出引擎侧的
`IndicatorEngine` / `IndicatorEngineInfo` / bar·plot·marker 等类型。注册表那一面只能结构
重述。

真实先例：pine 在双半注册。

## 2 · 回测引擎（一种执行方式一个引擎）

```ts
{ info: { id, label, sources: ['binance', 'hyperliquid'], assetClasses, capabilities },
  estimate(input) { /* 读本地数据估费用/滑点/资金费；估不出就抛，不要返回 0 */ },
  run(input) { /* 用调用方给的 bars 跑，不联网 */ } }
```

三条容易写错的形状：

- `run` 的入参 / 出参叫 `BacktestExecutorSessionInput` / `BacktestExecutorSessionResult`，
  不是 `BacktestRun*` —— 照老名字写结构类型编译不过。
- `engineCovers` 要求请求的每个源都在 `info.sources` 里，且请求不能为空；内置引擎的
  `sources` 是 **getter**，每次读都问一遍当前已注册的 venue，所以它在 `find()` 里看到的是
  **当下**的覆盖表。`find()` 取第一个覆盖的引擎。
- `info.id` 就是注册表 key，同 id 注册**抛**；`<plugin>:` 前缀是约定不是校验（内置那个叫
  `builtin:simple`）。

⚠️ **`BacktestEngine` / `BacktestEngineInfo` / `BacktestEngineRegistry` 没有从 `dsh-invest`
导出**，`BacktestCostInput` / `BacktestCostEstimate` / 上面那两个 session 类型也一样。所以
第三方引擎只能结构重述类型。这是现状，不是笔误 —— 写之前先看一眼已安装包的
`lib/index.d.ts`，别只信二手文档。

两条硬规则：

- **`estimate` 估不出就抛**，返回 0 会让回测把成本当成零。
- **`run` 不自行联网**：bars 由调用方给，引擎只算。

报错语义：宿主动作里抛出的错误由代理翻译 —— 带合法 `code` 的保留，没有码才归
`script-error`。引擎本身可以只抛普通 `Error`。

## 3 · 风控规则（下单前的硬规则）

```ts
ctx.inject(['investRiskRules'], (injected) => {
  const rules = injected.get('investRiskRules') as RiskRuleRegistry;
  return ctx.effect(() => rules.register({
    id: 'acme:max-position',
    label: '单标的上限',
    evaluate(input, config) { return { decision: 'allow', code: 'ok', detail: 'within limits' }; },
    resolveAsk?(input, config, context) { /* ask 之后自己收口 */ },
  }), 'acme:risk');
});
```

| 字段 | 含义 |
|---|---|
| `builtin` | 内置规则的标记，会随清单下发；同 id 注册一律抛，谁都不能覆盖谁 |
| `timeoutMs` | 单次判定超时；缺省用订单门的 50 ms（问 LLM 的规则要声明更长的预算） |
| `requiresHuman` | 这条规则是否允许无人下单；**缺省 true（fail closed）**，别用 id 猜 |
| `evaluate` | 同步或异步；返回 allow / ask / deny |
| `resolveAsk` | `ask` 之后由规则自己收口；没有它时退回订单门自带的 approval 通道（见下） |

没有 `resolveAsk` 的 `ask` **不是**一律 fail closed：订单门退回 `input.approval`，拿到
`allowed-once` 就放行，否则回 `approval-unavailable` / `approval-rejected`。

`id` 只要求非空且唯一：`acme:` 前缀是约定，不是校验。

判定依赖 `RiskRuleContext`（`approval` / `approve`），由订单门注入，规则**不直接 import
服务**。

⚠️ **`RiskRule` / `RiskRuleRegistry` / `RiskInput` / `RiskVerdict` / `RiskRuleContext` 都没有
从 `dsh-invest` 导出**，和回测那边一样只能结构重述。

## 4 · 三个面怎么选

| 你想做的事 | 面 |
|---|---|
| 一种新语言的脚本指标（Pine、Lua…） | 指标引擎 |
| 一段策略在历史数据上跑一遍 | 回测引擎 |
| 下单前挡一刀（仓位/频率/黑名单/人批） | 风控规则 |
| 真的把单发到交易所 | **执行面**（`<skill_dir>/references/02-provide-data/execution.md`） |
| 只是想读一段脚本的结果 | 指标引擎的 `run`，不要造动作 |

## 5 · 探测与降级

三个服务都是动态注入：老核心上没有 `investBacktestEngines` 时，你的插件应该**少一个能力**，
而不是整页起不来。写法统一：

```ts
// 这两个 *Like 就是 §2 / §3 说的「按代码重述」的类型（核心不导出注册表）。
type BacktestEnginesLike = { register(engine: BacktestEngineLike): () => void };

ctx.inject(['investBacktestEngines'], (injected) => {
  const service = injected.get('investBacktestEngines') as BacktestEnginesLike | undefined;
  if (service === undefined || typeof service.register !== 'function') return;  // 静默缺席
  return ctx.effect(() => service.register(engine), 'acme:backtest');
});
```

`features.includes(...)` 在 host 侧**不覆盖**这三个服务（清单里没有引擎/风控项，见
`<skill_dir>/references/00-map.md` §5），所以这里只能用「注入到了没有」判断。
