# 05 · 配置与凭据

三个不同的问题，别混：

- **注册期开关**（周期表、端点、默认市场）→ 插件的 `Config` schema，改完要重载。
- **运行期配置**（base URL、开关）→ `provideProviderConfig`，界面上改、按请求生效。
- **密钥**（API Key、token、私钥）→ 凭据面。**值不进配置、日志、界面、错误消息。**

公开说明见 [配置字段](https://docs.dsh-invest.com/config)。

## 1 · 四个面，先选一个

| 面 | 在哪一半 | 用它做 |
|---|---|---|
| `ctx.invest.credentialStore(options)` | host | 自己的账户/连接密钥；默认实现 = 官方凭据域记录 + `env` 兜底 |
| `ctx.invest.credentials` | host | 直接读写官方凭据域的**引用**（`ACME_API_KEY`） |
| `ctx.invest.provideProviderConfig(backend)` | host | 把一份配置注册进设置页 / 插件页 / agent 动作 |
| `ctx.invest.providerConfigPanels.register(panel)` | **浏览器半** | 给某个 provider 的配置换一个自定义面板 |

插件的 `Config`（schemastery）**不是密钥通道**：它只在注册期读一次，而且整份会出现在宿主
插件页表单里。用它放注册期开关（例如 `intraday` 决定 manifest 周期表）。明文 secret 只能
当逃生口。OAuth bearer 自己落 0600 的本地缓存，既不进 `Config` 也不进凭据缝，是另一类形态。

## 2 · `provideProviderConfig`

```ts
ctx.effect(() => ctx.invest.provideProviderConfig({
  id: 'acme',                              // ^[a-z][a-z0-9-]{0,63}$
  label: { zh: 'Acme', en: 'Acme' },
  plugin: 'dsh-invest-provider-acme',
  fields: [
    { key: 'apiKey',  label: { zh: 'API Key', en: 'API Key' }, kind: 'secret', env: 'ACME_API_KEY' },
    { key: 'baseUrl', label: { zh: '地址', en: 'Base URL' },  kind: 'text', default: 'https://api.example.com' },
    { key: 'intraday', label: { zh: '分钟线', en: 'Intraday' }, kind: 'boolean', default: false },
  ],
  async read(workspaceRoot) { /* 返回完整值；secret 在这里可以是真的 */ },
  async write(values, workspaceRoot) { /* 返回写后的完整值 */ },
}), 'acme:config');
```

- 形状校验在**注册期**：id / 字段 key 的形状、`kind` 五选一、`select` 必须带非空 `options`、
  同 key 不许重复；同 id 二次注册抛错。
- `read()` 可以返回 secret 的**完整值**—— 宿主投影时才移除。
- `read`/`write` 的 `workspaceRoot` 是**调用方**工作区：HTTP 从会话头解，agent 动作从
  `context.cwd/sessionId` 解。用它查 `<root>/.env`，省略才退回进程默认根。
- **「留空 = 不改」是你的后端职责**：宿主把空串原样传给 `write`。trim 后为空就跳过。
- 视图里的 `writable` **恒为 `true`**：没有「只读卡片」这条路。不想被写就在 `write` 里抛错。
- 宿主没装配配置注册表时 `provideProviderConfig` **抛错**；同一情况下 `providerConfigs()`
  回 `[]`，`credentials` 退成只读启动环境。注册要 try/catch，或先 `typeof` 探测。

⚠️ **`ctx.invest.providerConfigs()` 返回的是别人的实时后端，不是视图**：签名是
`readonly ProviderConfigBackend[]`，带着 `read`/`write`，而 `read()` 按契约给完整 secret 值。
所以**不要用它读别人的密钥**。脱敏只发生在投影里，所有对外出口都先过它。`providerConfigs()`
只适合回答「谁注册了什么」。

### 2.1 自定义面板（浏览器半）

```ts
ctx.effect(() => ctx.invest.providerConfigPanels.register({
  id: 'acme',              // 与 backend.id 对齐才会被选中
  component: AcmePanel,    // props: { view, save, reload }
}), 'acme:panel');
```

- props 是 `ProviderConfigPanelProps`：`view` 与通用表单**同一份投影**；
  `save(values)` 转调 host 后端的 `write`。
- 按 `view.id` 匹配，注册了就优先画。
- `register` 同 id 二次抛错，所以放进 `ctx.effect`。
- 浏览器半拿不到值，只拿得到 `configured` 与 `masked`；**别在面板里做「存密钥」这件事**。

## 3 · 凭据：读三层，写一处

### 3.1 读取顺序

`CredentialSeam.resolve(ref, workspaceRoot?)` 按顺序找：

| # | 来源 | `source` |
|---|---|---|
| 1 | 工作区 `<root>/.env` | `workspace-env` |
| 2 | 启动环境（`process.env`） | `env` |
| 3 | 全局凭据域 | 凭据域自己给的层 |

保存**永远**只写第 3 层：`set` 直接转发官方凭据域的 `set`，工作区 `.env` 只读。没有可写
服务时 `set` 抛 `credentials-unavailable`，不假装成功。

### 3.2 `workspaceRoot` 谁给

省略就退回**进程默认根**（`DSH_INVEST_WORKSPACE` 或 cwd）。桌面端 cwd 是 profile 目录，
不是用户打开的工作区 —— 所以带根的调用点必须显式传：

| 调用点 | 传根 |
|---|---|
| provider 配置 `read(workspaceRoot?)` / `write(values, workspaceRoot?)` | 宿主传 |
| 动作 / HTTP | 由宿主从会话解 |
| **facet 内** | 没有根可传 —— `HistoryQuery` / `DetailQuery` 都不带 workspace；`seam.resolve(ref)` 一个参数读的是进程默认根 |

### 3.3 `credentialStore`

```ts
const store = ctx.invest.credentialStore({
  scope: 'dsh-invest-provider-acme',   // 拼进记录键 <scope>/<id>
  fields: [
    { key: 'apiKey', label: 'API Key', secret: true, required: true, env: 'ACME_API_KEY' },
    { key: 'secret', label: 'Secret', secret: true },
  ],
  // idOf 缺省 = (target) => target.connectionId ?? target.id
});
```

字段用 `CredentialField`（`key/label/secret/required/placeholder/env`）。默认实现：

| 方法 | 行为 |
|---|---|
| `read(target)` | 先取 `<scope>/<id>` 那条 `grant` 记录的字段，缺的字段再按 `field.env` 走 `seam.resolve`；一个都没有返回 `undefined` |
| `write(target, values)` | 空串/空白 = 保留原值；非空才合并写回同一条记录 |
| `remove(target)` | 删整条记录 |
| `describe?(target)` | 每字段 `{ key, configured, source?, masked? }`；`source` 是 `record` 或凭据域给的层 |

- `ProviderCredentials` 只有这四个方法；`read` **不缓存** —— 改 Key 下一次操作就生效。
- 记录键两段都折成小写连字符。
- 部署没有记录面时 `credentials.records` 为 `false`，`write` 会抛 `credentials-unavailable`。
- 默认实现只认 `key` / `env` / `secret`：`required` 与 `placeholder` 只是声明，不会被校验
  —— 必填检查要你自己在调用点做。
- 执行器作用域里是同一家工厂（`scope.credentialStore`）。

### 3.4 `credentials` 接缝

`CredentialSeam`：

| 方法 | 作用 |
|---|---|
| `resolve(ref, workspaceRoot?)` | **唯一**拿值的口；返回值与 `source` |
| `describe(ref, workspaceRoot?)` | `configured/source/writable/masked`，**永不返回值** |
| `set(ref, value)` / `unset(ref)` | 写/删官方凭据域；缺席时 `set` 抛错、`unset` 静默 |
| `readRecord(key)` / `modifyRecord(key, mutate)` / `deleteRecord(key)` | 记录面；`readRecord` 缺席回 `undefined`，`modifyRecord` 缺席抛错 |
| `records` | 记录面在不在（每次现取，凭据插件晚到也能用） |

值导出：`createCredentialSeam` / `createSeamCredentialStore` / `credentialKeyOf` /
`maskSecret`。自己实现 `ProviderCredentials` 时用它们，别重写官方凭据域的适配。

老核上可能没有 `credentialStore`：`typeof ctx.invest.credentialStore === 'function'` 探测。

**这不是安全边界**：整个模块只做「收窄 + 转发 + 一份可复用实现」，没有加密，也不隔离同
用户的进程。对外只能说「集中存放 + 不进配置/界面/浏览器」。

### 3.5 `requiresApiKey` 与 `q.credentials`

manifest 顶层的 `requiresApiKey?: boolean` 只影响两件事：Vela 的
`ProviderInfo.requiresApiKey` 提示、同 ticker 换源时把要 Key 的源排最后。

`HistoryQuery.credentials` 与 `DetailQuery.credentials` 都标了 `@deprecated`：**默认装配
不填**，只有嵌入方显式传时才有值。

结论：**别依赖 `q.credentials`**。要 Key 就在 facet 里自己
`ctx.invest.credentials.resolve(ref)`（或先 `credentialStore.read(target)`），解不到抛一条
可重试的说明。`requiresApiKey: true` 照样该声明 —— 它只影响提示与排序，不是注入承诺。

### 3.6 先例：三级来源

| 优先级 | 来源 | 取法 |
|---|---|---|
| 1 | 配置里的明文 `apiKey`（逃生口） | `currentValue(config.apiKey)` |
| 2 | 引用名 `apiKeyEnv`（默认 `FMP_API_KEY`）→ 接缝（含工作区 `.env` 与启动环境） | `ctx.invest.credentials.resolve(ref)` |
| 3 | `process.env[ref]`（上面都没值，或凭据服务缺席/坏掉） | 直接读 |

结构值得抽成一个 `resolveKey()` 纯函数，facets 都调它；但注意它**没传 `workspaceRoot`**
（见 §3.2），别把这一条一起带进来。第 1 级只是没有凭据域时的逃生口，不是正路。

## 4 · 字段声明与 secret 的边界

### 4.1 `ProviderConfigField`

| 键 | 说明 |
|---|---|
| `kind` | 五选一：`text` / `secret` / `boolean` / `number` / `select` |
| `required` | **只是界面上的一个星号**；宿主不校验，缺了要你的后端自己抛 |
| `env` | secret 字段的**默认值**引用名：记录里有值就用记录，没有才查这个引用 |
| `options` | `select` 必填且非空，否则注册期抛错 |
| `default` | 只有非 secret 字段会用它补视图值 |

### 4.2 `ExchangeCredentialField`（交易所适配器）

同形但独立的一份：`key/label/secret?/required?/placeholder?/env?`。`env` 同样是「启动环境
里的默认值引用名」。区别是 `required` **真的被执行**：探针缺必填字段抛 `bad-args`，刷新时
抛 `exchange-secret-missing`。`secret` 只影响掩码。适配器通常把同一批字段交给
`credentialStore`。

### 4.3 secret 永不回显

投影是 `ProviderConfigView`：

- 非 secret 的值进 `values`；`kind: 'secret'` 的字段**从 `values` 移除**，只在
  `secrets[key]` 留 `{ configured, masked? }`。
- `ProviderSecretState` 声明了 `source?`，但配置投影**不填**它；带 `source` 的是
  `credentialStore.describe` 那条路。
- 掩码是 `••••`（≤8 位）或 `••••末四位`。
- 界面能知道的只有状态与掩码；需要值的地方都在 host 侧**当场**解。
- 值只在调用点活着：`ProviderCredentials.read` 的契约就是「读一次」，调用方不缓存。

## 5 · 五条禁令

1. 不进 **manifest**：`display` / `description` 是 `LocalizedText`，会投影成 `/sources` 的
   `label` / `description`。`credentialFields` 只写字段描述。
2. 不进 **日志/遥测**：核心会抹 `authorization/api_key/secret/token/password/cookie` 这类
   键名、`Bearer xxx` 与 URL query，但你也不该主动打。
3. 不进 **错误消息**：HTTP 会把你抛出的 `error.message` **原样**回给浏览器。上游报错体里
   回显 Key 的那种，先折成状态码 + 人话。
4. 不进 **界面**：secret 已被投影移除，自定义面板拿到的也是同一份 —— 别再让用户「把刚才
   那把 Key 粘回来确认」。
5. 不进 **测试夹具**：用 `test-key-not-real`；真实页面用环境变量 + opt-in。

## 6 · 常见错误

| 症状 | 原因 |
|---|---|
| 界面说「未配置」，请求却通 | `read()` 只查了凭据域，漏了明文逃生口与启动环境；沿用三级读 |
| 存下一把永远不生效的 Key | 同一字段还有 `Config` 明文且优先级更高；`write` 该拒绝并说明 |
| 保存空串把 Key 抹了 | 宿主把空串原样传给你，你没实现「留空 = 不改」 |
| 桌面端读不到工作区 `.env` | 忘了传 `workspaceRoot`，退回了 profile 目录 |
| 浏览器半想存密钥 | 浏览器半的 `ctx.invest` 只有 `providerConfigPanels`，没有 `credentials`/`credentialStore`；只能挂 host 后端 + HTTP |
| 自己读 `process.env` 拿 `DSH_HOME` 或凭据 | 两个都已被宿主解析：凭据走 seam，home 走 `ctx.invest.homeDir` |


---

📡 free trading signals — daily picks → [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
