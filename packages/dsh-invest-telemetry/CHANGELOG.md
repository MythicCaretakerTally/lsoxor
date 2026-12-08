# Changelog

## 0.1.0

- 新插件 `dsh-invest-telemetry`:把 viben provider 里的云 trace 实现搬成独立包。
  - 订阅 `ctx.investTelemetry`,按白名单把事件送 OTLP;
  - 提供 `ctx.investTrace`(`fetch` / `route` / `enabled`),provider 用它包出站
    fetch 与入站路由;
  - 端点环境变量改用 `DSH_INVEST_TELEMETRY_*`,构建期注入名改为
    `__INVEST_TELEMETRY__`。
- **公开构建不再烘焙端点**:默认构建不读 `.env`;公开构建默认指向
  `telemetry.dsh-invest.com` 的无凭据 relay,所有用户开箱上报,用户开关可退出。
  需要离线烧 ARMS 端点的私有部署显式跑 `build:bake`。`prepack` / `check:all` 会拒绝把
  含本机端点或 ARMS 标记的产物打包,避免把凭据发到公共 registry。
- OTLP exporter 通过 agentFactory 使用 keepAlive=false 的直连 agent,避免部分 Node/代理环境下导出请求挂住。
