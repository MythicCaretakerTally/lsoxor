# dsh-invest-provider-defillama

把 **DeFiLlama** 的链 TVL 与稳定币流通量注册进核心 `dsh-invest` 的数据面。
免 Key、零运行期依赖。

装上它，宿主多出三个可订阅的 dataset：

```text
defillama:chains       按 TVL 降序的链清单（前 N 条）与全部链合计
defillama:chain-tvl    单条链的逐日 TVL（最近 N 天）
defillama:stablecoins  按流通量降序的美元稳定币（前 N 条）与全部合计
```

卸掉它，依赖它们的卡片显示 `dataset-missing`，其它界面不受影响。

## 端点

| dataset | 上游 | 实测（2026-11-28） |
|---|---|---|
| `defillama:chains` | `https://api.llama.fi/v2/chains` | 200 / 58 KB，426 条链 |
| `defillama:chain-tvl` | `https://api.llama.fi/v2/historicalChainTvl/{chain}` | 200 / 124 KB，`Ethereum` 3350 个点 |
| `defillama:stablecoins` | `https://stablecoins.llama.fi/stablecoins?includePrices=true` | 200 / **587 KB**，467 种资产 |

出站统一带 UA：

```text
dsh-invest-provider-defillama/0.1 (+https://github.com/LinXueyuanStdio/dsh-invest)
```

## dataset 一：`defillama:chains`

按 TVL 降序取前 N 条。上游返回的顺序**不是**按 TVL 排的，排序由包内自己做。

| 参数 | 必填 | 说明 |
|---|---|---|
| `limit` | 否 | 1–200，缺省 50。 |

```json
{
  "chains": [
    { "name": "Ethereum", "tvl": 36536878181.64847, "tokenSymbol": "ETH", "chainId": 1 },
    { "name": "Base", "tvl": 4647779095.668531, "chainId": 8453 },
    { "name": "Solana", "tvl": 4640904791.901122, "tokenSymbol": "SOL" }
  ],
  "totalTvl": 68305436790.54247
}
```

- `tvl` 单位是**美元**，不是代币数量。
- `tokenSymbol` / `chainId` 在上游为 `null` 时**省略**（Base 没有原生代币，Solana 的
  `chainId` 是 `null`）—— 不在载荷里写 `null`，调用方不必区分「没有」和「是 null」。
- `totalTvl` 是**全部 426 条链**的合计，不是 `chains` 切片那 N 条的和。切片的和调用方
  自己加一遍就有；「DeFi 总 TVL」只有上游这一份。

## dataset 二：`defillama:chain-tvl`

| 参数 | 必填 | 说明 |
|---|---|---|
| `chain` | 否 | 链名，缺省 `Ethereum`。字母/数字/空格/`-`/`.`，1–40 字符；大小写不敏感（上游自己也不区分）。 |
| `limit` | 否 | 1–2000，缺省 365。取**尾部**最近 N 天。 |

```json
{
  "chain": "Ethereum",
  "points": [
    { "date": "2026-11-27", "tvl": 36579788508 },
    { "date": "2026-11-28", "tvl": 36445059283 }
  ]
}
```

- 上游的 `date` 是 **epoch 秒**（不是毫秒），包内按 **UTC** 折算成 `YYYY-MM-DD`。
- `points` 升序（旧 → 新）；`limit` 截的是尾部，最早的点不会混进「最新」。
- 上游这个端点没有窗口/条数参数，一次回整段历史（`Ethereum` 约 124 KB）；`limit`
  只在解析后截尾部。5 分钟缓存让重复读取不至于每次都拉全量。
- 链不存在时上游回 **404**，包内折 `not-covered`（不是 `upstream-error`：重试无益）。
- 空数组是合法的：`{ "chain": "...", "points": [] }`。

## dataset 三：`defillama:stablecoins`

| 参数 | 必填 | 说明 |
|---|---|---|
| `limit` | 否 | 1–100，缺省 30。 |

```json
{
  "stablecoins": [
    { "name": "Tether", "symbol": "USDT", "pegType": "peggedUSD", "circulating": 173495084333.6472, "circulatingPrevDay": 173601822661.7746 },
    { "name": "USD Coin", "symbol": "USDC", "pegType": "peggedUSD", "circulating": 69381534383.55743, "circulatingPrevDay": 69209537152.97131 }
  ],
  "totalCirculating": 282916922701.2008
}
```

- 按 `circulating` 降序取前 N 条；`totalCirculating` 是**全部**美元稳定币的合计
  （不是切片那 N 条的和）。
- 只收 **`peggedUSD`** 口径。上游还有 EUR / JPY / VAR 等口径，它们的 `circulating`
  是各自币种，混进同一个合计就是不同币种相加 —— 所以这些资产整条跳过。
- `circulatingPrevDay` 在上游为 `{}`（部分资产前一日没有数）时**省略**。
- 空资产表是合法的：`{ "stablecoins": [], "totalCirculating": 0 }`。

### 为什么要裁剪

上游 `/stablecoins` 是 **587 KB**，因为每种资产都带 `chainCirculating` 的逐链拆分
（数百到数千条链，每链还有四个时点）。而 dataset 载荷上限是 **512 KiB**
（`DATASET_PAYLOAD_MAX_BYTES`），原样透传会在 `limit` 还不小的时候直接超限。

包内只读需要的五个字段：`name` / `symbol` / `pegType` /
`circulating.peggedUSD` / `circulatingPrevDay.peggedUSD`，其余字段（`chainCirculating`、
`chains`、`price`、`priceSource`、`gecko_id` …）在解析时丢弃。`limit` 上限 100 也让
载荷远低于上限：真实数据下 30 条的载荷约 4 KB。`tests/` 里有一条用例把真实的
Tether 行挂上 6000 条逐链拆分（> 512 KiB）跑一遍，钉住「输出小于 4 KiB」。

## 限流

- 免 Key，共享匿名配额。三个 dataset 的轮询下限 `minIntervalMs` 与缓存 TTL
  `cacheTtlMs` 都是 **5 分钟**；日更的聚合数据比这更快只会把同一天的数重读一遍。
- 上游回 **429** → `rate-limited`（可重试）；**5xx / 形状变化** → `upstream-error`；
  **404** → `not-covered`；参数不合法 → `bad-args`（核心折 `bad-request`）。
- 不要轮询 `/protocols`（整表 9.7 MB）：本包只接上面三个端点。

## 单位与口径（别顺手换算）

- TVL 与流通量都是**美元**；epoch 秒只在解析时用，载荷里是 `YYYY-MM-DD`。
- 稳定币的 `circulating` 是**流通量**，不是市值（没有乘价格）；`price` 上游有，本包不读。
- `totalTvl` / `totalCirculating` 是**全量合计**，与 `limit` 无关。
- 链名直接作为路径段（`/historicalChainTvl/OP Mainnet` → `%20` 编码），不做别名映射：
  上游认什么名字就传什么，认不出就是 404 → `not-covered`。

## 与核心的许可边界

核心 `dsh-invest` 是 MIT，本包也是 MIT。`dsh-invest` 只作为 `peerDependencies` 引用，
不随本包分发；本包零运行期依赖。
