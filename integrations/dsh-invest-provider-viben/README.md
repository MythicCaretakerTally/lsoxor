# dsh-invest-provider-viben

**Viben 社区**接进 [`dsh-invest-home`](../../packages/dsh-invest-home) 首页的应用插件。

它向首页注入**两个社交 tab**（`dsh-invest-home.tabs` 席位）——关注（order 10）/
推荐（20）；发现（30）、热榜（40）与「今天炒什么」卡都由首页内建。

首页账号由 **`dsh-invest-ai`** 提供;本包不再注册登录协议,也不再画登录/注册面板。
host 侧的 OAuth、session 与邮箱登录路由仍保留给 host 级调用(见下表),浏览器半不调用它们。

## 安装(预发布通道)

本包只发 `next`,不随 [`dsh-invest-workbench`](../../apps/dsh-invest-workbench) 一起安装:

```bash
dsh plugin --profile web add dsh-invest-provider-viben@next
```

开发时按目录 link 安装:`dsh plugin --profile web add <repo>/integrations/dsh-invest-provider-viben`。

## 配置

插件页里给一行配置（loader 行 `config:`）：

| 字段 | 默认 | 作用 |
|---|---|---|
| `baseUrl` | `https://viben.linxueyuan.online` | 你的 Viben 部署地址（只接受 http/https） |
| `openBrowser` | `true` | host 级 OAuth 调用时用 **host 本机的默认浏览器**打开授权页；SSH/远程自动跳过 |

`baseUrl` 是 `.volatile()`：在插件页改完**下一次请求**就生效，不需要重载插件。
默认值是线上部署 `https://viben.linxueyuan.online`；本地开发用 `apps/web` 起在 3000 端口时，
把 `baseUrl` 改成 `http://localhost:3000`。

## 它做什么

### host 半：本机代理，只读 + 登录

| 路由 | 方法 | 说明 |
|---|---|---|
| `/dsh-invest-viben/session` | GET | 纯本地读会话；只回 `anonymous` / `authenticated`，不等上游 |
| `/dsh-invest-viben/oauth/start` | POST | `{ provider: github / google }` → 起临时 loopback，回浏览器授权地址与轮询 state |
| `/dsh-invest-viben/oauth/poll?state=` | GET | `pending` / `done` / `error` / `expired` |
| `/dsh-invest-viben/oauth/cancel` | POST | `{ state }` → 关掉这次临时回调 |
| `/dsh-invest-viben/logout` | POST | 清本地会话与缓存里的 bearer |
| `/dsh-invest-viben/feed?feed=following / latest / recommended` | GET | 一条动态流（`latest` 就是首页的「发现」）；60s 内直接回本地缓存 |
| `/dsh-invest-viben/hot` | GET | 排名快照 `published_page`；没有快照时退回 `/api/search/hot`；同样有缓存 |

旧的 `POST /login` 与 `POST /register` 仍保留给 host 级调用/测试，但浏览器面板已经不再用邮箱密码。

边界：

- **只允许本机**（`127.0.0.1` / `::1`）。登录代理不开给局域网。
- **会话**：OAuth 拿到的 bearer(JWE) 存在 `$DSH_HOME/invest/cache/viben.sqlite`
  (`0600`)，DSH 重启后还能用；退出即删。**不进日志、不回给浏览器**。
- **回调**：临时 HTTP 服务只监听 `127.0.0.1`、校验 `desktop_state`、5 分钟过期；
  回调页不回显 token。浏览器与 DSH host 必须在同一台机器（远程 DSH 需自行把回调端口转发到本地）。
- **自定义域部署**：如果 Viben 的 `NEXT_PUBLIC_APP_URL` 仍指向 `*.vercel.app`，而
  `baseUrl` 是自定义域，授权页与回调会落在两个域上，`oauth_state` cookie 对不上，
  浏览器会跳到 `/login?error=invalid_state`。插件会先预检授权入口的 `redirect_uri`，
  发现回调域不同就改在回调域发起本次授权（cookie 与回调同域）；根治办法是把 Viben 的
  `NEXT_PUBLIC_APP_URL` 设成自定义域，并把 GitHub/Google OAuth 回调改成同一域。
