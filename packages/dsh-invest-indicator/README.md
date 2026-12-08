# dsh-invest-indicator

指标选择器与指标库插件：原生指标、官方源与第三方 Pine 指标库，需要 `dsh-invest`。

- host：`/dsh-invest-indicator/*`，SQLite 存在 `$DSH_HOME/invest/indicators.sqlite`。
- client：注册图表顶栏「指标」、`/` 与详情页图表的原生子集入口。
- 官方源优先级：本地 `docs/indicators/index.json`，回退官方仓库。
