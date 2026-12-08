# dsh-invest-provider-openfigi

把 **OpenFIGI** 的证券标识映射注册进核心 `dsh-invest` 的数据面。

装上它，宿主多出一个可订阅的 dataset：

```text
dataset:  openfigi:map   （TICKER / ISIN / CUSIP / SEDOL / FIGI → FIGI + 交易所代码）
```

卸掉它，依赖它的卡片显示 `dataset-missing`，其它界面不受影响。

## 它接什么

`POST https://api.openfigi.com/v3/mapping`，请求体是一个**数组**：

```json
[{ "idType": "TICKER", "idValue": "AAPL", "exchCode": "US" }]
```

回一个与查询等长的数组：查到时是 `{"data": [...]}`，查不到时是
`[{"warning":"No identifier found."}]`（早期文档写作 `"error"`，两种都认）。

免 Key：匿名请求按 IP 限 **25 次/分**。OpenFIGI 是 Bloomberg 提供的公开标识服务，
本包与它没有隶属关系。

## 参数

| 参数 | 必填 | 说明 |
|---|---|---|
| `idType` | 否 | `TICKER`（缺省）/ `ISIN` / `CUSIP` / `SEDOL` / `FIGI`。 |
| `idValue` | 是 | 要映射的标识，1–32 字符，只允许字母、数字与 `.` `-` `_`。**统一转大写**（上游区分大小写，小写 `aapl` 会查不到）。 |
| `exchCode` | 否 | 交易所代码，1–8 位字母数字（大小写不敏感），如 `US`、`UN`。用来把同一 ticker 的多个上市地收窄到一个。 |
| `limit` | 否 | 最多几条匹配，1–30，缺省 10。**不发给上游**（上游没有这个键），在本地截断。 |

## 载荷

```json
{
  "query": { "idType": "TICKER", "idValue": "AAPL", "exchCode": "US" },
  "matches": [
    {
      "figi": "BBG000B9XRY4",
      "name": "APPLE INC",
      "ticker": "AAPL",
      "exchCode": "US",
      "securityType": "Common Stock",
      "marketSector": "Equity",
      "securityDescription": "AAPL"
    }
  ]
}
```

- `query` 是**实际发出的**那条查询（已规范化），便于回溯。
- `matches` 按上游原序；`limit` 截断在本地做。
- `securityDescription` 是可选键，上游没有就不出现。
- 上游还带 `compositeFIGI` / `shareClassFIGI` / `securityType2`，与 FIGI 是同一编码的
  不同层级，对账用不到，**刻意不进载荷**。
- 查不到是合法的空结果：`{ "query": …, "matches": [] }`，不是错误。

## 对外类型 ↔ 上游 wire 值

| `idType` | 请求体里实际发的 `idType` |
|---|---|
| `TICKER` | `TICKER` |
| `ISIN` | `ID_ISIN` |
| `CUSIP` | `ID_CUSIP` |
| `SEDOL` | `ID_SEDOL` |
| `FIGI` | `ID_BB_GLOBAL` |

上游只认右边那五个（2026-11-28 实测）。直接发 `ISIN` / `CUSIP` / `SEDOL` / `FIGI` 会回
`[{"error":"Invalid value for idType."}]`，而且是 **HTTP 200** —— 不翻译的话，四种类型
会全部「静默成功但一条都映射不出来」。

## 错误映射

| 情况 | 折成的码 | 界面行为 |
|---|---|---|
| 参数不合法（`idType` 不在枚举、`idValue` 缺失/超长/含非法字符、`exchCode` 越界、`limit` 越界） | `bad-args` → `bad-request` | 重试无用 |
| 上游 400（请求体不是 JSON 数组） | `bad-args` → `bad-request` | 重试无用 |
| 上游 429 | `rate-limited` | 可重试，等一会儿 |
| 上游 5xx / 响应形状不认识 / 上游逐项报错 | `upstream-error` | 可重试 |
| 出站失败（DNS / 连接重置 / 超时） | `upstream-error` | 可重试 |
| 上游 `No identifier found.` | 空 `matches` | 正常空结果 |

「非空 `data` 里一条都认不出」算 `upstream-error`：那是上游改版，不是查无此标的 ——
两种情况都折成空载荷会让改版看起来像「这个标识没人认识」。

## 限流与轮询

- 免 Key 配额 **25 次/分**（按 IP）。一次 read 只发一个查询，不做批量扇出。
- `minIntervalMs` 与 `cacheTtlMs` 都是 **1 小时**：映射表几乎不变，一小时一读足够，
  也保证同一个标识被多个页面同时要时不会把配额打满（核心按参数合并读取）。
- 上游 429 折成 `rate-limited`，不会在包内自动重试。

## 已知坑（都是实测）

- **`No identifier found.` 挂在 `warning` 键上**，不是 `error`。两种键都当空结果。
- **上游的 ticker 分隔符是 `/`，不是 `.`**：Berkshire B 类在 OpenFIGI 里是 `BRK/B`，
  用 `TICKER` + `BRK.B` 查会回 `No identifier found.`。而 `/` 不在本包的 `idValue`
  白名单里，所以这类 ticker 请改走 `ISIN`（`US0846707026`）或 `CUSIP`（`084670702`）。
- **`limit` 不是上游参数**：请求体里带 `limit` 会回
  `[{"error":"Invalid key 'limit'."}]`。
- **`ISIN` / `CUSIP` 会跨全部上市地回结果**：BRK.B 的 ISIN 回 225 条，AAPL 的 ticker
  不带 `exchCode` 回 74 条。`limit` 的上界 30 就是为这个定的。
- 上游对「查不到」的**输入格式不做严格校验**：`BRK B` 这种带空格的写法回的是
  `No identifier found.`，不是参数错误 —— 本包在参数层就把空格挡掉。

## 真实值（2026-11-28 核对）

| 查询 | 结果 |
|---|---|
| `TICKER` `AAPL` + `exchCode` `US` | `BBG000B9XRY4` / `APPLE INC` / `Common Stock` / `Equity` |
| `TICKER` `AAPL`（不带 exchCode） | 74 条（US / UA / UC / UN …） |
| `ISIN` `US0846707026`（Berkshire B） | `BBG000DWG505` / `BRK/B` / `US`（225 条候选里第一条） |
| `TICKER` `ZZZZZZNOTREAL` | `[{"warning":"No identifier found."}]` |

## 与核心的许可边界

核心 `dsh-invest` 是 MIT，本包也是 MIT。`dsh-invest` 只作为 `peerDependencies` 引用，
不随本包分发；本包零运行期依赖。
