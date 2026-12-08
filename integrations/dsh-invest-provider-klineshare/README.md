# dsh-invest-provider-klineshare

把 **KlineShare A 股 / ETF** 注册进 `dsh-invest` 的行情面。

## 数据

- 标的目录：需要 API Key。
- K 线：A 股股票、ETF；周期见 manifest。
- 实时报价：`quote` 切面。
- 推送：个股 Tick WebSocket。

## API Key

manifest 声明 `requiresApiKey`。Key 的解析顺序：

1. `cordis.yml` 的 `config.apiKey`（明文逃生口）；
2. `config.apiKeyEnv` 指向的凭据域引用（默认 `KLINESHARE_API_KEY`）；
3. 启动环境里的同名变量。

也可以在插件页的「提供商配置」里保存。工作区 `.env` 同样参与解析。

## 数据来源

KlineShare A 股 / ETF 的公开 HTTP / WebSocket API。本包与供应方没有隶属或合作关系。
