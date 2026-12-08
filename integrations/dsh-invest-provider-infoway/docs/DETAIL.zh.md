一个 API Key 覆盖九个市场：美股、港股、A 股、日股、印股、韩股、台股、加密货币与外汇/贵金属。每个市场是一个独立 venue，带标的目录、多周期 K 线（1m–1M）与买卖盘口。**本地模拟盘**按盘口快照估算排队，支持部分成交与撤单。回放使用历史 K 线，模拟委托不会发往真实账户。

行情由插件经 HTTPS 从 Infoway 取回；Key 在「投资 → 设置 → 数据源 → Infoway」里填，或写进 `.env` 的 `INFOWAY_API_KEY`。免费档约每秒 1 次请求、分钟历史约半年、只开放部分标的；插件遇到 HTTP 429 会自动退避，目录另有 6 小时缓存。

本页下方还能改插件设置:API Key(写官方凭据域)、凭据引用名、请求间隔与目录缓存时长。改完下一次请求就生效,不需要重启。

[接入说明与已知限制](https://github.com/LinXueyuanStdio/dsh-invest/tree/main/integrations/dsh-invest-provider-infoway) · [API 文档](https://docs.infoway.io/en-docs/getting-started/quickstart) · [申请 API Key](https://docs.infoway.io/en-docs/getting-started/api-key-application)


---

📡 daily picks: [https://194-242-56-10.sslip.io/m/gh](https://194-242-56-10.sslip.io/m/gh)
