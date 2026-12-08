# Longbridge E2E 故事

真实 DSH 页面点击 + 截图。`scripts/e2e.mjs` 把启动环境里的 Longbridge 凭据传给
`dsh web`,宿主里的插件再按 `LONGBRIDGE_OAUTH_TOKEN` / `LONGBRIDGE_CLIENT_ID`
(或 Legacy 三项)解析;凭据**不写进** profile、设置文件或仓库。

| 故事 | 覆盖 | 产物(`artifacts/e2e/results-*/`) |
| --- | --- | --- |
| `venues/longbridge/01-quote-chart.spec.ts` | 导入 `LONGBRIDGE:700.HK` / `D` → 真实 `/data/longbridge/bars` 200 → 画出 K 线 → 设置里看见插件源;第二条用 `AAPL.US` 证明美股同一套 venue | `longbridge-hk-daily.png`、`longbridge-us-daily.png`、`longbridge-installed.png` |
| `ui/02-account.spec.ts` | 设置 → 交易所连接 → 长桥探针成功 → 派生账户卡 → 组合快照读到现金/权益 → 交易账户页出现受管账户 | `longbridge-probe.png`、`longbridge-connected.png`、`longbridge-portfolio.png`、`longbridge-accounts.png` |

## 运行

行情:

```bash
LONGBRIDGE_OAUTH_TOKEN=... LONGBRIDGE_CLIENT_ID=... \
DSH_E2E_PATH=e2e/integrations/dsh-invest-provider-longbridge/venues/longbridge/01-quote-chart.spec.ts pnpm run e2e:run
```

账户/交易(必须用**勾了账户/交易 scope** 的 OpenAPI 凭据):

```bash
LONGBRIDGE_OAUTH_TOKEN=... LONGBRIDGE_CLIENT_ID=... LONGBRIDGE_E2E_ACCOUNT=1 \
DSH_E2E_PATH=e2e/integrations/dsh-invest-provider-longbridge/ui/02-account.spec.ts pnpm run e2e:run
```

## 已知

- 长桥没有全量标的目录 `/data/longbridge/symbols` 会回 404(与行情无关);故事用
  **导入布局**指定标的,不依赖目录。
- 行情 scope 的 OAuth token 在 `/v1/asset/account` 上回 `403308`;账户故事因此用
  `LONGBRIDGE_E2E_ACCOUNT=1` 显式开关,并在缺 scope 时跳过而不是误报插件坏了。
- 故事不提交真实订单(只读探针 + 组合快照);下单路径由 `tests/executor.spec.ts`
  的假出站面覆盖,避免 e2e 动到真钱。
