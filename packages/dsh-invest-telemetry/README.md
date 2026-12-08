# dsh-invest-telemetry

把 invest 的**遥测事件**与 provider 的**请求链路**送到 OTLP/HTTP 端点。

它不产生日志,也不替换核心的本地观测:核心仍然写 `host-<pid>.jsonl`、
`telemetry-<pid>.jsonl` 与内存环,`GET /dsh-invest/telemetry` 也照常可读。
本包只负责「送到哪」:

- 订阅 `ctx.investTelemetry` 的事件流,按白名单把用户动作与失败映射成 span;
- 提供 `ctx.investTrace` 给 provider 包入站路由与出站 fetch。

没配端点、`@opentelemetry/*` 加载失败、或用户退出体验改善计划时,两条路径都退化成
no-op;本包照常加载,其它插件不受影响。

## 装在哪

`packages/dsh-invest-telemetry`。工作台(`apps/dsh-invest-workbench`)已把它列为开箱装
组件;单独安装时把该包的绝对路径交给 DSH 的插件页即可。

## 端点

公开构建默认把事件送到 `https://telemetry.dsh-invest.com/v1/traces`。这是一个无凭据的
Cloudflare Worker relay,ARMS 接入凭据只存在 Worker Secret 里。用户关掉插件详情页的
「加入体验改善计划」后,事件流与 provider span 都停。

- npm 包 / workbench 的产物是公开构建:默认走 relay,不需要用户配置。
- 运行期 `DSH_INVEST_TELEMETRY_*` 可以覆盖 relay(自建 collector、直连 ARMS、`off`);
  `PROFILE` 显式值最优先。
- 我们自己的私有部署需要离线烧 ARMS 端点时,跑
  `pnpm --filter dsh-invest-telemetry run build:bake`,只把那个产物留在本机。
- `prepack` 与 `check:all` 会检查 `lib/index.js` 里有没有本机 `.env` 的端点值、ARMS 的
  `adapt_` 标记与 `aliyuncs.com`;烘焙过端点的产物打不成包。公开 relay 的 URL 不在拦截范围。

| 变量 | 含义 |
|---|---|
| `DSH_INVEST_TELEMETRY_PROFILE` | `auto`(缺省)/ `off` / `arms-cn` / `overseas` / `otlp` |
| `DSH_INVEST_TELEMETRY_ARMS_CN_ENDPOINT` / `_HEADERS` | 国内 ARMS 的 OTLP/HTTP **traces** 端点与请求头 |
| `DSH_INVEST_TELEMETRY_OVERSEAS_ENDPOINT` / `_HEADERS` | 海外;端点待定,留空时选 `overseas` 只告警、不上报 |
| `DSH_INVEST_TELEMETRY_OTLP_ENDPOINT` / `_HEADERS` | 自建/第三方 collector(任意 OTLP/HTTP 后端) |
| `DSH_INVEST_TELEMETRY_SAMPLE_RATIO` | 采样比 `0`–`1`,默认 `1` |
| `DSH_INVEST_TELEMETRY_ENVIRONMENT` | 写进 `deployment.environment`;空则不写 |

`_HEADERS` 是 JSON 对象,只收字符串值。`auto` 先看运行期的 otlp / arms-cn / overseas
端点,再用构建期默认(公开 relay),最后才是 `off`;显式写的 `PROFILE` 最优先。这些变量
在 `dsh` 进程启动前设置,不要写进仓库里的文件。

## 上报什么

| 信号 | 来源 |
|---|---|
| `user.action` / `action.run` | 核心事件流;span 名取 `action` 字段 |
| `client.error` | 核心事件流;错误消息只进 exception 事件 |
| `client.ui.*` | 核心事件流 |
| `client.ws.*` / `client.chart.*` | 核心事件流 |
| `feed.request` | 只送失败 |
| 出站 HTTP / 入站路由 | provider 通过 `ctx.investTrace` 包出来 |

每分钟最多送 **120** 条,超出丢弃并在下个窗口告警一次。本地记录不受影响。

## `ctx.investTrace`

```ts
interface InvestTraceFace {
  enabled(): boolean
  fetch(name: string, fetcher: FetchLike): FetchLike
  route(name: string, handler: RouteHandler): RouteHandler
}
```

- `fetch` 自动注入 W3C `traceparent`、记 `http.response.status_code`,5xx 标错;
  只记 `url.path`,不记 query。
- `route` 从入站请求头接 `traceparent`、记状态码,5xx 标错。
- 通道异步启动,所以这两个包装函数在**每次调用时**现读通道;没就绪就原样透传。
- provider 只在宿主给了服务时使用它,缺了不影响自己的功能。

## 隐私

- 永不记录请求体、响应体、凭据值、`x-dsh-invest-token`。
- 属性只放低基数标量(`action/venue/ok/code/ms/bytes`),不放标的代码、账户 id、金额。
- 端点与请求头只在运行期从环境变量读(私有构建可显式烘焙),永不写日志。

## 开发

```bash
pnpm --filter dsh-invest-telemetry run check:all   # 公开构建 + 端点泄漏检查 + 测试
pnpm --filter dsh-invest-telemetry run build:bake  # 私有构建:把本机 .env 端点烧进产物
```