- **失败只回机器码**（`login-required` / `invalid-credentials` / `network` …），
  文案由浏览器半按当前语言翻 —— host 不知道界面语言。

### 浏览器半：注入首页

- **不注册登录协议**:首页头像与账号弹层由 `dsh-invest-ai` 提供。本包只注册两个 tab,
  并用 `ctx.investHome.setDefaultTab('discover')` 提名默认落点。
- 两个 tab 的面板都在第一次可见时取数；浏览器侧另有一套 15s 短缓存与并发去重，
  插件启动时还会 `preload()` 推荐并预热发现流缓存。
- 宿主在启动 250ms 后后台预热本地缓存（发现流 / 推荐；有旧会话时加关注流），
  打开首页不等远程。
- 搜索词由首页传入，在已加载的条目上过滤（`body` / 作者 / 话题）。
- 关注流没有 Viben 会话时仍会返回 `login-required`,面板说「登录后查看关注」并就地给
  按钮;按钮打开的是首页账号弹层(由 `dsh-invest-ai` 提供),它不会建立 Viben 会话。
- 加载态是同尺寸骨架卡。
- 热榜已整体移交给首页（卡片由数据源插件注册）：本包的 `/dsh-invest-viben/hot`
  只剩 host 侧的旧接口，界面上不再读取它。

## 本地缓存与预加载

- 文件：`$DSH_HOME/invest/cache/viben.sqlite`（可删，删了下次重拉）；目录 `0700`、文件 `0600`。
- 会话：OAuth bearer 持久化（host 级调用仍可写）；host 启动时后台验一次，401 就清掉。
- 响应：按 key 存 JSON；60s 内直接返回，上游失败时最多回退 24h 并带 `stale: true`。
  有会话时 feed key 带用户 id，不同账号不会互相命中。
- 预热：host 启动后异步拉发现 / 推荐（有会话时加关注）；浏览器半启动后 `preload()`；
  同一 key 的并发请求在浏览器侧只发一次。

## 数据态

| 情况 | 界面 |
|---|---|
| 正在取数 | 骨架卡 + 「正在读取…」 |
| 读到但没有条目 | 空态 + 下一步 |
| 关注流未登录 | 「登录后查看关注」+ 就地「登录」按钮（打开首页账号弹层） |
| 网络/上游失败 | 错误 + **重试**（重试点在错误旁边） |

与根 [`AGENTS.md`](../../AGENTS.md) 的「数据态约定」一致：每次读取都落到数据或可重试的失败说明。

## 云 trace

云上报已经搬到 [`dsh-invest-telemetry`](../../packages/dsh-invest-telemetry):它订阅核心的
`ctx.investTelemetry`,并提供 `ctx.investTrace`。本包只做两件事:

- 出站 `fetch` 包一层 `investTrace.fetch('viben.http', …)`;
- `/dsh-invest-viben/*` 路由包一层 `investTrace.route('viben.route', …)`。

`dsh-invest-telemetry` 缺席时两条路径都原样透传,本包照常工作。端点、采样与环境变量见
该包的 README。

## 依赖

- 运行期只有 `lucide-react`（图标）。
- `dsh-invest` / `dsh-invest-home` 都是 `workspace:` 的 **peer + dev** 依赖，且只
  `import type`：本包不会在产物里带第二份首页。
- `dsh-invest-telemetry` 不是包依赖:宿主提供了 `ctx.investTrace` 就用,没有就跳过。

## 窄屏 / 触屏

- 容器查询只在卡片内边距与时间行上分档；正文 `overflow-wrap: anywhere`，长串不撑破面板。
- `(pointer: coarse)`：头像 40×40、按钮/链接 40px。
- hover 只在 `(hover: hover)` 下生效。
