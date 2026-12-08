# 05 · 执行面

适用：任何带 `facets.execution` 的包。这个清单的 P0 项**每一条都可能亏钱**。

先读 `<skill_dir>/references/02-provide-data/execution.md`。

## 1 · 注册期（不通过就装不上）

- [ ] **P0** `adapter` 存在。**唯一例外**是 paper-only：`caps.modes` 全 `paper`，且每个市场
  按 `modesFor` 收窄后也全 `paper`。
- [ ] **P0** `caps.markets` 非空、是声明市场的子集。
- [ ] **P0** 市场 > 1 → `perMarket: true` 且实现 `createIn`；否则实现 `create`。
- [ ] **P0** `caps.modes` / `caps.methods` 非空。`methods` 只用于展示、不拦调用，但仍要说
  真话。
- [ ] **P0** `credential` 是字段**描述**数组
  （`key`/`label`/`secret?`/`required?`/`placeholder?`/`env?`），不是值；`label` 是普通
  字符串。
- [ ] **P0** **V6 闭集**：manifest 会创建的每个 id 都在 `adapter.executorIds` 里。
- [ ] **P0** adapter 过得了 `checkAdapter`：id 形状、`modes` 只有 live/testnet、
  `executorIds` 非空且不重复、`capabilities` 合法。
- [ ] **P1** 一个 adapter 只挂一份 manifest（同 id 再挂抛 `already registered`，整批回滚）。
- [ ] **P1** `modesFor` 返回**静态**集合，不读设置/探测。返回值注册期不校验，自己保证是
  `ExecutionMode` 的子集。
- [ ] **P1** 段数 ≠ 3 的自定义 id：执行器自带 `marketType`。
- [ ] **P1** 旧 id 语法才用 `executorId(mode, market)`；不要用它隐藏市场。

## 2 · 执行器

- [ ] **P0** `place` 返回值只有一条判据：`resting: true` = 已受理未成交（可带
  `filledQty`/`filledNotional`），其余按成交；返回 `null`/`undefined` = **未知**。
- [ ] **P0** 抛错带**封闭码**
  （`unauthorized`/`not-covered`/`rejected`/`venue-error`/`unknown`）放 `error.code`，
  私有诊断串放 `message`。只有 venue 明确拒单才抛 `rejected`。
- [ ] **P0** 未知结果**能收敛**：实现 `orderStatus` 或 `openOrders`；两者都没有时只剩人工
  确认。
- [ ] **P0** `openOrders` 每行**同时**带 `clientOrderId` 与 `id`：恢复读前者，对账读后者。
- [ ] **P0** 知道**停会话会撤单**：核心对你 `openOrders` 的每一行调一次
  `cancel(account, clientOrderId)`。别把别人的单混进来。
- [ ] **P0** 出站用 `scope.egress(connectionId?)`，**每次请求重新取**。
- [ ] **P0** `place` 里不重复做风控/仓位/频率判断，也不写「意图日志」—— 核心先落
  `intent`+`ack` 再调你。
- [ ] **P0** 市价单自己兜底：HTTP 门拒 live 市价，动作路径不查 `orderTypes`。
- [ ] **P1** `selectable: false` 只从「可新建」隐藏，不删注册表。
- [ ] **P1** paper 的 bar/instrument/funding 来自 `scope.paper`；手续费/保证金/资金费入账
  仍在你这边。
- [ ] **P1** 账本自己持有时 `readState`/`restoreState` 配对；坏数据**抛错**，不静默清空。

## 3 · 凭据

- [ ] **P0** 密钥走 `credentialStore` / `credentials`；**不进 manifest、日志、错误、测试
  夹具**。
- [ ] **P0** 只在调用点读（`read` 不缓存，改 Key 下一次操作生效）。
- [ ] **P0** 值不落账户/连接文件：连接只存 `credentialHint`，账户只有 `credentialRef`。
- [ ] **P0** 缺凭据**明确报**：`probe` 把能力折成 `state: 'unauthorized'`，
  `place`/`openOrders` 抛 `unauthorized`。
- [ ] **P0** 写空字符串 = 保留原值；清空用 `remove`。
- [ ] **P1** `idOf` 缺省 `connectionId ?? id` —— 受管账户与连接共用一把钥匙。
- [ ] **P1** 值只在三个口子进你的存储：`adapter.credentials.write`、
  `probe(input).credentials`、`executor.credentials.write`；别在别处缓存。
- [ ] **P1** `ctx.invest.credentialStore` 先 `typeof` 探测再传。

## 4 · 会话、日志、对账（核心的事，别抢）

- [ ] **P0** 不自己写意图日志或重试队列：意图落盘、`unknown` 标记、恢复都归核心。
- [ ] **P1** 知道去重键是 **`actionId`**、不是 `clientOrderId` —— 同一张单可能被调两次，
  幂等自己兜（交易所侧 `clientOrderId`）。
- [ ] **P1** 对账只覆盖 `intent`/`ack`/`partial`；不实现 `reconcile`/`openOrders` 的账户
  **根本不参与**对账。
- [ ] **P1** `halt` 会拉总闸、`adopt` 会补 `order/adopted` —— `openOrders` 形状错了会被读成
  「挂单丢失」。
- [ ] **P1** 触发器只叫醒 agent，下单仍走同一条动作通道。

## 5 · 私有流（`balance` / `orders` / `positions` / `myTrades`）

- [ ] **P1** 与执行器**共用同一个凭据存储**；`credentialRef` 是连接 id，不是密钥。
- [ ] **P1** 宿主校验 `credentialRef` 归属，无授权回调即 `forbidden`（fail closed），空 ref
  是 `bad-args` —— 别自己信这个字符串。
- [ ] **P1** `ConnectionInit` **不带凭据**：自己按 `spec.credentialRef` 读 store。
- [ ] **P2** 这四个通道**目前没有浏览器消费者**：能用 ≠ 看得见。

## 6 · 测试

- [ ] **P0** 测试里**永远不下真单**：用假 adapter / 假执行器。
- [ ] **P0** 一条「`place` 抛错 → 不产生成交，`error.code` 原样透传」的用例。
- [ ] **P0** 一条「`place` 返回 `null` → 记 `unknown`」的用例。
- [ ] **P0** 一条「未知结果 → `orderStatus`/`openOrders` 能收敛」的用例。
- [ ] **P0** 一条「paper-only 切面不带 adapter 也能注册」的用例（走豁免就钉住它）。
- [ ] **P1** 一条「凭据缺失 → 明确的失败说明，不是崩溃」的用例。
- [ ] **P1** 真实页面里真实凭据只跑**只读**方法（`fetchBalance`），且用 opt-in 环境变量。

## 7 · 症状速查

| 症状 | 先查 |
|---|---|
| 注册被拒：缺 adapter | §1 第一条（只有 paper-only 豁免） |
| 注册被拒：market 多但没 perMarket | §1 第三条 |
| 注册被拒：executor 不在闭集 | §1 第六条（V6）：`executorIds` 是否按 `modesFor` 收窄过 |
| adapter 注册抛 `already registered` | §1 第八条：一个 adapter 只挂一份 manifest |
| 账户页没有连接入口 | adapter 的 `probe`/`cards` 没给账户卡 |
| 账户页 `executor-missing: …` | 卡上的 `executorId` 没注册；或工厂 `create` 抛错 |
| 下单成功但界面不显示 | `place` 返回形状：`resting`、`qty`+`price` 有没有被认出来 |
| 单子一直「未知」 | 没实现 `orderStatus`/`openOrders`；或抛错没带封闭码 |
| 改了代理不生效 | 缓存了 `scope.egress()` 的结果 |
| 对账报「挂单丢失」 | `openOrders` 的行缺 `clientOrderId` 或 `id` |
| 停会话把别人的单撤了 | 你在 `openOrders` 里返回了不归你撤的行 |


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
